//! Capa de la ventana.
//!
//! Manda el dock detrás de la ventana activa cuando está en pantalla completa o tapa alguna isla,
//! y lo devuelve encima cuando esa ventana se mueve, se cierra o se activa otra que no estorba.
//! La ventana activa la informa el módulo "window" del helper (helper/WindowMode.cs); las islas,
//! la UI (useIslandBounds), en píxeles CSS relativos a la ventana.
//!
//! Detalles:
//!  - Todo se compara en píxeles físicos (lo que da el helper): las islas se convierten con la
//!    posición y la escala de la ventana, en vez de pasar la ventana activa a DIP.
//!  - SetWindowPos se llama aquí, no en el helper ("below"): así va en el hilo principal justo
//!    después de quitar el "siempre encima" y tao no pierde la cuenta de en qué estado está.
//!
//! La barra de tareas propia (taskbar.rs) usa otro criterio (`Mode::Fullscreen`): como la de
//! Windows, se queda encima de las ventanas normales y solo se aparta de una ventana en pantalla
//! completa que la tape (un juego o un vídeo en su monitor).
//!
//! "Mostrar escritorio" (Win+D, o la esquina de la barra): Windows minimiza lo que se puede
//! minimizar (el dock y la barra no tienen botón de minimizar) y sube el escritorio por encima de
//! todo, también de lo que va siempre encima. Cuando el escritorio pasa al frente, la ventana se
//! vuelve a subir a mano por encima de él (y, si Windows llegó a minimizarla, se restaura). Ir
//! siempre encima no basta: tao no hace nada si cree que ya lo está.
//!
//! Los widgets del escritorio (desktop_widgets.rs) van al revés (`Mode::Desktop`): abajo, sobre el
//! fondo de pantalla y debajo de todas las ventanas, como si fueran parte del escritorio. Con
//! "Mostrar escritorio" se suben encima de él, como el dock, y vuelven abajo en cuanto se activa
//! otra ventana. No se usa HWND_BOTTOM: con un fondo de pantalla animado o en presentación, el
//! escritorio tiene más de una ventana y la de más abajo puede no ser la que se ve; en vez de eso
//! se colocan detrás de la última ventana que se dibuja antes del fondo.

use crate::display::Rect;
use crate::helper::Helper;
use serde_json::Value;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Duration;
use tauri::WebviewWindow;
use windows::Win32::Foundation::{HWND, RECT};
use windows::Win32::Graphics::Dwm::{DWMWA_CLOAKED, DwmGetWindowAttribute};
use windows::Win32::UI::WindowsAndMessaging::{
    GW_HWNDNEXT, GW_HWNDPREV, GWL_EXSTYLE, GetClassNameW, GetWindow, GetWindowLongW, GetWindowRect, HWND_NOTOPMOST, HWND_TOPMOST, IsIconic,
    IsWindowVisible, SW_SHOWNOACTIVATE, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOOWNERZORDER, SWP_NOSIZE, SetWindowPos, ShowWindow, WS_EX_TOPMOST,
};

/// El escritorio: activo, la ventana vuelve a subirse por encima de él (ver arriba)
const DESKTOP_CLASSES: [&str; 2] = ["Progman", "WorkerW"];

/// Barra de tareas de Windows: con ella activa la ventana vuelve a estar encima
const TASKBAR_CLASSES: [&str; 2] = ["Shell_TrayWnd", "Shell_SecondaryTrayWnd"];

/// Explorer puede terminar de subir el escritorio después de activarlo, y el aviso del helper
/// llega con algo de retraso: tras subirse encima de él, se repite un par de veces
const REASSERT_AFTER: [Duration; 2] = [Duration::from_millis(150), Duration::from_millis(600)];

/// Ventanas que se miran por encima de la propia para saber si el escritorio la tapa
const MAX_ABOVE: usize = 64;

/// Lo mismo para los widgets del escritorio, que están abajo: por encima (y por debajo) tienen
/// todas las ventanas, también las ocultas, que son la mayoría
const MAX_WINDOWS: usize = 2048;

/// Interfaz pasajera del sistema (Alt+Tab, vista de tareas, menú Inicio, búsqueda...): no cambia
/// nada, para que el dock no parpadee mientras cambias de ventana
const TRANSIENT_CLASSES: [&str; 7] = [
    "MultitaskingViewFrame",
    "XamlExplorerHostIslandWindow",
    "ForegroundStaging",
    "Windows.UI.Core.CoreWindow",
    "TaskListThumbnailWnd",
    "NotifyIconOverflowWindow",
    "TopLevelWindowForOverflowXamlIsland",
];

const MAX_ISLANDS: usize = 50;

/// Ventana activa según el helper
#[derive(Clone, Debug, PartialEq)]
struct Foreground {
    hwnd: isize,
    pid: u32,
    class_name: String,
    minimized: bool,
    cloaked: bool,
    fullscreen: bool,
    rect: Rect,
}

fn int(value: &Value) -> Option<i32> {
    value.as_i64().and_then(|n| i32::try_from(n).ok())
}

/// {"type":"foreground","window":{hwnd,pid,className,minimized,cloaked,fullscreen,rect}}
fn parse_foreground(window: &Value) -> Option<Foreground> {
    let rect = &window["rect"];
    Some(Foreground {
        // El hwnd llega como texto (cabe en 64 bits)
        hwnd: window["hwnd"].as_str()?.parse().ok()?,
        pid: u32::try_from(window["pid"].as_u64()?).ok()?,
        class_name: window["className"].as_str().unwrap_or_default().to_string(),
        minimized: window["minimized"].as_bool().unwrap_or(false),
        cloaked: window["cloaked"].as_bool().unwrap_or(false),
        fullscreen: window["fullscreen"].as_bool().unwrap_or(false),
        rect: Rect { x: int(&rect["x"])?, y: int(&rect["y"])?, width: int(&rect["width"])?, height: int(&rect["height"])? },
    })
}

fn intersects(a: &Rect, b: &Rect) -> bool {
    a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height
}

/// Islas de la UI (píxeles CSS dentro de la ventana) -> píxeles físicos de pantalla
fn to_screen(rects: &Value, origin: (i32, i32), scale: f64) -> Vec<Rect> {
    let Some(list) = rects.as_array() else { return Vec::new() };
    let px = |v: f64| (v * scale).round() as i32;
    list.iter()
        .take(MAX_ISLANDS)
        .filter_map(|r| {
            let [x, y, w, h] = ["x", "y", "width", "height"].map(|k| r[k].as_f64().filter(|n| n.is_finite()));
            let (x, y, w, h) = (x?, y?, w?, h?);
            Some(Rect { x: origin.0 + px(x), y: origin.1 + px(y), width: px(w), height: px(h) })
        })
        .collect()
}

#[derive(Debug, PartialEq)]
enum Decision {
    /// Detrás de esta ventana
    Behind(isize),
    /// Otra vez siempre encima
    Front,
    /// El escritorio pasó al frente (este hwnd): subirse encima de él, aunque ya se fuera siempre encima
    AboveDesktop(isize),
    /// Abajo, sobre el fondo de pantalla (los widgets del escritorio)
    Bottom,
    /// Nada que cambiar (o estado de paso: llegará otro evento enseguida)
    Keep,
}

/// Cuándo se aparta la ventana
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Mode {
    /// El dock: detrás de la ventana activa si está en pantalla completa o tapa una isla
    Islands,
    /// La barra de tareas: solo detrás de una ventana en pantalla completa que la tape
    Fullscreen,
    /// Los widgets del escritorio: debajo de todas las ventanas, sobre el fondo de pantalla
    Desktop,
}

#[derive(Default)]
struct State {
    islands: Vec<Rect>,
    foreground: Option<Foreground>,
    /// hwnd de la ventana detrás de la que está el dock (None = encima de todo)
    behind_of: Option<isize>,
    /// Escritorio por encima del que ya se subió mientras sigue activo (los cambios de las islas
    /// no lo repiten)
    above_desktop: Option<isize>,
    /// Solo `Mode::Desktop`: None recién creada (aún sin bajar), Some(true) abajo, Some(false)
    /// subida con el escritorio (o puede estarlo)
    lowered: Option<bool>,
}

fn is_desktop(fg: &Foreground) -> bool {
    DESKTOP_CLASSES.contains(&fg.class_name.as_str())
}

fn decide(state: &State, own_pid: u32, mode: Mode) -> Decision {
    if let Some(desktop) = state.foreground.as_ref().filter(|fg| is_desktop(fg)) {
        return if state.above_desktop == Some(desktop.hwnd) { Decision::Keep } else { Decision::AboveDesktop(desktop.hwnd) };
    }
    if mode == Mode::Desktop {
        return decide_desktop(state, own_pid);
    }

    let go_behind = match &state.foreground {
        // Nada activo, la barra de tareas o el propio dock
        None => false,
        Some(fg) if fg.pid == own_pid || TASKBAR_CLASSES.contains(&fg.class_name.as_str()) => false,
        Some(fg) if fg.minimized || fg.cloaked || TRANSIENT_CLASSES.contains(&fg.class_name.as_str()) => {
            return Decision::Keep;
        }
        Some(fg) => match mode {
            Mode::Islands => fg.fullscreen || state.islands.iter().any(|island| intersects(&fg.rect, island)),
            Mode::Fullscreen => fg.fullscreen && state.islands.iter().any(|island| intersects(&fg.rect, island)),
            Mode::Desktop => false,
        },
    };

    match (go_behind, state.behind_of) {
        (true, Some(of)) if Some(of) == state.foreground.as_ref().map(|fg| fg.hwnd) => Decision::Keep,
        (true, _) => Decision::Behind(state.foreground.as_ref().map_or(0, |fg| fg.hwnd)),
        (false, Some(_)) => Decision::Front,
        (false, None) => Decision::Keep,
    }
}

/// Los widgets del escritorio bajan en cuanto se activa otra ventana (si no lo estaban ya). Con
/// el propio dock, la barra de tareas, nada activo o un estado de paso (Alt+Tab, el menú Inicio)
/// no se mueven, salvo recién creados: si el escritorio los había subido, siguen encima de él
fn decide_desktop(state: &State, own_pid: u32) -> Decision {
    let other_window = state.foreground.as_ref().is_some_and(|fg| {
        fg.pid != own_pid
            && !fg.minimized
            && !fg.cloaked
            && !TASKBAR_CLASSES.contains(&fg.class_name.as_str())
            && !TRANSIENT_CLASSES.contains(&fg.class_name.as_str())
    });
    match state.lowered {
        Some(true) => Decision::Keep,
        Some(false) if !other_window => Decision::Keep,
        _ => Decision::Bottom,
    }
}

pub struct WindowLayer {
    own_pid: u32,
    mode: Mode,
    state: Mutex<State>,
    /// La ventana a mover (la barra de tareas puede cerrarse y volver a crearse)
    window: Mutex<Option<WebviewWindow>>,
    /// Cambia con cada decisión: los reintentos de AboveDesktop se cancelan si llega otra
    epoch: Arc<AtomicU64>,
}

/// Se suscribe al módulo "window" del helper; hay que llamarlo antes de `helper.start()`
pub fn start(helper: &Arc<Helper>, mode: Mode) -> Arc<WindowLayer> {
    let layer = Arc::new(WindowLayer {
        own_pid: std::process::id(),
        mode,
        state: Mutex::default(),
        window: Mutex::new(None),
        epoch: Arc::new(AtomicU64::new(0)),
    });
    let l = Arc::clone(&layer);
    helper.on("window", move |msg| {
        if msg["type"] != "foreground" {
            return;
        }
        let mut state = l.state.lock().unwrap();
        state.foreground = parse_foreground(&msg["window"]);
        l.apply(&mut state);
    });
    layer
}

impl WindowLayer {
    /// Con la ventana creada empieza a actuar (antes solo apunta la ventana activa). Otra ventana
    /// sustituye a la anterior: se empieza encima de todo
    pub fn attach(&self, window: WebviewWindow) {
        *self.window.lock().unwrap() = Some(window);
        let mut state = self.state.lock().unwrap();
        state.behind_of = None;
        state.above_desktop = None;
        state.lowered = None;
        self.apply(&mut state);
    }

    /// La ventana se va a cerrar: deja de moverla hasta que llegue otra
    pub fn detach(&self) {
        *self.window.lock().unwrap() = None;
        self.epoch.fetch_add(1, Ordering::SeqCst);
    }

    /// Islas de la UI, en píxeles CSS relativos a la ventana
    pub fn set_islands(&self, rects: &Value) {
        let Some(window) = self.window.lock().unwrap().clone() else { return };
        let (Ok(origin), Ok(scale)) = (window.inner_position(), window.scale_factor()) else { return };
        let islands = to_screen(rects, (origin.x, origin.y), scale);
        let mut state = self.state.lock().unwrap();
        state.islands = islands;
        self.apply(&mut state);
    }

    /// Zona a proteger ya en píxeles físicos de pantalla (la barra de tareas: su ventana)
    pub fn set_area(&self, area: Rect) {
        let mut state = self.state.lock().unwrap();
        state.islands = vec![area];
        self.apply(&mut state);
    }

    fn apply(&self, state: &mut State) {
        let Some(window) = self.window.lock().unwrap().clone() else { return };
        // Activa otra ventana: la próxima vez que pase al frente el escritorio habrá que subirse otra vez
        if !state.foreground.as_ref().is_some_and(is_desktop) {
            state.above_desktop = None;
        }
        let decision = decide(state, self.own_pid, self.mode);
        if decision != Decision::Keep {
            self.epoch.fetch_add(1, Ordering::SeqCst);
        }
        match decision {
            Decision::Keep => {}
            Decision::Behind(other) => {
                state.behind_of = Some(other);
                let w = window.clone();
                // En el hilo principal y en este orden: primero tao quita el "siempre encima"
                // (y lo apunta), luego se coloca justo detrás de la ventana activa sin activarse
                let _ = window.run_on_main_thread(move || {
                    let _ = w.set_always_on_top(false);
                    if let Ok(dock) = w.hwnd() {
                        let flags = SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_NOOWNERZORDER;
                        let _ = unsafe { SetWindowPos(dock, Some(HWND(other as *mut _)), 0, 0, 0, 0, flags) };
                    }
                });
            }
            Decision::Front => {
                state.behind_of = None;
                let _ = window.set_always_on_top(true);
            }
            // Explorer puede terminar de bajar el escritorio (al salir de "Mostrar escritorio") un
            // poco después de activarse la ventana: se repite como al subir
            Decision::Bottom => {
                state.lowered = Some(true);
                self.now_and_again(window, "al activarse otra ventana", lower);
            }
            Decision::AboveDesktop(desktop) if self.mode == Mode::Desktop => {
                state.above_desktop = Some(desktop);
                state.lowered = Some(false);
                self.now_and_again(window, "al activarse el escritorio", lift);
            }
            Decision::AboveDesktop(desktop) => {
                state.behind_of = None;
                state.above_desktop = Some(desktop);
                // Por si venía de estar detrás de otra (tao apunta que vuelve a ir siempre encima);
                // si ya lo estaba no hace nada, de ahí la subida a mano
                let _ = window.set_always_on_top(true);
                self.now_and_again(window, "al activarse el escritorio", raise);
            }
        }
    }

    /// Ahora y otra vez tras cada `REASSERT_AFTER`, mientras no se decida otra cosa
    fn now_and_again(&self, window: WebviewWindow, when: &'static str, action: fn(&WebviewWindow, &'static str)) {
        action(&window, when);
        let epoch = self.epoch.load(Ordering::SeqCst);
        let current = Arc::clone(&self.epoch);
        thread::spawn(move || {
            for delay in REASSERT_AFTER {
                thread::sleep(delay);
                if current.load(Ordering::SeqCst) != epoch {
                    return; // ya se decidió otra cosa
                }
                action(&window, "de nuevo");
            }
        });
    }
}

/// ¿Hay una ventana del escritorio visible por encima de esta?
fn covered_by_desktop(hwnd: HWND) -> bool {
    let mut current = hwnd;
    for _ in 0..MAX_ABOVE {
        let Ok(above) = (unsafe { GetWindow(current, GW_HWNDPREV) }) else { return false };
        if above.0.is_null() {
            return false;
        }
        let mut buf = [0u16; 32];
        let len = unsafe { GetClassNameW(above, &mut buf) }.max(0) as usize;
        let class = String::from_utf16_lossy(&buf[..len]);
        if DESKTOP_CLASSES.contains(&class.as_str()) && unsafe { IsWindowVisible(above) }.as_bool() {
            return true;
        }
        current = above;
    }
    false
}

fn desktop_class(hwnd: HWND) -> bool {
    let mut buf = [0u16; 32];
    let len = unsafe { GetClassNameW(hwnd, &mut buf) }.max(0) as usize;
    DESKTOP_CLASSES.contains(&String::from_utf16_lossy(&buf[..len]).as_str())
}

fn is_topmost(hwnd: HWND) -> bool {
    (unsafe { GetWindowLongW(hwnd, GWL_EXSTYLE) } as u32) & WS_EX_TOPMOST.0 != 0
}

/// Se dibuja: visible, sin minimizar y sin ocultar por el sistema (otro escritorio virtual, apps
/// de la Store suspendidas)
fn drawn(hwnd: HWND) -> bool {
    if !unsafe { IsWindowVisible(hwnd) }.as_bool() || unsafe { IsIconic(hwnd) }.as_bool() {
        return false;
    }
    let mut cloaked = 0u32;
    let ok = unsafe { DwmGetWindowAttribute(hwnd, DWMWA_CLOAKED, (&mut cloaked as *mut u32).cast(), size_of::<u32>() as u32) }.is_ok();
    !(ok && cloaked != 0)
}

fn window_rect(hwnd: HWND) -> Option<Rect> {
    let mut r = RECT::default();
    unsafe { GetWindowRect(hwnd, &mut r) }.ok()?;
    Some(Rect::from(r))
}

/// ¿El escritorio tapa esta ventana? ("Mostrar escritorio" lo sube por encima de todo.) Solo
/// cuenta una ventana del escritorio que se dibuje y la pise: Explorer tiene varias WorkerW,
/// casi todas ocultas
fn desktop_covers(hwnd: HWND) -> bool {
    let Some(own) = window_rect(hwnd) else { return false };
    let mut current = hwnd;
    for _ in 0..MAX_WINDOWS {
        let Ok(above) = (unsafe { GetWindow(current, GW_HWNDPREV) }) else { return false };
        if above.0.is_null() {
            return false;
        }
        if drawn(above) && desktop_class(above) && window_rect(above).is_some_and(|r| intersects(&r, &own)) {
            return true;
        }
        current = above;
    }
    false
}

/// Debajo de las ventanas que se ven y encima del escritorio: baja desde la propia ventana y se
/// pone detrás de la última que se dibuja antes del fondo de pantalla. Lo que queda por debajo
/// del fondo no se ve, así que no cuenta (algunas apps se mandan abajo del todo, y detrás de
/// ellas los widgets quedarían tapados). Devuelve si tuvo que moverse
fn place_on_desktop(hwnd: HWND) -> bool {
    let mut lowest = None;
    let mut current = hwnd;
    for _ in 0..MAX_WINDOWS {
        let Ok(below) = (unsafe { GetWindow(current, GW_HWNDNEXT) }) else { break };
        if below.0.is_null() {
            break;
        }
        if drawn(below) {
            if desktop_class(below) {
                break;
            }
            lowest = Some(below);
        }
        current = below;
    }
    let Some(lowest) = lowest else { return false };
    let flags = SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_NOOWNERZORDER;
    unsafe { SetWindowPos(hwnd, Some(lowest), 0, 0, 0, 0, flags) }.is_ok()
}

/// Los widgets del escritorio, abajo: sin "siempre encima" (si se subieron con el escritorio) y
/// detrás de todas las ventanas que se ven
fn lower(window: &WebviewWindow, when: &'static str) {
    let w = window.clone();
    let label = window.label().to_string();
    let _ = window.run_on_main_thread(move || {
        let _ = w.set_always_on_top(false);
        let Ok(hwnd) = w.hwnd() else { return };
        // tao no lo quita si cree que ya no lo tenía
        if is_topmost(hwnd) {
            let flags = SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_NOOWNERZORDER;
            let _ = unsafe { SetWindowPos(hwnd, Some(HWND_NOTOPMOST), 0, 0, 0, 0, flags) };
        }
        if place_on_desktop(hwnd) {
            println!("[capa] {label}: baja al escritorio {when}");
        }
    });
}

/// Los widgets del escritorio con el escritorio activo: si "Mostrar escritorio" lo subió por
/// encima de ellos (o Windows los minimizó), encima de él, como el dock. Si no (un clic en el
/// fondo de pantalla, también en el otro monitor), abajo, donde ya estaban: no se suben por
/// encima de tus ventanas
fn lift(window: &WebviewWindow, when: &'static str) {
    let w = window.clone();
    let _ = window.run_on_main_thread(move || {
        let Ok(hwnd) = w.hwnd() else { return };
        if unsafe { IsIconic(hwnd) }.as_bool() || desktop_covers(hwnd) {
            let _ = w.set_always_on_top(true);
            raise(&w, when);
        } else if !is_topmost(hwnd) {
            place_on_desktop(hwnd);
        }
    });
}

/// Encima de todo otra vez, sin activarse; si Windows la había minimizado, se restaura. Apunta
/// en el registro lo que tuvo que arreglar (para saber qué hizo Windows con ella)
fn raise(window: &WebviewWindow, when: &'static str) {
    let w = window.clone();
    let label = window.label().to_string();
    let _ = window.run_on_main_thread(move || {
        let Ok(hwnd) = w.hwnd() else { return };
        let iconic = unsafe { IsIconic(hwnd) }.as_bool();
        let topmost = (unsafe { GetWindowLongW(hwnd, GWL_EXSTYLE) } as u32) & WS_EX_TOPMOST.0 != 0;
        let covered = covered_by_desktop(hwnd);
        if iconic {
            let _ = unsafe { ShowWindow(hwnd, SW_SHOWNOACTIVATE) };
        }
        let flags = SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_NOOWNERZORDER;
        let _ = unsafe { SetWindowPos(hwnd, Some(HWND_TOPMOST), 0, 0, 0, 0, flags) };
        if iconic || !topmost || covered {
            println!("[capa] {label}: vuelve encima {when} (minimizada: {iconic}, siempre encima: {topmost}, tapada por el escritorio: {covered})");
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    const ME: u32 = 100;

    fn fg(hwnd: isize, class: &str, rect: Rect) -> Foreground {
        Foreground { hwnd, pid: 7, class_name: class.into(), minimized: false, cloaked: false, fullscreen: false, rect }
    }

    fn rect(x: i32, y: i32, width: i32, height: i32) -> Rect {
        Rect { x, y, width, height }
    }

    fn with(foreground: Option<Foreground>, islands: Vec<Rect>, behind_of: Option<isize>) -> State {
        State { islands, foreground, behind_of, ..State::default() }
    }

    #[test]
    fn parses_helper_message() {
        let msg = json!({
            "hwnd": "132456", "pid": 4321, "className": "Chrome_WidgetWin_1", "minimized": false,
            "cloaked": false, "fullscreen": true, "rect": { "x": -8, "y": 0, "width": 2576, "height": 1440 },
        });
        let parsed = parse_foreground(&msg).unwrap();
        assert_eq!(parsed.hwnd, 132456);
        assert_eq!(parsed.pid, 4321);
        assert!(parsed.fullscreen);
        assert_eq!(parsed.rect, rect(-8, 0, 2576, 1440));
        assert!(parse_foreground(&Value::Null).is_none()); // "window": null (nada activo)
        assert!(parse_foreground(&json!({ "hwnd": 5, "pid": 1 })).is_none());
    }

    #[test]
    fn islands_to_screen() {
        let rects = json!([
            { "x": 10, "y": 8, "width": 100, "height": 32 },
            { "x": "no", "y": 0, "width": 1, "height": 1 },
        ]);
        // Ventana en el monitor de la izquierda, escala 150 %
        assert_eq!(to_screen(&rects, (-1080, -170), 1.5), [rect(-1065, -158, 150, 48)]);
        assert!(to_screen(&json!("x"), (0, 0), 1.0).is_empty());
        let many: Vec<Value> = (0..80).map(|_| json!({ "x": 0, "y": 0, "width": 1, "height": 1 })).collect();
        assert_eq!(to_screen(&Value::Array(many), (0, 0), 1.0).len(), MAX_ISLANDS);
    }

    #[test]
    fn decisions() {
        let island = rect(0, 0, 300, 40);
        let below_islands = rect(0, 100, 800, 600);
        let over_island = rect(0, 0, 800, 600);

        // Ventana normal que no toca las islas: encima
        assert_eq!(decide(&with(Some(fg(1, "App", below_islands)), vec![island], None), ME, Mode::Islands), Decision::Keep);
        // Tapa una isla o está en pantalla completa: detrás de ella
        assert_eq!(decide(&with(Some(fg(1, "App", over_island)), vec![island], None), ME, Mode::Islands), Decision::Behind(1));
        let mut full = fg(2, "Game", below_islands);
        full.fullscreen = true;
        assert_eq!(decide(&with(Some(full.clone()), vec![], None), ME, Mode::Islands), Decision::Behind(2));
        // Ya está detrás de esa misma: nada; de otra: se recoloca
        assert_eq!(decide(&with(Some(full.clone()), vec![], Some(2)), ME, Mode::Islands), Decision::Keep);
        assert_eq!(decide(&with(Some(full), vec![], Some(1)), ME, Mode::Islands), Decision::Behind(2));

        // Se movió y ya no estorba, la barra de tareas, el propio dock o nada: encima
        assert_eq!(decide(&with(Some(fg(1, "App", below_islands)), vec![island], Some(1)), ME, Mode::Islands), Decision::Front);
        assert_eq!(decide(&with(Some(fg(3, "Shell_TrayWnd", over_island)), vec![island], Some(1)), ME, Mode::Islands), Decision::Front);
        let mut dock = fg(4, "Tauri Window", over_island);
        dock.pid = ME;
        assert_eq!(decide(&with(Some(dock), vec![island], Some(1)), ME, Mode::Islands), Decision::Front);
        assert_eq!(decide(&with(None, vec![island], Some(1)), ME, Mode::Islands), Decision::Front);

        // Estados de paso: Alt+Tab, minimizada u oculta (cloaked): no se toca nada
        assert_eq!(decide(&with(Some(fg(5, "MultitaskingViewFrame", over_island)), vec![island], Some(1)), ME, Mode::Islands), Decision::Keep);
        let mut minimized = fg(1, "App", over_island);
        minimized.minimized = true;
        assert_eq!(decide(&with(Some(minimized), vec![island], None), ME, Mode::Islands), Decision::Keep);
        let mut cloaked = fg(1, "App", over_island);
        cloaked.cloaked = true;
        assert_eq!(decide(&with(Some(cloaked), vec![island], Some(1)), ME, Mode::Islands), Decision::Keep);
    }

    #[test]
    fn desktop_in_front() {
        let island = rect(0, 0, 300, 40);
        let desktop = rect(0, 0, 1920, 1080);
        // Win+D: el escritorio tapa también lo que va siempre encima. Encima de él otra vez, aunque
        // ya se estuviera encima (sin escritorio de por medio no haría falta) y en los dos modos
        for mode in [Mode::Islands, Mode::Fullscreen] {
            assert_eq!(decide(&with(Some(fg(3, "WorkerW", desktop)), vec![island], None), ME, mode), Decision::AboveDesktop(3));
            assert_eq!(decide(&with(Some(fg(4, "Progman", desktop)), vec![island], Some(1)), ME, mode), Decision::AboveDesktop(4));
        }
        // Ya se subió encima de ese escritorio: los cambios de las islas no lo repiten
        let mut state = with(Some(fg(3, "WorkerW", desktop)), vec![island], None);
        state.above_desktop = Some(3);
        assert_eq!(decide(&state, ME, Mode::Islands), Decision::Keep);
        // Otra ventana del escritorio (Progman tras WorkerW, p. ej.): de nuevo
        state.foreground = Some(fg(5, "WorkerW", desktop));
        assert_eq!(decide(&state, ME, Mode::Islands), Decision::AboveDesktop(5));
    }

    #[test]
    fn desktop_mode() {
        let screen = rect(0, 0, 2560, 1440);
        let app = fg(1, "App", rect(0, 0, 800, 600));
        let mut dock = fg(4, "Tauri Window", screen);
        dock.pid = ME;

        // Recién creados: abajo, aunque lo activo sea el propio dock o no haya nada
        for foreground in [Some(app.clone()), Some(dock.clone()), None] {
            assert_eq!(decide(&with(foreground, vec![], None), ME, Mode::Desktop), Decision::Bottom);
        }

        // Ya abajo: nada, sea cual sea la ventana (una en pantalla completa los tapa igual)
        let mut low = with(Some(app.clone()), vec![], None);
        low.lowered = Some(true);
        assert_eq!(decide(&low, ME, Mode::Desktop), Decision::Keep);
        let mut game = fg(2, "Game", screen);
        game.fullscreen = true;
        low.foreground = Some(game);
        assert_eq!(decide(&low, ME, Mode::Desktop), Decision::Keep);

        // El escritorio al frente: se mira si los tapa, una vez por ventana del escritorio
        low.foreground = Some(fg(3, "WorkerW", screen));
        assert_eq!(decide(&low, ME, Mode::Desktop), Decision::AboveDesktop(3));
        low.above_desktop = Some(3);
        assert_eq!(decide(&low, ME, Mode::Desktop), Decision::Keep);

        // Subidos con el escritorio: el dock, la barra, Alt+Tab, una minimizada o nada no los
        // bajan; otra ventana, sí
        let mut up = with(None, vec![], None);
        up.lowered = Some(false);
        let mut minimized = app.clone();
        minimized.minimized = true;
        let neutral = [Some(dock), Some(fg(5, "Shell_TrayWnd", screen)), Some(fg(6, "MultitaskingViewFrame", screen)), Some(minimized), None];
        for foreground in neutral {
            up.foreground = foreground;
            assert_eq!(decide(&up, ME, Mode::Desktop), Decision::Keep);
        }
        up.foreground = Some(app);
        assert_eq!(decide(&up, ME, Mode::Desktop), Decision::Bottom);
    }

    #[test]
    fn fullscreen_mode() {
        let bar = rect(0, 1000, 1920, 80);
        let other_monitor = rect(1920, 0, 1920, 1080);
        // Una ventana normal (aunque la tape) no la aparta
        assert_eq!(decide(&with(Some(fg(1, "App", rect(0, 0, 1920, 1080))), vec![bar], None), ME, Mode::Fullscreen), Decision::Keep);
        // Pantalla completa en su monitor: detrás; en otro monitor: se queda encima
        let mut game = fg(2, "Game", rect(0, 0, 1920, 1080));
        game.fullscreen = true;
        assert_eq!(decide(&with(Some(game.clone()), vec![bar], None), ME, Mode::Fullscreen), Decision::Behind(2));
        game.rect = other_monitor;
        assert_eq!(decide(&with(Some(game), vec![bar], None), ME, Mode::Fullscreen), Decision::Keep);
        // Se cierra el juego: vuelve encima
        assert_eq!(decide(&with(Some(fg(1, "App", rect(0, 0, 800, 600))), vec![bar], Some(2)), ME, Mode::Fullscreen), Decision::Front);
    }
}
