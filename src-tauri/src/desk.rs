//! La ventana del escritorio ("desk"): una sola, transparente y de lado a lado del monitor
//! principal, con todo lo que el dock pone en él: la barra superior arriba, los widgets en su
//! esquina y la barra de tareas principal en su borde (si va en ese monitor; las de los demás
//! monitores siguen en su propia ventana). La UI es src/desk/DeskApp.tsx.
//!
//! - Siempre encima, no se activa al hacerle clic y deja pasar el ratón fuera de lo que enseña
//!   (click_through.rs). También avisa de los clics fuera (para cerrar los menús de la barra
//!   superior) y deja entrar los archivos que se arrastran a la barra de tareas.
//! - Se aparta de una ventana en pantalla completa en su monitor y vuelve encima tras «Mostrar
//!   escritorio» (window_layer.rs, `Mode::Fullscreen`): con Win+D los widgets siguen ahí.
//! - Los widgets son del escritorio: se esconden mientras una ventana los pisa. Aquí se mira cada
//!   poco qué ventanas se ven ("desk:windows", en píxeles CSS de esta ventana) y la UI decide.
//! - Qué lleva y dónde lo dicen los módulos de cada parte (taskbar.rs, topbar.rs,
//!   desktop_widgets.rs) con `set`, en píxeles físicos de pantalla. Un hilo propio crea, coloca y
//!   cierra la ventana: así nunca se hace con el candado de otro módulo cogido.
//! - Lo que reserva cada barra (appbar con SHAppBarMessage) va en una ventana invisible propia
//!   (`reserve`): una ventana solo puede reservar un borde, y aquí hay dos.
//! - Todo lo de dentro se coloca contando con que la ventana empieza en la esquina del monitor.
//!   Si algo la mueve (se ha visto en (-8, -8) y 16 px más grande, el tamaño de una ventana
//!   maximizada con el marco fuera de la pantalla), vuelve a su sitio en la siguiente vuelta del
//!   hilo (`keep_in_place`) y queda apuntado en el registro.
//!
//! Hilos: el hilo principal nunca espera al candado de aquí, y con él cogido nunca se espera al
//! principal (la ventana se crea, se mueve y se cierra sin él).

use crate::click_through::{self, HitRegions};
use crate::display::{self, Monitor, Rect};
use crate::helper::Helper;
use crate::mercadolibre;
use crate::settings_window;
use crate::taskbar::{self, Reserved};
use crate::window_layer::{self, WindowLayer};
use serde_json::{Value, json};
use std::sync::atomic::{AtomicBool, AtomicIsize, Ordering};
use std::sync::{Arc, Condvar, Mutex};
use std::thread;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize, WebviewUrl, WebviewWindow, WebviewWindowBuilder};
use windows::Win32::Foundation::{COLORREF, HWND, LPARAM, LRESULT, RECT, WPARAM};
use windows::Win32::System::LibraryLoader::GetModuleHandleW;
use windows::Win32::UI::WindowsAndMessaging::{
    CreateWindowExW, DefWindowProcW, DestroyWindow, GetWindowRect, IsIconic, IsWindow, IsZoomed, LWA_ALPHA, RegisterClassW, SW_SHOWNOACTIVATE, SWP_NOACTIVATE,
    SWP_NOOWNERZORDER, SWP_NOZORDER, SetLayeredWindowAttributes, SetWindowPos, ShowWindow, WNDCLASSW, WS_EX_LAYERED, WS_EX_NOACTIVATE,
    WS_EX_TOOLWINDOW, WS_EX_TRANSPARENT, WS_POPUP,
};
use windows::core::w;

pub const LABEL: &str = "desk";
const LAYOUT_EVENT: &str = "desk:layout";
const WINDOWS_EVENT: &str = "desk:windows";

/// Cada cuánto se mira qué ventanas se ven (y si cambiaron las pantallas)
const POLL: Duration = Duration::from_millis(250);
/// Tras colocarla, otra vez: al pasar a un monitor con otra escala, Windows la reescala
const REAPPLY: [Duration; 2] = [Duration::from_millis(50), Duration::from_millis(300)];
/// Tras colocarla, este rato sin mirar si sigue en su sitio: SetWindowPos va en cola
const SETTLE: Duration = Duration::from_millis(500);
/// Sin nada que enseñar se cierra pasado este rato, no al momento: al arrancar o al cambiar un
/// ajuste, una parte puede irse justo antes de que llegue otra
const EMPTY_GRACE: Duration = Duration::from_millis(1500);
/// Una ventana que se está cerrando no se reutiliza (desaparecería): se espera a que se vaya
const CLOSING_WAIT: Duration = Duration::from_millis(2000);

/// Las ventanas normales del propio dock (con marco, como las de cualquier app): también tapan los
/// widgets. Las demás suyas van siempre encima (las barras, el dock, las tarjetas) o no se ven
const OWN_WINDOWS: [&str; 2] = [settings_window::LABEL, mercadolibre::LOGIN];

/// Las franjas reservadas: la de la barra de tareas principal y la de la barra superior
pub const STRIP_TASKBAR: &str = "taskbar";
pub const STRIP_TOPBAR: &str = "topbar";

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Part {
    /// La barra de tareas principal, si va en este monitor (su franja, con sitio para sus menús)
    Taskbar,
    /// La barra superior (con sitio debajo para sus menús)
    TopBar,
    /// Los widgets del escritorio
    Widgets,
}

/// Dónde va cada parte, en píxeles físicos de pantalla (None: no está)
#[derive(Clone, Debug, Default, PartialEq)]
struct Parts {
    taskbar: Option<Rect>,
    topbar: Option<Rect>,
    widgets: Option<Rect>,
}

impl Parts {
    fn slot(&mut self, part: Part) -> &mut Option<Rect> {
        match part {
            Part::Taskbar => &mut self.taskbar,
            Part::TopBar => &mut self.topbar,
            Part::Widgets => &mut self.widgets,
        }
    }

    fn any(&self) -> bool {
        self.taskbar.is_some() || self.topbar.is_some() || self.widgets.is_some()
    }
}

// --- Geometría (sin efectos: se prueba suelta) ---------------------------------------------------

/// El monitor del escritorio: el principal (o el primero, si Windows no dice cuál es)
pub fn target(monitors: &[Monitor]) -> Option<&Monitor> {
    monitors.iter().find(|m| m.primary).or_else(|| monitors.first())
}

/// Si la ventana no está donde se puso. Minimizada no cuenta: de eso se ocupa la capa
fn out_of_place(actual: Rect, wanted: Rect, iconic: bool) -> bool {
    !iconic && actual != wanted
}

fn intersects(a: &Rect, b: &Rect) -> bool {
    a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height
}

/// Un rectángulo de pantalla (píxeles físicos) en píxeles CSS de la ventana, que ocupa `monitor`
fn to_css(r: &Rect, monitor: &Monitor) -> Value {
    let scale = if monitor.scale > 0.0 { monitor.scale } else { 1.0 };
    let px = |v: i32| (v as f64 / scale * 100.0).round() / 100.0;
    json!({ "x": px(r.x - monitor.bounds.x), "y": px(r.y - monitor.bounds.y), "width": px(r.width), "height": px(r.height) })
}

/// Lo que ve la UI: dónde va cada parte en la ventana (null: no está) y el área de trabajo (lo que
/// no reservan las barras: el buscador sale pegado a la de abajo)
fn layout(parts: &Parts, monitor: &Monitor) -> Value {
    let css = |r: &Option<Rect>| r.as_ref().map_or(Value::Null, |r| to_css(r, monitor));
    json!({
        "taskbar": css(&parts.taskbar),
        "topbar": css(&parts.topbar),
        "widgets": css(&parts.widgets),
        "work": to_css(&monitor.work_area, monitor),
    })
}

/// Las ventanas que se ven en el monitor, para esconder los widgets que pisan. En orden de sitio
/// (no de pila): activar otra ventana no cambia nada
fn covering(windows: &[Rect], monitor: &Monitor) -> Value {
    let mut on_monitor: Vec<&Rect> = windows.iter().filter(|r| intersects(r, &monitor.bounds)).collect();
    on_monitor.sort_by_key(|r| (r.x, r.y, r.width, r.height));
    on_monitor.dedup();
    Value::Array(on_monitor.into_iter().map(|r| to_css(r, monitor)).collect())
}

// --- La ventana ----------------------------------------------------------------------------------

struct State {
    parts: Parts,
    /// Cambió algo desde la última vuelta del hilo
    dirty: bool,
    /// Lo último que se le mandó a la UI
    layout: Value,
    windows: Value,
    /// Dónde se colocó la ventana (límites y escala); None: recién creada
    placed: Option<(Rect, u64)>,
    /// Hasta cuándo no se mira si sigue en su sitio (recién colocada)
    settle_until: Option<Instant>,
    /// Ya se apuntó que se había movido (hasta que vuelva a estar bien)
    drift_logged: bool,
    /// Desde cuándo no hay nada que enseñar
    empty_since: Option<Instant>,
}

pub struct Desk {
    app: AppHandle,
    layer: Arc<WindowLayer>,
    own_pid: u32,
    state: Mutex<State>,
    wake: Condvar,
    /// Se pidió cerrar la ventana y aún no llegó su Destroyed
    closing: AtomicBool,
    /// Su HWND (0: aún no se sabe), para ver dónde está sin esperar al hilo principal
    hwnd: AtomicIsize,
}

/// Hay que llamarlo antes de `helper.start()` (la capa se suscribe a la ventana activa)
pub fn start(app: AppHandle, helper: &Arc<Helper>) -> Arc<Desk> {
    Arc::new(Desk {
        app,
        layer: window_layer::start(helper, window_layer::Mode::Fullscreen),
        own_pid: std::process::id(),
        state: Mutex::new(State {
            parts: Parts::default(),
            dirty: false,
            layout: Value::Null,
            windows: Value::Null,
            placed: None,
            settle_until: None,
            drift_logged: false,
            empty_since: None,
        }),
        wake: Condvar::new(),
        closing: AtomicBool::new(false),
        hwnd: AtomicIsize::new(0),
    })
}

impl Desk {
    /// Con el resto de la app lista: empieza el hilo que crea, coloca y cierra la ventana
    pub fn attach(self: &Arc<Self>) {
        let desk = Arc::clone(self);
        thread::spawn(move || desk.run());
    }

    /// Dónde va una parte (píxeles físicos de pantalla), o None si no está. Barato y sin esperar a
    /// nadie: se puede llamar con el candado de otro módulo cogido
    pub fn set(&self, part: Part, area: Option<Rect>) {
        let mut state = self.state.lock().unwrap();
        let slot = state.parts.slot(part);
        if *slot == area {
            return;
        }
        *slot = area;
        state.dirty = true;
        self.wake.notify_one();
    }

    /// Dónde va cada parte en la ventana ahora (luego llega con "desk:layout")
    pub fn layout(&self) -> Value {
        self.state.lock().unwrap().layout.clone()
    }

    /// Las ventanas que se ven ahora (luego llegan con "desk:windows")
    pub fn windows(&self) -> Value {
        let windows = self.state.lock().unwrap().windows.clone();
        if windows.is_null() { json!([]) } else { windows }
    }

    /// Su ventana se cerró del todo (lib.rs, al llegar Destroyed)
    pub fn closed(&self) {
        self.closing.store(false, Ordering::SeqCst);
    }

    fn run(&self) {
        // Las ventanas normales del dock también tapan los widgets: su HWND, mientras sigan vivas
        let mut own: [Option<isize>; OWN_WINDOWS.len()] = [None; OWN_WINDOWS.len()];
        loop {
            let parts = {
                let guard = self.state.lock().unwrap();
                let (mut state, _) = self.wake.wait_timeout_while(guard, POLL, |s| !s.dirty).unwrap();
                state.dirty = false;
                state.parts.clone()
            };
            if !parts.any() {
                self.close_when_idle();
                continue;
            }
            self.state.lock().unwrap().empty_since = None;
            let monitors = display::monitors();
            let Some(monitor) = target(&monitors).cloned() else { continue };
            let Some(window) = self.ensure_window() else { continue };
            self.place(&window, &monitor);
            self.keep_in_place(&window);
            self.publish(LAYOUT_EVENT, layout(&parts, &monitor), |s| &mut s.layout);
            if parts.widgets.is_some() {
                let seen = self.seen_windows(&mut own);
                self.publish(WINDOWS_EVENT, covering(&seen, &monitor), |s| &mut s.windows);
            }
        }
    }

    /// Lo manda a la página si cambió
    fn publish(&self, event: &str, value: Value, slot: fn(&mut State) -> &mut Value) {
        {
            let mut state = self.state.lock().unwrap();
            let current = slot(&mut state);
            if *current == value {
                return;
            }
            *current = value.clone();
        }
        let _ = self.app.emit_to(LABEL, event, value);
    }

    /// Las ventanas de las apps que se ven y las normales del dock (la Configuración, la de entrar a
    /// Mercado Libre: son ventanas como las demás y, si pisan los widgets, también los tapan). Sus
    /// HWND se guardan: pedirlos espera al hilo principal
    fn seen_windows(&self, own: &mut [Option<isize>; OWN_WINDOWS.len()]) -> Vec<Rect> {
        let mut rects: Vec<Rect> = taskbar::windows_on_screen(self.own_pid).into_iter().map(|w| w.rect).collect();
        for (label, cached) in OWN_WINDOWS.iter().zip(own.iter_mut()) {
            let alive = cached.is_some_and(|h| unsafe { IsWindow(Some(HWND(h as *mut _))) }.as_bool());
            if !alive {
                *cached = self.app.get_webview_window(label).and_then(|w| w.hwnd().ok()).map(|h| h.0 as isize);
            }
            if let Some(rect) = cached.and_then(|h| taskbar::visible_rect(HWND(h as *mut _))) {
                rects.push(rect);
            }
        }
        rects
    }

    /// La ventana, creada si hace falta. Sin ningún candado cogido: crearla espera al hilo principal
    fn ensure_window(&self) -> Option<WebviewWindow> {
        if self.closing.load(Ordering::SeqCst) {
            let deadline = Instant::now() + CLOSING_WAIT;
            while self.app.get_webview_window(LABEL).is_some() && Instant::now() < deadline {
                thread::sleep(Duration::from_millis(20));
            }
            self.closing.store(false, Ordering::SeqCst);
        }
        if let Some(window) = self.app.get_webview_window(LABEL) {
            return Some(window);
        }
        // Como la barra de tareas: nace transparente e ignorando el ratón, así que no se ve nada
        // hasta que carga la UI, ya en su sitio
        let built = WebviewWindowBuilder::new(&self.app, LABEL, WebviewUrl::App("index.html".into()))
            .title("My Dock: escritorio")
            .transparent(true)
            .decorations(false)
            .shadow(false)
            .resizable(false)
            .maximizable(false)
            .minimizable(false)
            .always_on_top(true)
            .skip_taskbar(true)
            // WS_EX_NOACTIVATE: un clic en la barra o en un widget no le quita el foco a la app activa
            .focusable(false)
            .focused(false)
            .visible(true)
            .build();
        match built {
            Ok(window) => {
                self.hwnd.store(0, Ordering::SeqCst);
                let _ = window.set_ignore_cursor_events(true);
                // Con el buscador abierto tiene el foco (lib.rs, take_focus): al perderlo vuelve a
                // no activarse con los clics
                let w = window.clone();
                window.on_window_event(move |event| {
                    if let tauri::WindowEvent::Focused(false) = event {
                        let _ = w.set_focusable(false);
                    }
                });
                {
                    let mut state = self.state.lock().unwrap();
                    state.placed = None;
                    // La página nueva pide lo de ahora al cargar
                    state.layout = Value::Null;
                    state.windows = Value::Null;
                }
                self.layer.attach(window.clone());
                click_through::start_desk(window.clone(), self.app.state::<Arc<HitRegions>>().inner().clone());
                println!("[desk] ventana creada");
                Some(window)
            }
            Err(err) => {
                eprintln!("[desk] no se pudo crear la ventana: {err}");
                None
            }
        }
    }

    /// De lado a lado del monitor, si no lo estaba ya (o cambió su escala)
    fn place(&self, window: &WebviewWindow, monitor: &Monitor) {
        let area = monitor.bounds;
        let key = (area, monitor.scale.to_bits());
        {
            let mut state = self.state.lock().unwrap();
            if state.placed == Some(key) {
                return;
            }
            state.placed = Some(key);
            state.settle_until = Some(Instant::now() + SETTLE);
        }
        set_bounds(window, area);
        let w = window.clone();
        thread::spawn(move || {
            for delay in REAPPLY {
                thread::sleep(delay);
                set_bounds(&w, area);
            }
        });
        self.layer.set_area(area);
        println!("[desk] en {}: {}x{} en ({}, {})", monitor.label, area.width, area.height, area.x, area.y);
    }

    /// Si algo la movió (Windows, al cambiar el área de trabajo o con «Mostrar escritorio»),
    /// vuelve a su sitio: todo lo de dentro cuenta con que empieza en la esquina del monitor
    fn keep_in_place(&self, window: &WebviewWindow) {
        let wanted = {
            let state = self.state.lock().unwrap();
            match (state.placed, state.settle_until) {
                (Some((area, _)), Some(until)) if Instant::now() >= until => area,
                _ => return,
            }
        };
        let Some(hwnd) = self.hwnd_of(window) else { return };
        let mut r = RECT::default();
        if unsafe { GetWindowRect(hwnd, &mut r) }.is_err() {
            return;
        }
        let actual = Rect { x: r.left, y: r.top, width: r.right - r.left, height: r.bottom - r.top };
        let iconic = unsafe { IsIconic(hwnd) }.as_bool();
        let first = {
            let mut state = self.state.lock().unwrap();
            if !out_of_place(actual, wanted, iconic) {
                state.drift_logged = false;
                return;
            }
            state.settle_until = Some(Instant::now() + SETTLE);
            !std::mem::replace(&mut state.drift_logged, true)
        };
        if first {
            let zoomed = unsafe { IsZoomed(hwnd) }.as_bool();
            println!(
                "[desk] se había movido a {}x{} en ({}, {}) (maximizada: {zoomed}): vuelve a {}x{} en ({}, {})",
                actual.width, actual.height, actual.x, actual.y, wanted.width, wanted.height, wanted.x, wanted.y
            );
        }
        // Maximizada, SetWindowPos no la saca de ese estado: antes se restaura, sin activarla
        let w = window.clone();
        let _ = window.run_on_main_thread(move || {
            if let Ok(h) = w.hwnd()
                && unsafe { IsZoomed(h) }.as_bool()
            {
                let _ = unsafe { ShowWindow(h, SW_SHOWNOACTIVATE) };
            }
        });
        set_bounds(window, wanted);
    }

    /// El HWND de la ventana: guardado (pedirlo espera al hilo principal), mientras siga viva
    fn hwnd_of(&self, window: &WebviewWindow) -> Option<HWND> {
        let cached = self.hwnd.load(Ordering::SeqCst);
        if cached != 0 && unsafe { IsWindow(Some(HWND(cached as *mut _))) }.as_bool() {
            return Some(HWND(cached as *mut _));
        }
        let hwnd = window.hwnd().ok()?;
        self.hwnd.store(hwnd.0 as isize, Ordering::SeqCst);
        Some(hwnd)
    }

    /// Sin nada que enseñar desde hace un rato: se cierra
    fn close_when_idle(&self) {
        let now = Instant::now();
        {
            let mut state = self.state.lock().unwrap();
            let since = *state.empty_since.get_or_insert(now);
            if now - since < EMPTY_GRACE {
                return;
            }
        }
        if self.closing.load(Ordering::SeqCst) {
            return;
        }
        let Some(window) = self.app.get_webview_window(LABEL) else { return };
        self.layer.detach();
        self.closing.store(true, Ordering::SeqCst);
        self.hwnd.store(0, Ordering::SeqCst);
        {
            let mut state = self.state.lock().unwrap();
            state.placed = None;
            state.layout = Value::Null;
            state.windows = Value::Null;
        }
        let w = window.clone();
        let _ = window.run_on_main_thread(move || {
            let _ = w.destroy();
        });
        println!("[desk] nada que enseñar: se cierra");
    }
}

/// Encolado en el hilo principal, sin esperarlo
fn set_bounds(window: &WebviewWindow, area: Rect) {
    let w = window.clone();
    let _ = window.run_on_main_thread(move || {
        let _ = w.set_position(PhysicalPosition::new(area.x, area.y));
        let _ = w.set_size(PhysicalSize::new(area.width.max(1) as u32, area.height.max(1) as u32));
    });
}

// --- Franjas reservadas --------------------------------------------------------------------------

/// Ventana invisible de cada franja reservada: (clave, HWND). Se crean y se destruyen en el hilo
/// principal; quitar la reserva al cerrar el dock se puede hacer desde otro (el actualizador)
static STRIPS: Mutex<Vec<(&'static str, isize)>> = Mutex::new(Vec::new());

/// Reserva la franja con la ventana invisible `key` (la crea la primera vez). En el hilo
/// principal: el Explorador le manda mensajes mientras tanto y ese hilo tiene que atenderlos
pub(crate) fn reserve(key: &'static str, reserved: &Reserved) {
    let existing = STRIPS.lock().unwrap().iter().find(|(k, _)| *k == key).map(|&(_, h)| h);
    let alive = existing.filter(|&h| unsafe { IsWindow(Some(HWND(h as *mut _))) }.as_bool());
    let (own, new) = match alive {
        Some(h) => (h, false),
        None => {
            let Some(h) = strip_window() else {
                eprintln!("[desk] no se pudo crear la ventana de la franja {key}: no se reserva");
                return;
            };
            let mut strips = STRIPS.lock().unwrap();
            strips.retain(|(k, _)| *k != key);
            strips.push((key, h));
            (h, true)
        }
    };
    let rc = taskbar::appbar_set(own, new, reserved);
    // En la franja que quedó, como una appbar de verdad (no se ve ni recibe el ratón)
    let flags = SWP_NOACTIVATE | SWP_NOZORDER | SWP_NOOWNERZORDER;
    let _ = unsafe { SetWindowPos(HWND(own as *mut _), None, rc.left, rc.top, rc.right - rc.left, rc.bottom - rc.top, flags) };
    if new {
        println!("[desk] franja {key} reservada: {}x{} en ({}, {})", rc.right - rc.left, rc.bottom - rc.top, rc.left, rc.top);
    }
}

/// Devuelve la franja `key` y cierra su ventana (si la había)
pub(crate) fn unreserve(key: &'static str) {
    let taken = {
        let mut strips = STRIPS.lock().unwrap();
        let index = strips.iter().position(|(k, _)| *k == key);
        index.map(|i| strips.remove(i).1)
    };
    let Some(h) = taken else { return };
    taskbar::appbar_remove(h);
    // Fuera del hilo principal no se puede (y el dock se está cerrando: se va con él)
    let _ = unsafe { DestroyWindow(HWND(h as *mut _)) };
    println!("[desk] franja {key} devuelta");
}

/// Una ventana que el Explorador ve como appbar, pero sin nada que pintar: del todo transparente y
/// el ratón la atraviesa. Visible a propósito, como las appbar de verdad
fn strip_window() -> Option<isize> {
    unsafe {
        let instance = GetModuleHandleW(None).ok()?;
        let class = w!("MyDockReservedStrip");
        let wc = WNDCLASSW { lpfnWndProc: Some(strip_proc), hInstance: instance.into(), lpszClassName: class, ..Default::default() };
        // La segunda vez ya está registrada y esto falla sin más
        let _ = RegisterClassW(&wc);
        let ex = WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE | WS_EX_LAYERED | WS_EX_TRANSPARENT;
        let hwnd = CreateWindowExW(ex, class, w!("My Dock: franja reservada"), WS_POPUP, 0, 0, 1, 1, None, None, Some(instance.into()), None).ok()?;
        let _ = SetLayeredWindowAttributes(hwnd, COLORREF(0), 0, LWA_ALPHA);
        let _ = ShowWindow(hwnd, SW_SHOWNOACTIVATE);
        Some(hwnd.0 as isize)
    }
}

/// Los avisos del Explorador a la appbar (posición, pantalla completa) no se usan: las barras se
/// revisan solas
unsafe extern "system" fn strip_proc(hwnd: HWND, msg: u32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
    unsafe { DefWindowProcW(hwnd, msg, wparam, lparam) }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn monitor(id: u32, x: i32, width: i32, height: i32, primary: bool, scale: f64) -> Monitor {
        let bounds = Rect { x, y: 0, width, height };
        Monitor { id, label: format!("Monitor {id}"), bounds, work_area: bounds, scale, primary }
    }

    fn rect(x: i32, y: i32, width: i32, height: i32) -> Rect {
        Rect { x, y, width, height }
    }

    #[test]
    fn lives_on_the_primary_monitor() {
        let monitors = [monitor(1, -1080, 1080, 1920, false, 1.0), monitor(2, 0, 2560, 1440, true, 1.0)];
        assert_eq!(target(&monitors).map(|m| m.id), Some(2));
        // Sin principal (no debería pasar): el primero
        let no_primary = [monitor(7, 100, 1280, 1024, false, 1.0)];
        assert_eq!(target(&no_primary).map(|m| m.id), Some(7));
        assert!(target(&[]).is_none());
    }

    #[test]
    fn parts_in_window_css_pixels() {
        // El principal a la derecha del vertical, al 125 %
        let m = Monitor { bounds: rect(1080, 0, 2560, 1440), work_area: rect(1080, 40, 2560, 1320), ..monitor(2, 1080, 2560, 1440, true, 1.25) };
        let parts = Parts { topbar: Some(rect(1080, 0, 2560, 850)), widgets: Some(rect(3140, 40, 500, 1350)), taskbar: None };
        let value = layout(&parts, &m);
        assert_eq!(value["topbar"], json!({ "x": 0.0, "y": 0.0, "width": 2048.0, "height": 680.0 }));
        assert_eq!(value["widgets"], json!({ "x": 1648.0, "y": 32.0, "width": 400.0, "height": 1080.0 }));
        assert!(value["taskbar"].is_null());
        // Lo que dejan libre las barras: 32 px arriba y 64 abajo
        assert_eq!(value["work"], json!({ "x": 0.0, "y": 32.0, "width": 2048.0, "height": 1056.0 }));
    }

    #[test]
    fn only_windows_on_its_monitor() {
        let m = monitor(2, 0, 2560, 1440, true, 1.0);
        let windows = [rect(-1080, 0, 1080, 1920), rect(200, 100, 800, 600), rect(200, 100, 800, 600), rect(2400, 900, 400, 300)];
        let value = covering(&windows, &m);
        // La del monitor de al lado no cuenta; la repetida, una vez; la que asoma, sí
        assert_eq!(value, json!([
            { "x": 200.0, "y": 100.0, "width": 800.0, "height": 600.0 },
            { "x": 2400.0, "y": 900.0, "width": 400.0, "height": 300.0 },
        ]));
    }

    #[test]
    fn notices_when_it_was_moved() {
        let wanted = Rect { x: 0, y: 0, width: 2560, height: 1440 };
        assert!(!out_of_place(wanted, wanted, false));
        // Como se vio: del tamaño de una maximizada, con el marco fuera de la pantalla
        assert!(out_of_place(Rect { x: -8, y: -8, width: 2576, height: 1456 }, wanted, false));
        // Minimizada no: la restaura la capa
        assert!(!out_of_place(Rect { x: -32000, y: -32000, width: 160, height: 28 }, wanted, true));
    }

    #[test]
    fn tracks_its_parts() {
        let mut parts = Parts::default();
        assert!(!parts.any());
        *parts.slot(Part::Widgets) = Some(rect(0, 0, 10, 10));
        assert!(parts.any());
        *parts.slot(Part::Widgets) = None;
        *parts.slot(Part::TopBar) = Some(rect(0, 0, 10, 10));
        assert!(parts.any() && parts.taskbar.is_none() && parts.widgets.is_none());
    }
}
