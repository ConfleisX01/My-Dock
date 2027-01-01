//! Barra de tareas propia: la barra de apps del dock en su propia ventana, pegada al borde que se
//! elija de cualquier monitor, en lugar de la barra de tareas de Windows.
//!
//! - La ventana ("taskbar") es transparente, siempre encima y deja pasar los clics fuera de la
//!   barra (click_through.rs). Se aparta solo de una ventana en pantalla completa que la tape
//!   (window_layer.rs, `Mode::Fullscreen`).
//! - "Reservar espacio" la registra como appbar (SHAppBarMessage): las ventanas maximizadas se
//!   quedan fuera de ella, como con la barra de Windows. El grosor lo dice la UI (el de la barra
//!   sin lupa); con ocultación automática no se reserva nada.
//! - "Ocultar la barra de Windows" oculta la de ese monitor (Shell_TrayWnd o
//!   Shell_SecondaryTrayWnd) y pone la ocultación automática de Windows para que no reserve su
//!   franja; esa opción es global, afecta a las barras de todos los monitores. Para devolverla
//!   siempre hay tres redes: al cerrar el dock, al arrancar (si quedó oculta de una vez anterior,
//!   <datos>/taskbar-restore.json) y el helper (TaskbarGuard.cs), que la devuelve si el dock
//!   muere sin hacerlo. Si el Explorador se reinicia y la vuelve a mostrar, se oculta otra vez.
//!
//! - "En todos los monitores": una ventana más en cada uno de los demás monitores
//!   ("taskbar-<id>"); la principal ("taskbar") sigue en el monitor elegido y es la de Win+1…9.
//! - En el monitor principal, la barra principal no tiene ventana propia: va en la del escritorio
//!   (desk.rs, etiqueta "desk") con la barra superior y los widgets, y su reserva en una ventana
//!   invisible (desk::reserve). Aquí se decide su sitio igual que el de las demás.
//! - "Apartarse de las ventanas": la barra se esconde (queda la pestaña) mientras una ventana
//!   maximizada o que la pise esté en su monitor; aquí solo se decide, la UI la esconde.
//! - Win+1…9 (win_keys.rs): abren las apps de la barra en su orden; los resuelve la UI.
//! - Una barra que deja de hacer falta no se cierra al momento: se esconde y se cierra pasados
//!   `PARK` segundos si no vuelve a hacer falta. Así desactivarla y activarla seguido no reutiliza
//!   una ventana con el cierre ya encolado (desaparecía) y volver a mostrarla es instantáneo.
//!
//! - Botones de Inicio y de la bandeja: Inicio pulsa la tecla Windows. La bandeja (los iconos
//!   junto al reloj) solo existe en la barra de Windows, así que se la deja asomar un momento con
//!   el foco en la bandeja (Win+B) y se vuelve a ocultar cuando ya no se usa.
//!
//! Hilos: el hilo principal nunca espera al candado de este módulo, y con el candado cogido nunca
//! se espera al hilo principal (mover la ventana, appbar): eso se le encola con
//! `run_on_main_thread`. Si no, se bloquean el uno al otro (la reserva hace que el Explorador
//! mande mensajes a las ventanas del dock y espere respuesta). La ventana se crea sin el candado.
//!
//! Los ajustes van en <datos>/dock-taskbar.json (se necesitan antes de crear la ventana); el
//! aspecto de la barra (tamaño, lupa, ocultación) sigue en el store de apps de la UI.

use crate::desk::{self, Desk};
use crate::display::{self, Monitor, Rect};
use crate::helper::Helper;
use crate::paths;
use crate::window_layer::{self, WindowLayer};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use crate::win_keys::WinNumbers;
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, TryLockError};
use std::thread;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize, WebviewUrl, WebviewWindow, WebviewWindowBuilder};
use windows::Win32::Foundation::{HWND, LPARAM, POINT, RECT};
use windows::Win32::Graphics::Dwm::{DWMWA_CLOAKED, DWMWA_EXTENDED_FRAME_BOUNDS, DwmGetWindowAttribute};
use windows::Win32::Graphics::Gdi::PtInRect;
use windows::Win32::System::Power::{GetSystemPowerStatus, SYSTEM_POWER_STATUS};
use windows::Win32::UI::Input::KeyboardAndMouse::{
    INPUT, INPUT_0, INPUT_KEYBOARD, KEYBD_EVENT_FLAGS, KEYBDINPUT, KEYEVENTF_EXTENDEDKEY, KEYEVENTF_KEYUP, SendInput, VIRTUAL_KEY,
    VK_DOWN, VK_LEFT, VK_LWIN, VK_MENU, VK_RIGHT, VK_UP,
};
use windows::Win32::Graphics::Gdi::{MONITOR_DEFAULTTONEAREST, MonitorFromRect, MonitorFromWindow};
use windows::Win32::UI::Shell::{
    ABE_BOTTOM, ABE_LEFT, ABE_RIGHT, ABE_TOP, ABM_GETSTATE, ABM_NEW, ABM_QUERYPOS, ABM_REMOVE, ABM_SETPOS, ABM_SETSTATE,
    APPBARDATA, SHAppBarMessage,
};
use windows::Win32::UI::WindowsAndMessaging::{
    EnumWindows, FindWindowExW, FindWindowW, GW_OWNER, GWL_EXSTYLE, GetClassNameW, GetCursorPos, GetForegroundWindow, GetWindow,
    GetWindowLongW, GetWindowRect, GetWindowThreadProcessId, IsIconic, IsWindow, IsWindowVisible, IsZoomed, SW_HIDE, SW_SHOWNA,
    ShowWindow, WM_APP, WS_EX_TOOLWINDOW,
};
use windows::core::{BOOL, w};

pub const LABEL: &str = "taskbar";

/// Cada cuánto se revisa todo (pantallas, barra de Windows, ventanas que la tapan)
const POLL: Duration = Duration::from_millis(250);
/// Cada cuántas vueltas se le recuerda al helper que vigile (por si se reinició)
const GUARD_EVERY: u32 = 20;
const REAPPLY: Duration = Duration::from_millis(50);
/// Una barra que deja de hacer falta se esconde y se cierra pasado este rato: si vuelve a hacer
/// falta antes (desactivar y activar, un monitor que parpadea) solo se muestra otra vez, sin
/// esperar a que cargue la página
const PARK: Duration = Duration::from_secs(20);
/// Lo más que se espera a que acabe de cerrarse una barra antes de crear la nueva
const CLOSING_WAIT: Duration = Duration::from_millis(2000);
/// Al cerrar, lo más que se espera al candado (el helper la devuelve si no se consigue)
const SHUTDOWN_WAIT: Duration = Duration::from_millis(1500);
/// Bandeja: lo mínimo que asoma la barra de Windows y cuánto sin usarla hasta ocultarla otra vez
const PEEK_MIN: Duration = Duration::from_millis(2000);
const PEEK_IDLE: Duration = Duration::from_millis(1500);
/// Para que la barra de Windows se haya mostrado antes de pedirle el foco
const PEEK_KEYS_DELAY: Duration = Duration::from_millis(120);
const VK_B: VIRTUAL_KEY = VIRTUAL_KEY(0x42);
const VK_D: VIRTUAL_KEY = VIRTUAL_KEY(0x44);
const VK_S: VIRTUAL_KEY = VIRTUAL_KEY(0x53);
/// Ventanas de la bandeja: con una de ellas activa se sigue usando
const TRAY_CLASSES: [&str; 5] = [
    "Shell_TrayWnd",
    "NotifyIconOverflowWindow",
    "TopLevelWindowForOverflowXamlIsland",
    "Windows.UI.Core.CoreWindow",
    "Shell_SecondaryTrayWnd",
];
/// Grosor de la ventana en píxeles CSS: la barra más grande con la lupa al máximo y, encima, el
/// menú de una app (lista de sus ventanas). En los laterales el menú va al lado. Fuera de la
/// barra y sus menús la ventana deja pasar los clics
const THICKNESS: f64 = 420.0;
const THICKNESS_SIDE: f64 = 400.0;
/// Lo más que se deja reservar (píxeles CSS)
const MAX_RESERVE: f64 = 160.0;
const ABS_AUTOHIDE: u32 = 0x1;
/// Ventanas que no cuentan para apartarse: el escritorio, las barras de Windows y la interfaz
/// pasajera del sistema (menú Inicio, búsqueda, Alt+Tab...)
const NOT_WINDOWS: [&str; 11] = [
    "Progman",
    "WorkerW",
    "Shell_TrayWnd",
    "Shell_SecondaryTrayWnd",
    "Windows.UI.Core.CoreWindow",
    "XamlExplorerHostIslandWindow",
    "MultitaskingViewFrame",
    "ForegroundStaging",
    "TaskListThumbnailWnd",
    "NotifyIconOverflowWindow",
    "TopLevelWindowForOverflowXamlIsland",
];
/// Mensaje con el que el Explorador avisaría a la appbar (no se usa: la posición se revisa sola)
const APPBAR_CALLBACK: u32 = WM_APP + 0x51;

// --- Ajustes -------------------------------------------------------------------------------------

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Edge {
    Bottom,
    Top,
    Left,
    Right,
}

impl Edge {
    fn vertical(self) -> bool {
        matches!(self, Edge::Left | Edge::Right)
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Align {
    Start,
    Center,
    End,
}

/// Cuándo se aparta la barra de las ventanas
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Dodge {
    Off,
    /// Con una ventana maximizada en su monitor
    Maximized,
    /// Con una ventana encima de la franja de la barra
    Overlap,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Settings {
    /// La barra de apps sale del dock a su propia ventana
    pub enabled: bool,
    /// None = el monitor principal (donde está la barra de Windows)
    pub display_id: Option<u32>,
    pub display_label: Option<String>,
    pub edge: Edge,
    pub align: Align,
    /// Ocultar la barra de tareas de Windows del mismo monitor
    pub hide_windows: bool,
    /// Que las ventanas maximizadas no la tapen
    pub reserve: bool,
    /// Una barra en cada monitor (la principal, en el elegido)
    pub all_monitors: bool,
    pub dodge: Dodge,
    /// Win+1…9 abren las apps de la barra
    pub hotkeys: bool,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            enabled: false,
            display_id: None,
            display_label: None,
            edge: Edge::Bottom,
            align: Align::Center,
            hide_windows: true,
            reserve: true,
            all_monitors: false,
            dodge: Dodge::Off,
            hotkeys: true,
        }
    }
}

impl Settings {
    /// Aplica los campos válidos de `patch`; lo demás se ignora
    fn merged(&self, patch: &Value) -> Self {
        let mut next = self.clone();
        if let Some(value) = patch.get("enabled").and_then(Value::as_bool) {
            next.enabled = value;
        }
        if let Some(id) = patch.get("displayId") {
            next.display_id = id.as_u64().and_then(|n| u32::try_from(n).ok());
        }
        if let Some(label) = patch.get("displayLabel") {
            next.display_label = label.as_str().map(|s| s.chars().take(120).collect());
        }
        if let Some(edge) = patch.get("edge").and_then(|v| Edge::deserialize(v).ok()) {
            next.edge = edge;
        }
        if let Some(align) = patch.get("align").and_then(|v| Align::deserialize(v).ok()) {
            next.align = align;
        }
        if let Some(value) = patch.get("hideWindows").and_then(Value::as_bool) {
            next.hide_windows = value;
        }
        if let Some(value) = patch.get("reserve").and_then(Value::as_bool) {
            next.reserve = value;
        }
        if let Some(value) = patch.get("allMonitors").and_then(Value::as_bool) {
            next.all_monitors = value;
        }
        if let Some(dodge) = patch.get("dodge").and_then(|v| Dodge::deserialize(v).ok()) {
            next.dodge = dodge;
        }
        if let Some(value) = patch.get("hotkeys").and_then(Value::as_bool) {
            next.hotkeys = value;
        }
        next
    }
}

fn load(file: &Path) -> Settings {
    let Ok(text) = std::fs::read_to_string(file) else { return Settings::default() };
    serde_json::from_str::<Value>(&text).map(|saved| Settings::default().merged(&saved)).unwrap_or_default()
}

// --- Geometría (sin efectos: se prueba suelta) -------------------------------------------------

/// Monitor de la barra: el elegido (por id o, si Windows lo renumeró, por nombre) o el principal
fn target<'a>(monitors: &'a [Monitor], settings: &Settings) -> Option<&'a Monitor> {
    let chosen = settings.display_id.and_then(|id| {
        monitors.iter().find(|m| m.id == id).or_else(|| {
            settings.display_label.as_ref().and_then(|label| monitors.iter().find(|m| &m.label == label))
        })
    });
    chosen.or_else(|| monitors.iter().find(|m| m.primary)).or_else(|| monitors.first())
}

fn css(value: f64, scale: f64) -> i32 {
    (value * scale).round() as i32
}

/// Franja de grosor `thickness` (píxeles físicos) pegada al borde `edge` de `area`
fn strip(area: Rect, edge: Edge, thickness: i32) -> Rect {
    let t = thickness.clamp(1, if edge.vertical() { area.width } else { area.height }.max(1));
    match edge {
        Edge::Bottom => Rect { y: area.y + area.height - t, height: t, ..area },
        Edge::Top => Rect { height: t, ..area },
        Edge::Left => Rect { width: t, ..area },
        Edge::Right => Rect { x: area.x + area.width - t, width: t, ..area },
    }
}

/// Área de trabajo sin la franja que reserva la propia barra (si la reserva en ese monitor)
fn work_area_without(monitor: &Monitor, reserved: Option<&Reserved>) -> Rect {
    let mut area = monitor.work_area;
    let Some(r) = reserved.filter(|r| r.monitor == monitor.bounds) else { return area };
    match r.edge {
        Edge::Bottom => area.height += r.thickness,
        Edge::Top => {
            area.y -= r.thickness;
            area.height += r.thickness;
        }
        Edge::Left => {
            area.x -= r.thickness;
            area.width += r.thickness;
        }
        Edge::Right => area.width += r.thickness,
    }
    // Nunca más allá del monitor
    let b = monitor.bounds;
    let x = area.x.max(b.x);
    let y = area.y.max(b.y);
    Rect {
        x,
        y,
        width: (area.x + area.width).min(b.x + b.width) - x,
        height: (area.y + area.height).min(b.y + b.height) - y,
    }
}

/// Dónde va la ventana: con la barra de Windows oculta, contra el borde del monitor; si no, dentro
/// del área de trabajo (encima de la barra de Windows si comparten borde)
fn window_area(monitor: &Monitor, settings: &Settings, reserved: Option<&Reserved>) -> Rect {
    let base = if settings.hide_windows { monitor.bounds } else { work_area_without(monitor, reserved) };
    let thickness = if settings.edge.vertical() { THICKNESS_SIDE } else { THICKNESS };
    strip(base, settings.edge, css(thickness, monitor.scale))
}

/// ¿Es la ventana de una barra (la principal o la de otro monitor)?
pub fn is_bar(label: &str) -> bool {
    label == LABEL || label.starts_with("taskbar-")
}

/// Las barras que tocan, (etiqueta, monitor): la principal en el monitor elegido y, con "en todos
/// los monitores", una en cada uno de los demás. Ninguna si está desactivada. La principal, en el
/// monitor del escritorio, va en su ventana (desk::LABEL)
fn bars(monitors: &[Monitor], settings: &Settings) -> Vec<(String, Monitor)> {
    if !settings.enabled {
        return Vec::new();
    }
    let Some(main) = target(monitors, settings) else { return Vec::new() };
    let hosted = desk::target(monitors).is_some_and(|m| m.id == main.id);
    let mut list = vec![((if hosted { desk::LABEL } else { LABEL }).to_string(), main.clone())];
    if settings.all_monitors {
        list.extend(monitors.iter().filter(|m| m.id != main.id).map(|m| (format!("{LABEL}-{}", m.id), m.clone())));
    }
    list
}

/// Ventana a la vista, para saber si tapa la barra (o los widgets, desk.rs)
#[derive(Clone, Copy, Debug)]
pub(crate) struct Seen {
    pub(crate) rect: Rect,
    maximized: bool,
}

fn intersects(a: &Rect, b: &Rect) -> bool {
    a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height
}

/// Franja que ocupa la barra sin lupa (`bar_css`: su grosor en píxeles CSS) a lo largo del borde
fn bar_strip(monitor: &Monitor, settings: &Settings, bar_css: f64) -> Rect {
    let base = if settings.hide_windows { monitor.bounds } else { monitor.work_area };
    strip(base, settings.edge, css(bar_css, monitor.scale))
}

/// ¿Hay que apartar la barra de `monitor`? `bar`: la franja que ocupa
fn is_covered(dodge: Dodge, monitor: &Monitor, bar: Rect, windows: &[Seen]) -> bool {
    let on_monitor = |r: &Rect| {
        let (cx, cy) = (r.x + r.width / 2, r.y + r.height / 2);
        let b = monitor.bounds;
        cx >= b.x && cx < b.x + b.width && cy >= b.y && cy < b.y + b.height
    };
    match dodge {
        Dodge::Off => false,
        Dodge::Maximized => windows.iter().any(|w| w.maximized && on_monitor(&w.rect)),
        Dodge::Overlap => windows.iter().any(|w| intersects(&w.rect, &bar)),
    }
}

/// Lo que se ve de una ventana, si se dibuja: visible, sin minimizar y sin esconder por el
/// sistema (otro escritorio virtual, apps de la Store suspendidas). Sin los bordes invisibles: una
/// maximizada en el monitor de al lado asomaría 8 px a este
pub(crate) fn visible_rect(h: HWND) -> Option<Rect> {
    unsafe {
        if !IsWindowVisible(h).as_bool() || IsIconic(h).as_bool() {
            return None;
        }
        let mut cloaked = 0u32;
        let ok = DwmGetWindowAttribute(h, DWMWA_CLOAKED, (&mut cloaked as *mut u32).cast(), size_of::<u32>() as u32).is_ok();
        if ok && cloaked != 0 {
            return None;
        }
        let mut r = RECT::default();
        let framed = DwmGetWindowAttribute(h, DWMWA_EXTENDED_FRAME_BOUNDS, (&mut r as *mut RECT).cast(), size_of::<RECT>() as u32).is_ok();
        if !framed {
            GetWindowRect(h, &mut r).ok()?;
        }
        if r.right <= r.left || r.bottom <= r.top {
            return None;
        }
        Some(Rect { x: r.left, y: r.top, width: r.right - r.left, height: r.bottom - r.top })
    }
}

/// Una ventana de app a la vista (como las de Alt+Tab): visible, sin minimizar ni esconder, sin
/// dueña y que no sea del dock ni del sistema
fn seen(h: HWND, own_pid: u32) -> Option<Seen> {
    unsafe {
        // Lo primero, lo que descarta a casi todas (la mayoría están ocultas)
        if !IsWindowVisible(h).as_bool() {
            return None;
        }
        if GetWindow(h, GW_OWNER).is_ok_and(|owner| !owner.0.is_null()) {
            return None;
        }
        if (GetWindowLongW(h, GWL_EXSTYLE) as u32) & WS_EX_TOOLWINDOW.0 != 0 {
            return None;
        }
        let mut pid = 0u32;
        GetWindowThreadProcessId(h, Some(&mut pid));
        if pid == own_pid {
            return None;
        }
        if NOT_WINDOWS.contains(&class_of(h).as_str()) {
            return None;
        }
        let rect = visible_rect(h)?;
        Some(Seen { rect, maximized: IsZoomed(h).as_bool() })
    }
}

/// Las ventanas de las apps que se ven ahora, de la de más arriba a la de más abajo
pub(crate) fn windows_on_screen(own_pid: u32) -> Vec<Seen> {
    unsafe extern "system" fn each(h: HWND, lp: LPARAM) -> BOOL {
        // lp es el &mut Vec de abajo, vivo durante la llamada
        let list = unsafe { &mut *(lp.0 as *mut Vec<isize>) };
        list.push(raw(h));
        BOOL(1)
    }
    let mut all: Vec<isize> = Vec::new();
    unsafe {
        let _ = EnumWindows(Some(each), LPARAM(&mut all as *mut Vec<isize> as isize));
    }
    all.into_iter().filter_map(|h| seen(hwnd(h), own_pid)).collect()
}

/// Si `outer` tapa entero `inner`
fn covers(outer: &Rect, inner: &Rect) -> bool {
    outer.x <= inner.x && outer.y <= inner.y && outer.x + outer.width >= inner.x + inner.width && outer.y + outer.height >= inner.y + inner.height
}

/// Si en el monitor hay una app o un juego en pantalla completa: una ventana a la vista que lo tapa
/// entero sin estar maximizada (una maximizada deja ver las barras). Cuenta aunque no sea la activa
pub(crate) fn fullscreen_on(monitor: &Rect, own_pid: u32) -> bool {
    windows_on_screen(own_pid).iter().any(|w| !w.maximized && covers(&w.rect, monitor))
}

// --- Barra de tareas de Windows ----------------------------------------------------------------

fn raw(hwnd: HWND) -> isize {
    hwnd.0 as isize
}

fn hwnd(raw: isize) -> HWND {
    HWND(raw as *mut _)
}

fn win_rect(r: Rect) -> RECT {
    RECT { left: r.x, top: r.y, right: r.x + r.width, bottom: r.y + r.height }
}

/// La barra principal (Shell_TrayWnd) y las de los demás monitores
fn windows_taskbars() -> Vec<HWND> {
    let mut list = Vec::new();
    unsafe {
        if let Ok(primary) = FindWindowW(w!("Shell_TrayWnd"), None) {
            list.push(primary);
        }
        let mut after: Option<HWND> = None;
        while let Ok(next) = FindWindowExW(None, after, w!("Shell_SecondaryTrayWnd"), None) {
            if next.0.is_null() {
                break;
            }
            list.push(next);
            after = Some(next);
        }
    }
    list.retain(|h| !h.0.is_null());
    list
}

/// La barra de Windows del monitor `monitor`
fn windows_taskbar_on(monitor: &Monitor) -> Option<HWND> {
    let wanted = unsafe { MonitorFromRect(&win_rect(monitor.bounds), MONITOR_DEFAULTTONEAREST) };
    windows_taskbars().into_iter().find(|&h| unsafe { MonitorFromWindow(h, MONITOR_DEFAULTTONEAREST) } == wanted)
}

/// Las barras de Windows de esos monitores, sin repetir
fn windows_taskbars_on(monitors: &[&Monitor]) -> Vec<isize> {
    let mut list = Vec::new();
    for h in monitors.iter().filter_map(|m| windows_taskbar_on(m)).map(raw) {
        if !list.contains(&h) {
            list.push(h);
        }
    }
    list
}

fn appbar_data(window: HWND) -> APPBARDATA {
    APPBARDATA { cbSize: size_of::<APPBARDATA>() as u32, hWnd: window, ..Default::default() }
}

fn autohide_on() -> bool {
    let mut data = appbar_data(HWND::default());
    (unsafe { SHAppBarMessage(ABM_GETSTATE, &mut data) } as u32) & ABS_AUTOHIDE != 0
}

fn set_autohide(on: bool) {
    let Ok(primary) = (unsafe { FindWindowW(w!("Shell_TrayWnd"), None) }) else { return };
    let mut data = appbar_data(primary);
    let state = unsafe { SHAppBarMessage(ABM_GETSTATE, &mut data) } as u32;
    let next = if on { state | ABS_AUTOHIDE } else { state & !ABS_AUTOHIDE };
    if next != state {
        data.lParam = LPARAM(next as isize);
        unsafe { SHAppBarMessage(ABM_SETSTATE, &mut data) };
    }
}

fn show_all_windows_taskbars() {
    for h in windows_taskbars() {
        let _ = unsafe { ShowWindow(h, SW_SHOWNA) };
    }
}

/// Registra (si `new`) y coloca la appbar; devuelve la franja que quedó. En el hilo principal: el
/// Explorador avisa a las ventanas del dock mientras tanto y ese hilo tiene que poder atenderlo.
/// También la usan las franjas de la ventana del escritorio (desk::reserve)
pub(crate) fn appbar_set(own: isize, new: bool, reserved: &Reserved) -> RECT {
    let mut data = appbar_data(hwnd(own));
    if new {
        data.uCallbackMessage = APPBAR_CALLBACK;
        unsafe { SHAppBarMessage(ABM_NEW, &mut data) };
    }
    data.uEdge = match reserved.edge {
        Edge::Bottom => ABE_BOTTOM,
        Edge::Top => ABE_TOP,
        Edge::Left => ABE_LEFT,
        Edge::Right => ABE_RIGHT,
    };
    // El Explorador ajusta el rectángulo para no pisar otras appbars; luego se fija el grosor
    data.rc = win_rect(reserved.monitor);
    unsafe { SHAppBarMessage(ABM_QUERYPOS, &mut data) };
    let (rc, t) = (&mut data.rc, reserved.thickness);
    match reserved.edge {
        Edge::Bottom => rc.top = rc.bottom - t,
        Edge::Top => rc.bottom = rc.top + t,
        Edge::Left => rc.right = rc.left + t,
        Edge::Right => rc.left = rc.right - t,
    }
    unsafe { SHAppBarMessage(ABM_SETPOS, &mut data) };
    data.rc
}

pub(crate) fn appbar_remove(own: isize) {
    let mut data = appbar_data(hwnd(own));
    unsafe { SHAppBarMessage(ABM_REMOVE, &mut data) };
}

/// Pulsa y suelta las teclas (en orden; se sueltan al revés), como si fuera el teclado. Las
/// flechas van como teclas extendidas (si no, Windows las toma por las del teclado numérico)
pub(crate) fn press_keys(keys: &[VIRTUAL_KEY]) {
    let key = |vk: VIRTUAL_KEY, flags: KEYBD_EVENT_FLAGS| {
        let extended = [VK_LEFT, VK_RIGHT, VK_UP, VK_DOWN].contains(&vk);
        let flags = if extended { flags | KEYEVENTF_EXTENDEDKEY } else { flags };
        INPUT {
            r#type: INPUT_KEYBOARD,
            Anonymous: INPUT_0 { ki: KEYBDINPUT { wVk: vk, wScan: 0, dwFlags: flags, time: 0, dwExtraInfo: 0 } },
        }
    };
    let inputs: Vec<INPUT> = keys
        .iter()
        .map(|&vk| key(vk, KEYBD_EVENT_FLAGS(0)))
        .chain(keys.iter().rev().map(|&vk| key(vk, KEYEVENTF_KEYUP)))
        .collect();
    unsafe { SendInput(&inputs, size_of::<INPUT>() as i32) };
}

/// Batería del equipo: { present, percent, charging }. Sin batería (un sobremesa), present: false
pub fn battery() -> Value {
    let mut status = SYSTEM_POWER_STATUS::default();
    if unsafe { GetSystemPowerStatus(&mut status) }.is_err() {
        return json!({ "present": false });
    }
    // BatteryFlag 128 = sin batería; 255 = desconocido
    let present = status.BatteryFlag != 128 && status.BatteryFlag != 255;
    let percent = (status.BatteryLifePercent <= 100).then_some(status.BatteryLifePercent);
    json!({
        "present": present && percent.is_some(),
        "percent": percent,
        "charging": status.ACLineStatus == 1,
    })
}

fn class_of(window: HWND) -> String {
    let mut buf = [0u16; 128];
    let len = unsafe { GetClassNameW(window, &mut buf) };
    String::from_utf16_lossy(&buf[..len.max(0) as usize])
}

/// Se está usando la bandeja: el puntero sobre la barra de Windows o sus iconos ocultos, o una
/// de sus ventanas activa (iconos ocultos, reloj, centro de actividades...)
fn tray_in_use() -> bool {
    unsafe {
        let mut cursor = POINT::default();
        let has_cursor = GetCursorPos(&mut cursor).is_ok();
        let pointer_over = |class: windows::core::PCWSTR| {
            FindWindowW(class, None).ok().filter(|h| IsWindowVisible(*h).as_bool()).is_some_and(|h| {
                let mut r = RECT::default();
                GetWindowRect(h, &mut r).is_ok() && PtInRect(&r, cursor).as_bool()
            })
        };
        if has_cursor && (pointer_over(w!("Shell_TrayWnd")) || pointer_over(w!("NotifyIconOverflowWindow"))) {
            return true;
        }
        let foreground = GetForegroundWindow();
        !foreground.0.is_null() && TRAY_CLASSES.contains(&class_of(foreground).as_str())
    }
}

fn read_restore(file: &Path) -> Option<bool> {
    let text = std::fs::read_to_string(file).ok()?;
    serde_json::from_str::<Value>(&text).ok()?["autohide"].as_bool()
}

// --- Gestor ------------------------------------------------------------------------------------

/// Barras escondidas a la espera de cerrarse y barras cerrándose. Candado propio y corto: lo coge
/// también el hilo principal (nunca se espera a ese hilo con él cogido)
#[derive(Default)]
struct Parking {
    /// Escondidas: etiqueta → turno (si se vuelve a esconder, el cierre pendiente ya no vale)
    parked: Mutex<HashMap<String, u64>>,
    /// Con el cierre ya encolado: no se reutilizan
    closing: Mutex<HashSet<String>>,
    turn: AtomicU64,
}

impl Parking {
    /// Apunta la barra como escondida; None si ya lo estaba o se está cerrando
    fn park(&self, label: &str) -> Option<u64> {
        if self.closing.lock().unwrap().contains(label) {
            return None;
        }
        let mut parked = self.parked.lock().unwrap();
        if parked.contains_key(label) {
            return None;
        }
        let turn = self.turn.fetch_add(1, Ordering::Relaxed) + 1;
        parked.insert(label.to_string(), turn);
        Some(turn)
    }

    /// Vuelve a hacer falta: true si estaba escondida (hay que mostrarla)
    fn unpark(&self, label: &str) -> bool {
        self.parked.lock().unwrap().remove(label).is_some()
    }

    /// Toca cerrarla si sigue escondida desde ese turno
    fn take_for_closing(&self, label: &str, turn: u64) -> bool {
        let mut parked = self.parked.lock().unwrap();
        if parked.get(label) != Some(&turn) {
            return false;
        }
        parked.remove(label);
        self.closing.lock().unwrap().insert(label.to_string());
        true
    }

    fn is_parked(&self, label: &str) -> bool {
        self.parked.lock().unwrap().contains_key(label)
    }

    fn is_closing(&self, label: &str) -> bool {
        self.closing.lock().unwrap().contains(label)
    }

    fn closed(&self, label: &str) {
        self.closing.lock().unwrap().remove(label);
    }
}

/// Franja reservada como appbar
#[derive(Clone, Debug, PartialEq)]
pub(crate) struct Reserved {
    pub(crate) monitor: Rect,
    pub(crate) edge: Edge,
    pub(crate) thickness: i32,
}

struct Inner {
    settings: Settings,
    /// Monitor de la barra principal ahora
    current: Option<u32>,
    /// Grosor de la barra en píxeles CSS, según la UI (0 = nada que reservar ni que tapar)
    bar_css: f64,
    /// Franja reservada por cada barra (por su etiqueta)
    reserved: HashMap<String, Reserved>,
    /// Some(ocultación automática de antes) mientras la barra de Windows está oculta por el dock
    hidden_windows: Option<bool>,
    /// Barras de Windows ocultas (para volver a mostrarlas si cambian los monitores)
    hidden_hwnds: Vec<isize>,
    /// La barra de Windows asoma para usar la bandeja: (desde cuándo, último uso)
    peek: Option<(Instant, Instant)>,
    /// Barras tapadas ahora por una ventana (se apartan)
    covered: Vec<String>,
}

pub struct Taskbar {
    app: AppHandle,
    helper: Arc<Helper>,
    /// La ventana del escritorio, donde va la principal en el monitor principal
    desk: Arc<Desk>,
    /// La principal va ahora en la ventana del escritorio (Win+1…9 se le mandan a ella)
    main_hosted: Arc<AtomicBool>,
    own_pid: u32,
    /// Capa de pantalla completa de cada barra (por su etiqueta)
    layers: Mutex<HashMap<String, Arc<WindowLayer>>>,
    parking: Arc<Parking>,
    /// Crear ventanas, de una en una: dos cambios seguidos no intentan crear la misma
    creating: Mutex<()>,
    numbers: WinNumbers,
    file: PathBuf,
    restore_file: PathBuf,
    inner: Mutex<Inner>,
    on_change: Box<dyn Fn(Value) + Send + Sync>,
}

/// Hay que llamarlo antes de `helper.start()` (la capa se suscribe a la ventana activa)
pub fn start(
    app: AppHandle,
    helper: &Arc<Helper>,
    desk: Arc<Desk>,
    app_data: &Path,
    on_change: impl Fn(Value) + Send + Sync + 'static,
) -> Arc<Taskbar> {
    let file = paths::data_file(app_data, "dock-taskbar.json");
    let restore_file = paths::data_file(app_data, "taskbar-restore.json");
    let settings = load(&file);
    let layers = HashMap::from([(LABEL.to_string(), window_layer::start(helper, window_layer::Mode::Fullscreen))]);
    let handle = app.clone();
    let main_hosted = Arc::new(AtomicBool::new(false));
    let hosted = Arc::clone(&main_hosted);
    let numbers = WinNumbers::new(move |index, shift| {
        let target = if hosted.load(Ordering::SeqCst) { desk::LABEL } else { LABEL };
        let _ = handle.emit_to(target, "taskbar:number", json!({ "index": index, "shift": shift }));
    });

    // Quedó oculta de una vez anterior (el dock y el helper murieron a la vez). Si ahora toca
    // ocultarla otra vez, se hereda cómo estaba la ocultación automática antes de todo
    let mut leftover = read_restore(&restore_file);
    if let Some(autohide) = leftover.filter(|_| !(settings.enabled && settings.hide_windows)) {
        println!("[taskbar] la barra de Windows seguía oculta de antes: se restaura");
        show_all_windows_taskbars();
        set_autohide(autohide);
        let _ = std::fs::remove_file(&restore_file);
        leftover = None;
    }

    Arc::new(Taskbar {
        app,
        helper: Arc::clone(helper),
        desk,
        main_hosted,
        own_pid: std::process::id(),
        layers: Mutex::new(layers),
        parking: Arc::default(),
        creating: Mutex::new(()),
        numbers,
        file,
        restore_file,
        inner: Mutex::new(Inner {
            settings,
            current: None,
            bar_css: 0.0,
            reserved: HashMap::new(),
            hidden_windows: leftover,
            hidden_hwnds: Vec::new(),
            peek: None,
            covered: Vec::new(),
        }),
        on_change: Box::new(on_change),
    })
}

impl Taskbar {
    /// Con el resto de la app lista: crea la ventana si está activada y empieza a vigilar
    pub fn attach(self: &Arc<Self>) {
        self.ensure_windows();
        {
            let mut inner = self.inner.lock().unwrap();
            self.sync(&mut inner);
        }
        let taskbar = Arc::clone(self);
        thread::spawn(move || {
            let mut last = signature(&display::monitors());
            let mut tick = 0u32;
            loop {
                thread::sleep(POLL);
                tick = tick.wrapping_add(1);
                let monitors = display::monitors();
                let now = signature(&monitors);
                if now != last {
                    last = now;
                    // Un monitor nuevo puede necesitar su barra: se crea sin el candado
                    taskbar.ensure_windows();
                    let mut inner = taskbar.inner.lock().unwrap();
                    taskbar.sync(&mut inner);
                    (taskbar.on_change)(taskbar.state_of(&inner));
                    continue;
                }
                let mut inner = taskbar.inner.lock().unwrap();
                taskbar.keep_windows_hidden(&mut inner, &monitors, tick % GUARD_EVERY == 0);
                if taskbar.update_covered(&mut inner, &monitors) {
                    (taskbar.on_change)(taskbar.state_of(&inner));
                }
            }
        });
    }

    pub fn state(&self) -> Value {
        self.state_of(&self.inner.lock().unwrap())
    }

    fn state_of(&self, inner: &Inner) -> Value {
        json!({
            "settings": inner.settings,
            "currentId": inner.current,
            "windowsHidden": inner.hidden_windows.is_some(),
            "covered": inner.covered,
        })
    }

    /// Cambia los ajustes desde la UI, los guarda y recoloca la barra. No desde el hilo principal
    pub fn update(&self, patch: &Value) -> Value {
        self.apply_patch(patch);
        // Las ventanas se crean sin el candado: crearlas espera al hilo principal
        self.ensure_windows();
        let mut inner = self.inner.lock().unwrap();
        self.sync(&mut inner);
        let state = self.state_of(&inner);
        (self.on_change)(state.clone());
        state
    }

    /// Guarda los ajustes nuevos
    fn apply_patch(&self, patch: &Value) {
        let monitors = display::monitors();
        let mut inner = self.inner.lock().unwrap();
        let mut next = inner.settings.merged(patch);
        // Al elegir un monitor se guarda también su nombre; un id que ya no existe se ignora
        if patch.get("displayId").is_some() {
            match next.display_id.map(|id| monitors.iter().find(|m| m.id == id)) {
                None => next.display_label = None,
                Some(Some(m)) => next.display_label = Some(m.label.clone()),
                Some(None) => {
                    next.display_id = inner.settings.display_id;
                    next.display_label = inner.settings.display_label.clone();
                }
            }
        }
        inner.settings = next;
        self.save(&inner.settings);
    }

    /// Grosor de la barra sin lupa (píxeles CSS; 0 = nada, p. ej. con ocultación automática): lo
    /// que se reserva y lo que se mira para apartarse de las ventanas
    pub fn set_reserve(&self, thickness: f64) {
        let thickness = if thickness.is_finite() { thickness.clamp(0.0, MAX_RESERVE) } else { 0.0 };
        let mut inner = self.inner.lock().unwrap();
        if (inner.bar_css - thickness).abs() < 0.5 {
            return;
        }
        inner.bar_css = thickness;
        self.sync(&mut inner);
    }

    /// Botón de Inicio: como pulsar la tecla Windows (abre o cierra el menú Inicio)
    /// Botones de la barra que son atajos de Windows: Inicio (Win), búsqueda (Win+S) y mostrar
    /// el escritorio (Win+D). false si la acción no existe
    pub fn press(&self, action: &str) -> bool {
        let keys: &[VIRTUAL_KEY] = match action {
            "start" => &[VK_LWIN],
            "search" => &[VK_LWIN, VK_S],
            "desktop" => &[VK_LWIN, VK_D],
            _ => return false,
        };
        press_keys(keys);
        true
    }

    /// Lo que solo está en la barra de Windows: la bandeja (Win+B pone el foco en sus iconos) y el
    /// calendario del reloj (Win+Alt+D). La barra asoma con eso abierto y se oculta sola al dejar
    /// de usarlo. Es siempre la del monitor principal. Si no estaba oculta, el atajo basta
    pub fn peek(&self, what: &str) -> bool {
        let keys: &'static [VIRTUAL_KEY] = match what {
            "tray" => &[VK_LWIN, VK_B],
            "clock" => &[VK_LWIN, VK_MENU, VK_D],
            _ => return false,
        };
        {
            let mut inner = self.inner.lock().unwrap();
            if inner.hidden_windows.is_some() {
                let now = Instant::now();
                inner.peek = Some((now, now));
                if let Ok(primary) = unsafe { FindWindowW(w!("Shell_TrayWnd"), None) } {
                    let _ = unsafe { ShowWindow(primary, SW_SHOWNA) };
                }
                println!("[taskbar] la barra de Windows asoma ({what})");
            }
        }
        thread::spawn(move || {
            thread::sleep(PEEK_KEYS_DELAY);
            press_keys(keys);
        });
        true
    }

    /// Al cerrar el dock (en el hilo principal): deja la barra de Windows y el área de trabajo
    /// como estaban. Sin esperar para siempre al candado: si no llega, el helper la devuelve
    pub fn shutdown(&self) {
        let Some(mut inner) = self.lock_for(SHUTDOWN_WAIT) else {
            eprintln!("[taskbar] sin acceso a la barra al cerrar: la restaura el helper");
            return;
        };
        for label in std::mem::take(&mut inner.reserved).into_keys() {
            if label == desk::LABEL {
                desk::unreserve(desk::STRIP_TASKBAR);
                continue;
            }
            if let Some(own) = self.app.get_webview_window(&label).and_then(|w| w.hwnd().ok()).map(raw) {
                appbar_remove(own); // ya en el hilo principal
            }
        }
        self.restore_windows(&mut inner);
        self.numbers.set_active(false);
    }

    fn lock_for(&self, wait: Duration) -> Option<MutexGuard<'_, Inner>> {
        let deadline = Instant::now() + wait;
        loop {
            match self.inner.try_lock() {
                Ok(guard) => return Some(guard),
                Err(TryLockError::WouldBlock) if Instant::now() < deadline => thread::sleep(Duration::from_millis(20)),
                Err(_) => return None,
            }
        }
    }

    fn save(&self, settings: &Settings) {
        let text = serde_json::to_string_pretty(settings).unwrap_or_default();
        if let Err(err) = paths::write_atomic(&self.file, &text) {
            eprintln!("[taskbar] no se pudieron guardar los ajustes: {err}");
        }
    }

    /// Pone todo como dicen los ajustes: ventana, sitio, reserva y barra de Windows
    fn sync(&self, inner: &mut Inner) {
        let monitors = display::monitors();
        let wanted = bars(&monitors, &inner.settings);
        inner.current = wanted.first().map(|(_, m)| m.id);
        inner.covered.retain(|label| wanted.iter().any(|(l, _)| l == label));

        // Las que sobran (desactivada, sin "todos los monitores" o un monitor que ya no está): se
        // esconden y, si no vuelven a hacer falta, se cierran luego
        for (label, window) in self.app.webview_windows() {
            if is_bar(&label) && !wanted.iter().any(|(l, _)| *l == label) {
                self.park(inner, &label, &window);
            }
        }
        // La principal fuera de la ventana del escritorio (o ninguna): esa parte se va
        let hosted = wanted.iter().any(|(label, _)| label == desk::LABEL);
        self.main_hosted.store(hosted, Ordering::SeqCst);
        if !hosted {
            self.unreserve(inner, desk::LABEL);
            self.desk.set(desk::Part::Taskbar, None);
        }
        if wanted.is_empty() {
            self.restore_windows(inner);
            self.numbers.set_active(false);
            return;
        }

        // Primero la barra de Windows (cambia el área de trabajo), luego la reserva y la ventana
        if inner.settings.hide_windows {
            let monitors: Vec<&Monitor> = wanted.iter().map(|(_, m)| m).collect();
            self.hide_windows(inner, &monitors);
        } else {
            self.restore_windows(inner);
        }

        let mut placed = false;
        for (label, monitor) in &wanted {
            // En la ventana del escritorio: solo su sitio y su reserva (la ventana es de desk.rs)
            if label == desk::LABEL {
                placed = true;
                self.reserve_hosted(inner, monitor);
                let area = window_area(monitor, &inner.settings, inner.reserved.get(label));
                self.desk.set(desk::Part::Taskbar, Some(area));
                println!("[taskbar] en el escritorio, en {} ({:?}): {}x{} en ({}, {})", monitor.label, inner.settings.edge, area.width, area.height, area.x, area.y);
                continue;
            }
            // Las crea update/attach (sin el candado); si aún no está, ya se colocará
            let Some(window) = self.app.get_webview_window(label) else { continue };
            if self.parking.is_closing(label) {
                continue;
            }
            placed = true;
            let unparked = self.parking.unpark(label);
            self.reserve(inner, label, &window, monitor);
            let area = window_area(monitor, &inner.settings, inner.reserved.get(label));
            set_bounds(&window, area);
            if unparked {
                // Detrás de colocarla (la cola del hilo principal va en orden), sin quitar el foco
                display::show_inactive(&window);
                if let Some(layer) = self.layers.lock().unwrap().get(label) {
                    layer.attach(window.clone());
                }
            }
            let w = window.clone();
            thread::spawn(move || {
                thread::sleep(REAPPLY);
                set_bounds(&w, area);
            });
            if let Some(layer) = self.layers.lock().unwrap().get(label) {
                layer.set_area(area);
            }
            println!("[taskbar] {label} en {} ({:?}): {}x{} en ({}, {})", monitor.label, inner.settings.edge, area.width, area.height, area.x, area.y);
        }
        self.numbers.set_active(placed && inner.settings.hotkeys);
    }

    /// Las barras que faltan según los ajustes y los monitores de ahora. Sin el candado: crear una
    /// ventana espera al hilo principal
    fn ensure_windows(&self) {
        let _one_at_a_time = self.creating.lock().unwrap();
        let settings = self.inner.lock().unwrap().settings.clone();
        // La del escritorio la crea desk.rs
        for (label, _) in bars(&display::monitors(), &settings).into_iter().filter(|(label, _)| label != desk::LABEL) {
            self.ensure_window(&label);
        }
    }

    /// Crea la ventana de una barra si no existe. Nunca con el candado cogido
    fn ensure_window(&self, label: &str) -> Option<WebviewWindow> {
        // Una que se está cerrando no sirve: se espera a que se vaya para crear otra con su nombre
        if self.parking.is_closing(label) {
            let deadline = Instant::now() + CLOSING_WAIT;
            while self.app.get_webview_window(label).is_some() && Instant::now() < deadline {
                thread::sleep(Duration::from_millis(20));
            }
            self.parking.closed(label);
        }
        if let Some(window) = self.app.get_webview_window(label) {
            return Some(window);
        }
        let built = WebviewWindowBuilder::new(&self.app, label, WebviewUrl::App("index.html".into()))
            .title("My Dock: barra de tareas")
            .transparent(true)
            .decorations(false)
            .shadow(false)
            .resizable(false)
            .maximizable(false)
            .minimizable(false)
            .always_on_top(true)
            .skip_taskbar(true)
            .focusable(false)
            .focused(false)
            .visible(true)
            .build();
        match built {
            Ok(window) => {
                let _ = window.set_ignore_cursor_events(true);
                let layer = Arc::clone(
                    self.layers
                        .lock()
                        .unwrap()
                        .entry(label.to_string())
                        .or_insert_with(|| window_layer::start(&self.helper, window_layer::Mode::Fullscreen)),
                );
                layer.attach(window.clone());
                crate::click_through::start(window.clone(), self.app.state::<Arc<crate::click_through::HitRegions>>().inner().clone(), true);
                Some(window)
            }
            Err(err) => {
                eprintln!("[taskbar] no se pudo crear la ventana {label}: {err}");
                None
            }
        }
    }

    /// Esconde una barra que sobra y encola su cierre para dentro de un rato
    fn park(&self, inner: &mut Inner, label: &str, window: &WebviewWindow) {
        let Some(turn) = self.parking.park(label) else { return };
        self.unreserve(inner, label);
        inner.covered.retain(|l| l != label);
        // Encolado detrás de quitar la reserva, que necesita la ventana
        let w = window.clone();
        let _ = window.run_on_main_thread(move || {
            let _ = w.hide();
        });
        println!("[taskbar] {label} escondida; se cierra en {}s si no vuelve a hacer falta", PARK.as_secs());

        let parking = Arc::clone(&self.parking);
        let layer = self.layers.lock().unwrap().get(label).cloned();
        // Escondida no hay nada que apartar de la pantalla completa; al volver se engancha otra vez
        if let Some(layer) = &layer {
            layer.detach();
        }
        let (label, window) = (label.to_string(), window.clone());
        thread::spawn(move || {
            thread::sleep(PARK);
            if !parking.is_parked(&label) {
                return;
            }
            let w = window.clone();
            // La última palabra, en el hilo principal: si mientras tanto volvió a hacer falta, se queda
            let _ = window.run_on_main_thread(move || {
                if !parking.take_for_closing(&label, turn) {
                    return;
                }
                if let Some(layer) = layer {
                    layer.detach();
                }
                println!("[taskbar] {label} cerrada");
                let _ = w.destroy();
            });
        });
    }

    // --- Reserva (appbar) ---

    /// Con "apartarse de las ventanas" no se reserva: las ventanas tienen que poder taparla
    fn reserve(&self, inner: &mut Inner, label: &str, window: &WebviewWindow, monitor: &Monitor) {
        let thickness = css(inner.bar_css, monitor.scale);
        if !inner.settings.reserve || inner.settings.dodge != Dodge::Off || thickness <= 0 {
            self.unreserve(inner, label);
            return;
        }
        let Ok(own) = window.hwnd().map(raw) else { return };
        let wanted = Reserved { monitor: monitor.bounds, edge: inner.settings.edge, thickness };
        if inner.reserved.get(label) == Some(&wanted) {
            return;
        }
        let new = !inner.reserved.contains_key(label);
        inner.reserved.insert(label.to_string(), wanted.clone());
        let _ = window.run_on_main_thread(move || {
            appbar_set(own, new, &wanted);
        });
    }

    /// La de la ventana del escritorio: con su propia ventana invisible (desk::reserve)
    fn reserve_hosted(&self, inner: &mut Inner, monitor: &Monitor) {
        let thickness = css(inner.bar_css, monitor.scale);
        if !inner.settings.reserve || inner.settings.dodge != Dodge::Off || thickness <= 0 {
            self.unreserve(inner, desk::LABEL);
            return;
        }
        let wanted = Reserved { monitor: monitor.bounds, edge: inner.settings.edge, thickness };
        if inner.reserved.get(desk::LABEL) == Some(&wanted) {
            return;
        }
        inner.reserved.insert(desk::LABEL.to_string(), wanted.clone());
        let _ = self.app.run_on_main_thread(move || desk::reserve(desk::STRIP_TASKBAR, &wanted));
    }

    fn unreserve(&self, inner: &mut Inner, label: &str) {
        if inner.reserved.remove(label).is_none() {
            return;
        }
        if label == desk::LABEL {
            let _ = self.app.run_on_main_thread(|| desk::unreserve(desk::STRIP_TASKBAR));
            return;
        }
        let Some(window) = self.app.get_webview_window(label) else { return };
        if let Ok(own) = window.hwnd().map(raw) {
            let _ = window.run_on_main_thread(move || appbar_remove(own));
        }
    }

    // --- Apartarse de las ventanas ---

    /// Apunta qué barras tapa ahora una ventana; true si cambió
    fn update_covered(&self, inner: &mut Inner, monitors: &[Monitor]) -> bool {
        let settings = &inner.settings;
        let now: Vec<String> = if settings.dodge == Dodge::Off || inner.bar_css <= 0.0 {
            Vec::new()
        } else {
            let windows = windows_on_screen(self.own_pid);
            bars(monitors, settings)
                .into_iter()
                .filter(|(_, m)| is_covered(settings.dodge, m, bar_strip(m, settings, inner.bar_css), &windows))
                .map(|(label, _)| label)
                .collect()
        };
        if now == inner.covered {
            return false;
        }
        inner.covered = now;
        true
    }

    // --- Barra de Windows ---

    fn hide_windows(&self, inner: &mut Inner, monitors: &[&Monitor]) {
        if inner.hidden_windows.is_none() {
            let before = autohide_on();
            // Se apunta antes de tocar nada: si el dock muere ahora, al arrancar se restaura
            let _ = paths::write_atomic(&self.restore_file, &json!({ "autohide": before }).to_string());
            inner.hidden_windows = Some(before);
            println!("[taskbar] se oculta la barra de Windows (ocultación automática antes: {before})");
        }
        set_autohide(true);
        // Si la barra cambió de monitor, la de Windows que ya no toca vuelve a verse
        let current = windows_taskbars_on(monitors);
        for &old in inner.hidden_hwnds.iter().filter(|old| !current.contains(old)) {
            let _ = unsafe { ShowWindow(hwnd(old), SW_SHOWNA) };
        }
        // Mientras asoma para usar la bandeja no se toca
        if inner.peek.is_none() {
            for &h in &current {
                let _ = unsafe { ShowWindow(hwnd(h), SW_HIDE) };
            }
        }
        inner.hidden_hwnds = current;
        self.guard(inner);
    }

    fn restore_windows(&self, inner: &mut Inner) {
        inner.peek = None;
        let Some(before) = inner.hidden_windows.take() else { return };
        inner.hidden_hwnds.clear();
        show_all_windows_taskbars();
        set_autohide(before);
        let _ = std::fs::remove_file(&self.restore_file);
        self.helper.send("taskbar", "release");
        println!("[taskbar] barra de Windows restaurada");
    }

    fn guard(&self, inner: &Inner) {
        if let Some(before) = inner.hidden_windows {
            self.helper.send("taskbar", if before { "guard 1" } else { "guard 0" });
        }
    }

    /// Cada medio segundo: el Explorador puede volver a mostrarla (al reiniciarse, al cambiar la
    /// ocultación automática desde Configuración de Windows...)
    fn keep_windows_hidden(&self, inner: &mut Inner, all: &[Monitor], remind: bool) {
        if inner.hidden_windows.is_none() {
            return;
        }
        // Asomando para la bandeja: se oculta otra vez cuando lleva un rato sin usarse
        if let Some((since, mut used)) = inner.peek {
            let now = Instant::now();
            if tray_in_use() {
                used = now;
                inner.peek = Some((since, used));
            }
            if now - since < PEEK_MIN || now - used < PEEK_IDLE {
                return;
            }
            inner.peek = None;
            println!("[taskbar] bandeja sin usar: la barra de Windows se oculta otra vez");
            inner.hidden_hwnds.clear(); // fuerza a ocultarla ya
        }
        let wanted = bars(all, &inner.settings);
        let monitors: Vec<&Monitor> = wanted.iter().map(|(_, m)| m).collect();
        let current = windows_taskbars_on(&monitors);
        let changed = current != inner.hidden_hwnds;
        let visible = current.iter().any(|&h| unsafe { IsWindow(Some(hwnd(h))).as_bool() && IsWindowVisible(hwnd(h)).as_bool() });
        if changed || visible || !autohide_on() {
            self.hide_windows(inner, &monitors);
        } else if remind {
            self.guard(inner);
        }
    }
}

/// Huella de las pantallas: si cambia, hay que recolocar
fn signature(monitors: &[Monitor]) -> Vec<(u32, Rect, Rect, u64)> {
    monitors.iter().map(|m| (m.id, m.bounds, m.work_area, m.scale.to_bits())).collect()
}

/// Encolado en el hilo principal, sin esperarlo (se llama con el candado cogido)
fn set_bounds(window: &WebviewWindow, area: Rect) {
    let w = window.clone();
    let _ = window.run_on_main_thread(move || {
        let _ = w.set_position(PhysicalPosition::new(area.x, area.y));
        let _ = w.set_size(PhysicalSize::new(area.width.max(1) as u32, area.height.max(1) as u32));
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    fn monitor(id: u32, label: &str, x: i32, primary: bool, scale: f64) -> Monitor {
        let bounds = Rect { x, y: 0, width: 1920, height: 1080 };
        Monitor { id, label: label.into(), bounds, work_area: Rect { height: 1040, ..bounds }, scale, primary }
    }

    #[test]
    fn fullscreen_means_covering_the_whole_monitor() {
        let screen = Rect { x: 0, y: 0, width: 2560, height: 1440 };
        assert!(covers(&screen, &screen));
        // Un poco más grande (el marco fuera de la pantalla) también la tapa
        assert!(covers(&Rect { x: -8, y: -8, width: 2576, height: 1456 }, &screen));
        // Una ventana que deja ver la barra de tareas, o en el otro monitor, no
        assert!(!covers(&Rect { x: 0, y: 0, width: 2560, height: 1380 }, &screen));
        assert!(!covers(&Rect { x: -1080, y: -170, width: 1080, height: 1920 }, &screen));
    }

    #[test]
    fn merges_only_valid_fields() {
        let base = Settings::default();
        let next = base.merged(&json!({ "enabled": true, "edge": "left", "align": "start", "hideWindows": "sí", "reserve": false }));
        assert!(next.enabled);
        assert_eq!(next.edge, Edge::Left);
        assert_eq!(next.align, Align::Start);
        assert!(next.hide_windows); // "sí" no es un booleano: se queda como estaba
        assert!(!next.reserve);
        assert_eq!(base.merged(&json!({ "edge": "diagonal" })).edge, Edge::Bottom);
        assert_eq!(base.merged(&json!({ "displayId": 7 })).display_id, Some(7));
        assert_eq!(base.merged(&json!({ "displayId": 7 })).merged(&json!({ "displayId": null })).display_id, None);
    }

    #[test]
    fn picks_monitor() {
        let monitors = [monitor(1, "Izquierda", -1920, false, 1.0), monitor(2, "Principal", 0, true, 1.0)];
        let mut settings = Settings::default();
        assert_eq!(target(&monitors, &settings).unwrap().id, 2); // por defecto, el principal
        settings.display_id = Some(1);
        assert_eq!(target(&monitors, &settings).unwrap().id, 1);
        // Windows cambió el id pero el nombre sigue: se reconoce por el nombre
        settings.display_id = Some(99);
        settings.display_label = Some("Izquierda".into());
        assert_eq!(target(&monitors, &settings).unwrap().id, 1);
        // Ni id ni nombre: el principal
        settings.display_label = Some("Desconectado".into());
        assert_eq!(target(&monitors, &settings).unwrap().id, 2);
    }

    #[test]
    fn merges_new_fields() {
        let next = Settings::default().merged(&json!({ "allMonitors": true, "dodge": "overlap", "hotkeys": false }));
        assert!(next.all_monitors);
        assert_eq!(next.dodge, Dodge::Overlap);
        assert!(!next.hotkeys);
        assert_eq!(next.merged(&json!({ "dodge": "siempre" })).dodge, Dodge::Overlap);
        // Por defecto: una sola barra, sin apartarse, con Win+1…9
        let base = Settings::default();
        assert!(!base.all_monitors && base.dodge == Dodge::Off && base.hotkeys);
    }

    #[test]
    fn one_bar_per_monitor() {
        let monitors = [monitor(1, "Izquierda", -1920, false, 1.0), monitor(2, "Principal", 0, true, 1.0), monitor(3, "Derecha", 1920, false, 1.0)];
        let mut settings = Settings { enabled: true, ..Settings::default() };
        let labels = |s: &Settings| bars(&monitors, s).into_iter().map(|(l, m)| (l, m.id)).collect::<Vec<_>>();
        // En el monitor principal, la principal va en la ventana del escritorio
        assert_eq!(labels(&settings), vec![("desk".to_string(), 2)]);
        settings.display_id = Some(1);
        assert_eq!(labels(&settings), vec![("taskbar".to_string(), 1)]);
        // En todos: la principal sigue en el elegido y es la primera
        settings.all_monitors = true;
        settings.display_id = Some(3);
        assert_eq!(labels(&settings), vec![("taskbar".into(), 3), ("taskbar-1".into(), 1), ("taskbar-2".into(), 2)]);
        settings.enabled = false;
        assert!(labels(&settings).is_empty());
        assert!(is_bar("taskbar") && is_bar("taskbar-2") && !is_bar("dock") && !is_bar("desk"));
    }

    #[test]
    fn dodges_windows() {
        let m = monitor(1, "M", 0, true, 1.0);
        let settings = Settings::default();
        let bar = bar_strip(&m, &settings, 80.0);
        assert_eq!(bar, Rect { x: 0, y: 1000, width: 1920, height: 80 });
        let seen = |x: i32, y: i32, w: i32, h: i32, maximized: bool| Seen { rect: Rect { x, y, width: w, height: h }, maximized };
        let maximized = seen(0, 0, 1920, 1080, true);
        let small = seen(100, 100, 800, 600, false);
        let low = seen(100, 600, 800, 450, false); // baja hasta y = 1050: pisa la barra
        let elsewhere = seen(1920, 0, 1920, 1080, true); // maximizada en el monitor de al lado
        assert!(!is_covered(Dodge::Off, &m, bar, &[maximized]));
        assert!(is_covered(Dodge::Maximized, &m, bar, &[small, maximized]));
        assert!(!is_covered(Dodge::Maximized, &m, bar, &[small, low, elsewhere]));
        assert!(is_covered(Dodge::Overlap, &m, bar, &[small, low]));
        assert!(!is_covered(Dodge::Overlap, &m, bar, &[small, elsewhere]));
    }

    #[test]
    fn window_strip() {
        let m = monitor(1, "M", 0, true, 1.5);
        let mut settings = Settings::default();
        // Abajo, con la barra de Windows oculta: contra el borde del monitor, 420 px CSS a 150 %
        assert_eq!(window_area(&m, &settings, None), Rect { x: 0, y: 1080 - 630, width: 1920, height: 630 });
        // Sin ocultarla: encima de ella (dentro del área de trabajo)
        settings.hide_windows = false;
        assert_eq!(window_area(&m, &settings, None), Rect { x: 0, y: 1040 - 630, width: 1920, height: 630 });
        // Lo que reserva la propia barra no la empuja hacia arriba
        let mut reserved_m = m.clone();
        reserved_m.work_area.height = 1040 - 90;
        let reserved = Reserved { monitor: m.bounds, edge: Edge::Bottom, thickness: 90 };
        assert_eq!(window_area(&reserved_m, &settings, Some(&reserved)), Rect { x: 0, y: 1040 - 630, width: 1920, height: 630 });
        // Laterales: más ancha (el nombre va al lado)
        settings.hide_windows = true;
        settings.edge = Edge::Right;
        assert_eq!(window_area(&m, &settings, None), Rect { x: 1920 - 600, y: 0, width: 600, height: 1080 });
        settings.edge = Edge::Top;
        assert_eq!(window_area(&m, &settings, None), Rect { x: 0, y: 0, width: 1920, height: 630 });
    }
}
