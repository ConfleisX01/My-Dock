//! Capa de la ventana: port de electron/window-layer.cjs.
//!
//! Manda el dock detrás de la ventana activa cuando está en pantalla completa o tapa alguna isla,
//! y lo devuelve encima cuando esa ventana se mueve, se cierra o se activa otra que no estorba.
//! La ventana activa la informa el módulo "window" del helper (helper/WindowMode.cs); las islas,
//! la UI (useIslandBounds), en píxeles CSS relativos a la ventana.
//!
//! Diferencias con Electron:
//!  - Todo se compara en píxeles físicos (lo que da el helper): las islas se convierten con la
//!    posición y la escala de la ventana, en vez de pasar la ventana activa a DIP.
//!  - SetWindowPos se llama aquí, no en el helper ("below"): así va en el hilo principal justo
//!    después de quitar el "siempre encima" y tao no pierde la cuenta de en qué estado está.
//!
//! La barra de tareas propia (taskbar.rs) usa otro criterio (`Mode::Fullscreen`): como la de
//! Windows, se queda encima de las ventanas normales y solo se aparta de una ventana en pantalla
//! completa que la tape (un juego o un vídeo en su monitor).
//!
//! electron/keep-visible.cjs no se porta: main.cjs no lo usa (el dock sobrevive a Win+D por ir
//! siempre encima y fuera de la barra de tareas, y eso ya lo hace la ventana de Tauri).

use crate::display::Rect;
use crate::helper::Helper;
use serde_json::Value;
use std::sync::{Arc, Mutex};
use tauri::WebviewWindow;
use windows::Win32::Foundation::HWND;
use windows::Win32::UI::WindowsAndMessaging::{SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOOWNERZORDER, SWP_NOSIZE, SetWindowPos};

/// Escritorio y barra de tareas: con ellos activos el dock vuelve a estar encima
const SHELL_CLASSES: [&str; 4] = ["Progman", "WorkerW", "Shell_TrayWnd", "Shell_SecondaryTrayWnd"];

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
}

#[derive(Default)]
struct State {
    islands: Vec<Rect>,
    foreground: Option<Foreground>,
    /// hwnd de la ventana detrás de la que está el dock (None = encima de todo)
    behind_of: Option<isize>,
}

fn decide(state: &State, own_pid: u32, mode: Mode) -> Decision {
    let go_behind = match &state.foreground {
        // Nada activo, el escritorio, la barra de tareas o el propio dock
        None => false,
        Some(fg) if fg.pid == own_pid || SHELL_CLASSES.contains(&fg.class_name.as_str()) => false,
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
}

/// Se suscribe al módulo "window" del helper; hay que llamarlo antes de `helper.start()`
pub fn start(helper: &Arc<Helper>, mode: Mode) -> Arc<WindowLayer> {
    let layer = Arc::new(WindowLayer { own_pid: std::process::id(), mode, state: Mutex::default(), window: Mutex::new(None) });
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
        self.apply(&mut state);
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
        match decide(state, self.own_pid, self.mode) {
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
        }
    }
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
        State { islands, foreground, behind_of }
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

        // Se movió y ya no estorba, el escritorio, la barra de tareas, el propio dock o nada: encima
        assert_eq!(decide(&with(Some(fg(1, "App", below_islands)), vec![island], Some(1)), ME, Mode::Islands), Decision::Front);
        assert_eq!(decide(&with(Some(fg(3, "WorkerW", over_island)), vec![island], Some(1)), ME, Mode::Islands), Decision::Front);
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
