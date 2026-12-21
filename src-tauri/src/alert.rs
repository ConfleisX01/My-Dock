//! Tarjeta en el centro de la pantalla: por ahora, los movimientos del banco
//! (src/lib/bank-movements.ts y src/alert/).
//!
//! Es una ventana pequeña y transparente en el centro del monitor donde está el ratón (donde estás
//! jugando o trabajando), por encima de todo: también de un juego en pantalla completa sin bordes,
//! que es justo cuando el dock se aparta (window_layer.rs). No roba el foco ni recibe el ratón
//! (los clics siguen llegando al juego) y se cierra sola.
//!
//! La UI del dock pide mostrar una (`alert_show`); la ventana las va pidiendo de una en una
//! (`alert_next`) y, cuando no quedan, se cierra. Cada ventana nueva lleva otra etiqueta
//! (alert-1, alert-2…), porque la anterior puede estar cerrándose todavía.

use std::collections::VecDeque;
use std::sync::Mutex;
use std::time::{Duration, Instant};

use serde_json::Value;
use tauri::{AppHandle, Manager, Monitor, PhysicalPosition, PhysicalSize, WebviewUrl, WebviewWindow, WebviewWindowBuilder};
use windows::Win32::UI::WindowsAndMessaging::{HWND_TOPMOST, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOOWNERZORDER, SWP_NOSIZE, SetWindowPos};

const PREFIX: &str = "alert-";
/// Esperando a la vez; si llegan más, se pierden las más viejas (siguen en la lista de avisos)
const MAX_QUEUE: usize = 5;
/// El JSON de una tarjeta (lo manda la propia UI: solo un tope)
const MAX_ALERT: usize = 8 * 1024;
/// Tamaño de la ventana en píxeles lógicos: la tarjeta, su sombra y la animación de entrada
const WIDTH: f64 = 520.0;
const HEIGHT: f64 = 400.0;
/// Una ventana que en este tiempo no pide la siguiente se da por colgada y se cambia por otra
const STALE: Duration = Duration::from_secs(120);

#[derive(Default)]
struct State {
    queue: VecDeque<Value>,
    /// La ventana que muestra las tarjetas (o que se está creando)
    window: Option<String>,
    /// Cuándo dio señales de vida por última vez
    seen: Option<Instant>,
    created: u64,
}

#[derive(Default)]
pub struct Alerts {
    state: Mutex<State>,
}

pub fn is_alert(label: &str) -> bool {
    label.starts_with(PREFIX)
}

fn with_state<T>(app: &AppHandle, f: impl FnOnce(&mut State) -> T) -> T {
    let alerts = app.state::<Alerts>();
    let mut state = alerts.state.lock().unwrap();
    f(&mut state)
}

/// Ventana que hay que crear: (etiqueta nueva, la colgada que hay que cerrar)
type Open = (String, Option<String>);

/// Mete la tarjeta en la cola. Some si hay que crear una ventana para mostrarla
fn enqueue(state: &mut State, alert: Value, now: Instant) -> Option<Open> {
    if state.queue.len() >= MAX_QUEUE {
        state.queue.pop_front();
    }
    state.queue.push_back(alert);
    claim(state, now)
}

/// Si hay tarjetas esperando y ninguna ventana viva que las muestre, la etiqueta de una nueva
fn claim(state: &mut State, now: Instant) -> Option<Open> {
    if state.queue.is_empty() {
        return None;
    }
    let alive = state.window.is_some() && state.seen.is_some_and(|seen| now.duration_since(seen) < STALE);
    if alive {
        return None;
    }
    let stale = state.window.take();
    state.created += 1;
    let label = format!("{PREFIX}{}", state.created);
    state.window = Some(label.clone());
    state.seen = Some(now);
    Some((label, stale))
}

/// La siguiente para `label`; None si no quedan (y la ventana ya no es la de las tarjetas)
fn take_next(state: &mut State, label: &str, now: Instant) -> Option<Value> {
    if state.window.as_deref() != Some(label) {
        return None; // una ventana vieja
    }
    state.seen = Some(now);
    let next = state.queue.pop_front();
    if next.is_none() {
        state.window = None;
        state.seen = None;
    }
    next
}

/// Muestra una tarjeta en el centro de la pantalla (async: crear ventanas en un comando síncrono
/// bloquea en Windows)
#[tauri::command]
pub async fn alert_show(app: AppHandle, alert: Value) -> Result<(), String> {
    if !alert.is_object() || alert.to_string().len() > MAX_ALERT {
        return Err("Tarjeta no válida".into());
    }
    let create = with_state(&app, |state| enqueue(state, alert, Instant::now()));
    match create {
        Some(open) => open_window(&app, open),
        None => Ok(()),
    }
}

fn open_window(app: &AppHandle, (label, stale): Open) -> Result<(), String> {
    if let Some(old) = stale.and_then(|old| app.get_webview_window(&old)) {
        let _ = old.destroy();
    }
    build(app, &label).map_err(|err| {
        with_state(app, |state| {
            if state.window.as_deref() == Some(label.as_str()) {
                state.window = None;
            }
        });
        format!("No se pudo abrir la tarjeta: {err}")
    })
}

/// La ventana pide la siguiente tarjeta; sin más, se cierra
#[tauri::command]
pub fn alert_next(app: AppHandle, window: WebviewWindow) -> Option<Value> {
    let next = with_state(&app, |state| take_next(state, window.label(), Instant::now()));
    match next {
        Some(alert) => {
            raise(&window); // por si algo se puso encima mientras tanto
            Some(alert)
        }
        None => {
            let _ = window.destroy();
            None
        }
    }
}

/// Una ventana de tarjetas se cerró: si era la de ahora y quedan tarjetas, otra para ellas
pub fn forget(app: &AppHandle, label: &str) {
    let reopen = with_state(app, |state| {
        if state.window.as_deref() != Some(label) {
            return None;
        }
        state.window = None;
        state.seen = None;
        claim(state, Instant::now())
    });
    if let Some(open) = reopen {
        let app = app.clone();
        // Fuera del bucle de eventos: crear la ventana ahí dentro lo bloquearía
        tauri::async_runtime::spawn(async move {
            if let Err(err) = open_window(&app, open) {
                eprintln!("[tarjeta] {err}");
            }
        });
    }
}

fn build(app: &AppHandle, label: &str) -> tauri::Result<()> {
    let window = WebviewWindowBuilder::new(app, label, WebviewUrl::App("index.html".into()))
        .title("My Dock: aviso")
        .transparent(true)
        .decorations(false)
        .shadow(false)
        .resizable(false)
        .maximizable(false)
        .minimizable(false)
        .always_on_top(true)
        .skip_taskbar(true)
        // Como el dock: no le quita el foco a la app activa (el juego) ni al aparecer ni nunca
        .focusable(false)
        .focused(false)
        // Se muestra con SW_SHOWNOACTIVATE; es transparente y vacía hasta que carga la tarjeta
        .visible(true)
        .build()?;
    // Ni siquiera recibe el ratón: un clic en el centro de la pantalla sigue siendo del juego
    let _ = window.set_ignore_cursor_events(true);
    if let Some(monitor) = target_monitor(app) {
        place(&window, &monitor);
    }
    raise(&window);
    Ok(())
}

/// El monitor del ratón (donde estás); si no, el del dock o el principal
fn target_monitor(app: &AppHandle) -> Option<Monitor> {
    let under_cursor = app.cursor_position().ok().and_then(|p| app.monitor_from_point(p.x, p.y).ok().flatten());
    under_cursor
        .or_else(|| app.get_webview_window("dock").and_then(|dock| dock.current_monitor().ok().flatten()))
        .or_else(|| app.primary_monitor().ok().flatten())
}

/// Centrada en el monitor, en píxeles físicos (con monitores de distinta escala, la posición
/// lógica puede caer mal). La posición va antes y después del tamaño: al pasar a un monitor con
/// otra escala Windows cambia el tamaño, y luego hay que volver a centrarla
fn place(window: &WebviewWindow, monitor: &Monitor) {
    let scale = monitor.scale_factor();
    let (width, height) = ((WIDTH * scale).round() as i32, (HEIGHT * scale).round() as i32);
    let (origin, size) = (monitor.position(), monitor.size());
    let x = origin.x + (size.width as i32 - width) / 2;
    let y = origin.y + (size.height as i32 - height) / 2;
    let _ = window.set_position(PhysicalPosition::new(x, y));
    let _ = window.set_size(PhysicalSize::new(width.max(1) as u32, height.max(1) as u32));
    let _ = window.set_position(PhysicalPosition::new(x, y));
}

/// Encima de todo, también de otra ventana siempre encima (algunos juegos lo son), sin activarse
fn raise(window: &WebviewWindow) {
    let w = window.clone();
    let _ = window.run_on_main_thread(move || {
        let Ok(hwnd) = w.hwnd() else { return };
        let flags = SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_NOOWNERZORDER;
        let _ = unsafe { SetWindowPos(hwnd, Some(HWND_TOPMOST), 0, 0, 0, 0, flags) };
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn queue_and_windows() {
        let mut state = State::default();
        let t0 = Instant::now();

        // La primera abre la ventana alert-1; las siguientes esperan en la cola
        assert_eq!(enqueue(&mut state, json!({ "n": 1 }), t0), Some(("alert-1".into(), None)));
        assert_eq!(enqueue(&mut state, json!({ "n": 2 }), t0), None);
        assert_eq!(take_next(&mut state, "alert-1", t0), Some(json!({ "n": 1 })));
        assert_eq!(take_next(&mut state, "alert-0", t0), None); // otra ventana: nada
        assert_eq!(take_next(&mut state, "alert-1", t0), Some(json!({ "n": 2 })));
        // Sin más: la ventana se cierra y la próxima abre otra
        assert_eq!(take_next(&mut state, "alert-1", t0), None);
        assert_eq!(state.window, None);
        assert_eq!(enqueue(&mut state, json!({ "n": 3 }), t0), Some(("alert-2".into(), None)));

        // Una ventana colgada (no pide nada en mucho tiempo) se cambia por otra
        let later = t0 + STALE + Duration::from_secs(1);
        assert_eq!(enqueue(&mut state, json!({ "n": 4 }), later), Some(("alert-3".into(), Some("alert-2".into()))));
        assert_eq!(take_next(&mut state, "alert-2", later), None);
        assert_eq!(take_next(&mut state, "alert-3", later), Some(json!({ "n": 3 })));

        // Como mucho MAX_QUEUE esperando: se pierden las más viejas
        for n in 0..MAX_QUEUE + 2 {
            enqueue(&mut state, json!({ "n": 10 + n }), later);
        }
        assert_eq!(state.queue.len(), MAX_QUEUE);
        assert_eq!(state.queue.front(), Some(&json!({ "n": 12 })));

        // La ventana se cerró sola con tarjetas esperando: claim da otra
        state.window = None;
        assert_eq!(claim(&mut state, later), Some(("alert-4".into(), None)));
        assert_eq!(claim(&mut state, later), None); // ya hay una viva
        state.queue.clear();
        state.window = None;
        assert_eq!(claim(&mut state, later), None); // nada que mostrar
    }
}
