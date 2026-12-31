//! Click-through: el ratón atraviesa el dock fuera de las islas.
//!
//! Una ventana que ignora el ratón no recibe ningún evento suyo, así que la UI no puede decidir
//! cuándo dejar de ignorarlo. Lo decide Rust: la UI informa de los rectángulos interactivos (`set_hit_regions`) y un hilo
//! consulta el cursor ~60 veces por segundo y activa o desactiva el click-through según caiga
//! dentro o fuera de alguno.
//!
//! Todo con Win32 directo (GetCursorPos, ScreenToClient, GetDpiForWindow) para no hacer viajes
//! de ida y vuelta al hilo de la ventana en cada consulta.

use serde::Deserialize;
use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::{Emitter, Runtime, WebviewWindow};
use windows::Win32::Foundation::{HWND, POINT};
use windows::Win32::Graphics::Gdi::ScreenToClient;
use windows::Win32::UI::HiDpi::GetDpiForWindow;
use windows::Win32::UI::Input::KeyboardAndMouse::{GetAsyncKeyState, VK_LBUTTON, VK_RBUTTON};
use windows::Win32::UI::WindowsAndMessaging::{GetCursorPos, IsWindow};

const POLL: Duration = Duration::from_millis(16);
/// Aviso a la ventana de que el puntero entró en sus zonas interactivas o salió de ellas
/// (`{ label, inside }`). Con el click-through puesto la página puede no enterarse (no le llega
/// pointerleave) y algo abierto al pasar el puntero (la barra de tareas con ocultación
/// automática, un menú) se quedaría abierto
const POINTER: &str = "click-through:pointer";
/// Aviso de un clic fuera de las zonas interactivas (`{ label }`), para las ventanas que lo piden
/// (la del escritorio, por la barra superior): no se activan al hacerles clic, así que su página no
/// se entera de que se pulsó en otro sitio y sus menús se quedarían abiertos
const OUTSIDE: &str = "click-through:outside";

/// Rectángulo en píxeles CSS relativos a la ventana (getBoundingClientRect)
#[derive(Deserialize, Clone, Copy, Debug)]
pub struct Rect {
    x: f64,
    y: f64,
    width: f64,
    height: f64,
}

impl Rect {
    fn contains(&self, x: f64, y: f64) -> bool {
        x >= self.x && x < self.x + self.width && y >= self.y && y < self.y + self.height
    }
}

/// Zonas interactivas de cada ventana (dock y barra de tareas), por su etiqueta
#[derive(Default)]
pub struct HitRegions(Mutex<HashMap<String, Vec<Rect>>>);

impl HitRegions {
    pub fn set(&self, label: &str, rects: Vec<Rect>) {
        self.0.lock().unwrap().insert(label.to_string(), rects);
    }

    /// Una ventana que se cierra: sus zonas no deben valer para la siguiente con la misma etiqueta
    pub fn forget(&self, label: &str) {
        self.0.lock().unwrap().remove(label);
    }

    fn hit(&self, label: &str, x: f64, y: f64) -> bool {
        self.0.lock().unwrap().get(label).is_some_and(|rects| rects.iter().any(|r| r.contains(x, y)))
    }
}

fn button_down() -> bool {
    // El bit alto indica que la tecla está pulsada ahora mismo
    unsafe { GetAsyncKeyState(VK_LBUTTON.0 as i32) < 0 || GetAsyncKeyState(VK_RBUTTON.0 as i32) < 0 }
}

/// Posición del cursor en píxeles CSS de la ventana, o None si no se puede leer
fn cursor_in_window(hwnd: HWND) -> Option<(f64, f64)> {
    unsafe {
        let mut pt = POINT::default();
        GetCursorPos(&mut pt).ok()?;
        if !ScreenToClient(hwnd, &mut pt).as_bool() {
            return None;
        }
        let scale = GetDpiForWindow(hwnd) as f64 / 96.0;
        if scale <= 0.0 {
            return None;
        }
        Some((pt.x as f64 / scale, pt.y as f64 / scale))
    }
}

/// `accept_drags`: si se entra en una zona interactiva con el botón ya pulsado (un archivo que se
/// arrastra desde fuera), la ventana deja de ignorar el ratón para poder recibirlo (la barra de
/// tareas). Al dock no: un archivo soltado encima de una isla seguiría su camino hacia abajo
pub fn start<R: Runtime>(window: WebviewWindow<R>, regions: Arc<HitRegions>, accept_drags: bool) {
    run(window, regions, accept_drags, false);
}

/// La ventana del escritorio (desk.rs): como `start` con los arrastres de la barra de tareas, y
/// además avisa a la página de cada clic fuera de sus zonas (OUTSIDE), para que la barra superior
/// cierre sus menús
pub fn start_desk<R: Runtime>(window: WebviewWindow<R>, regions: Arc<HitRegions>) {
    run(window, regions, true, true);
}

fn run<R: Runtime>(window: WebviewWindow<R>, regions: Arc<HitRegions>, accept_drags: bool, outside_clicks: bool) {
    let Ok(hwnd) = window.hwnd() else {
        eprintln!("[click-through] sin HWND: el dock no dejará pasar los clics");
        return;
    };
    // HWND no es Send: se pasa como entero al hilo
    let raw = hwnd.0 as isize;
    let label = window.label().to_string();

    std::thread::spawn(move || {
        let hwnd = HWND(raw as *mut _);
        let mut ignoring: Option<bool> = None;
        // Arrastre que vino de fuera (un archivo): sigue a las zonas en los dos sentidos, para que
        // al salir de la barra se pueda soltar en lo que hay debajo
        let mut outside_drag = false;
        let mut was_down = false;

        loop {
            std::thread::sleep(POLL);
            if !unsafe { IsWindow(Some(hwnd)) }.as_bool() {
                break;
            }
            // Un botón que se acaba de pulsar con el puntero fuera de las zonas (en otra ventana, en
            // otro monitor): lo de la página que esté abierto tiene que cerrarse
            let down = button_down();
            if outside_clicks && down && !was_down && ignoring == Some(true) {
                let _ = window.emit_to(label.as_str(), OUTSIDE, serde_json::json!({ "label": label }));
            }
            was_down = down;
            // Como useClickThrough: no se cambia de estado a mitad de un arrastre, salvo para dejar
            // entrar uno que viene de fuera
            if ignoring.is_some() && down {
                if accept_drags && (outside_drag || ignoring == Some(true)) {
                    if let Some((x, y)) = cursor_in_window(hwnd) {
                        let ignore = !regions.hit(&label, x, y);
                        if ignoring != Some(ignore) && window.set_ignore_cursor_events(ignore).is_ok() {
                            ignoring = Some(ignore);
                            outside_drag = true;
                        }
                    }
                }
                continue;
            }
            outside_drag = false;
            let Some((x, y)) = cursor_in_window(hwnd) else { continue };

            let inside = regions.hit(&label, x, y);
            let ignore = !inside;
            if ignoring != Some(ignore) && window.set_ignore_cursor_events(ignore).is_ok() {
                if ignoring.is_some() {
                    let _ = window.emit_to(label.as_str(), POINTER, serde_json::json!({ "label": label, "inside": !ignore }));
                }
                ignoring = Some(ignore);
            }
        }
    });
}
