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
//! Las barras de tareas propias (taskbar.rs) y la ventana del escritorio (desk.rs, con la barra
//! superior y los widgets) usan otro criterio (`Mode::Fullscreen`): como la barra de Windows, se
//! quedan encima de las ventanas normales y solo se apartan de una ventana en pantalla completa
//! que las tape (un juego o un vídeo en su monitor).
//!
//! "Mostrar escritorio" (Win+D, o la esquina de la barra): Windows minimiza lo que se puede
//! minimizar (el dock y la barra no tienen botón de minimizar) y sube el escritorio por encima de
//! todo, también de lo que va siempre encima. Cuando el escritorio pasa al frente, la ventana se
//! vuelve a subir a mano por encima de él (y, si Windows llegó a minimizarla, se restaura). Ir
//! siempre encima no basta: tao no hace nada si cree que ya lo está.

use crate::display::Rect;
use crate::helper::Helper;
use serde_json::Value;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Duration;
use tauri::WebviewWindow;
use windows::Win32::Foundation::HWND;
use windows::Win32::UI::WindowsAndMessaging::{
    GW_HWNDPREV, GWL_EXSTYLE, GetClassNameW, GetWindow, GetWindowLongW, HWND_TOPMOST, IsIconic, IsWindowVisible, SW_SHOWNOACTIVATE,
    SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOOWNERZORDER, SWP_NOSIZE, SetWindowPos, ShowWindow, WS_EX_TOPMOST,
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
    /// Nada que cambiar (o estado de paso: llegará otro evento enseguida)
    Keep,
}

/// Cuándo se aparta la ventana
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Mode {
    /// El dock: detrás de la ventana activa si está en pantalla completa o tapa una isla
    Islands,
    /// Las barras y la ventana del escritorio: solo detrás de una ventana en pantalla completa
    /// que las tape
    Fullscreen,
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
}

fn is_desktop(fg: &Foreground) -> bool {
    DESKTOP_CLASSES.contains(&fg.class_name.as_str())
}

fn decide(state: &State, own_pid: u32, mode: Mode) -> Decision {
    if let Some(desktop) = state.foreground.as_ref().filter(|fg| is_desktop(fg)) {
        return if state.above_desktop == Some(desktop.hwnd) { Decision::Keep } else { Decision::AboveDesktop(desktop.hwnd) };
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
        },
    };

    match (go_behind, state.behind_of) {
        (true, Some(of)) if Some(of) == state.foreground.as_ref().map(|fg| fg.hwnd) => Decision::Keep,
        (true, _) => Decision::Behind(state.foreground.as_ref().map_or(0, |fg| fg.hwnd)),
        (false, Some(_)) => Decision::Front,
        (false, None) => Decision::Keep,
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
