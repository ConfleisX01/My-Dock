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

use crate::display::{self, Monitor, Rect};
use crate::helper::Helper;
use crate::paths;
use crate::window_layer::{self, WindowLayer};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard, TryLockError};
use std::thread;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Manager, PhysicalPosition, PhysicalSize, WebviewUrl, WebviewWindow, WebviewWindowBuilder};
use windows::Win32::Foundation::{HWND, LPARAM, POINT, RECT};
use windows::Win32::Graphics::Gdi::PtInRect;
use windows::Win32::System::Power::{GetSystemPowerStatus, SYSTEM_POWER_STATUS};
use windows::Win32::UI::Input::KeyboardAndMouse::{
    INPUT, INPUT_0, INPUT_KEYBOARD, KEYBD_EVENT_FLAGS, KEYBDINPUT, KEYEVENTF_KEYUP, SendInput, VIRTUAL_KEY, VK_LWIN, VK_MENU,
};
use windows::Win32::Graphics::Gdi::{MONITOR_DEFAULTTONEAREST, MonitorFromRect, MonitorFromWindow};
use windows::Win32::UI::Shell::{
    ABE_BOTTOM, ABE_LEFT, ABE_RIGHT, ABE_TOP, ABM_GETSTATE, ABM_NEW, ABM_QUERYPOS, ABM_REMOVE, ABM_SETPOS, ABM_SETSTATE,
    APPBARDATA, SHAppBarMessage,
};
use windows::Win32::UI::WindowsAndMessaging::{
    FindWindowExW, FindWindowW, GetClassNameW, GetCursorPos, GetForegroundWindow, GetWindowRect, IsWindow, IsWindowVisible,
    SW_HIDE, SW_SHOWNA, ShowWindow, WM_APP,
};
use windows::core::w;

pub const LABEL: &str = "taskbar";

const POLL: Duration = Duration::from_millis(500);
/// Cada cuántas vueltas se le recuerda al helper que vigile (por si se reinició)
const GUARD_EVERY: u32 = 10;
const REAPPLY: Duration = Duration::from_millis(50);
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

/// Registra (si `new`) y coloca la appbar. En el hilo principal: el Explorador avisa a las
/// ventanas del dock mientras tanto y ese hilo tiene que poder atenderlo
fn appbar_set(own: isize, new: bool, reserved: &Reserved) {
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
}

fn appbar_remove(own: isize) {
    let mut data = appbar_data(hwnd(own));
    unsafe { SHAppBarMessage(ABM_REMOVE, &mut data) };
}

/// Pulsa y suelta las teclas (en orden; se sueltan al revés), como si fuera el teclado
fn press_keys(keys: &[VIRTUAL_KEY]) {
    let key = |vk: VIRTUAL_KEY, flags: KEYBD_EVENT_FLAGS| INPUT {
        r#type: INPUT_KEYBOARD,
        Anonymous: INPUT_0 { ki: KEYBDINPUT { wVk: vk, wScan: 0, dwFlags: flags, time: 0, dwExtraInfo: 0 } },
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

/// Franja reservada como appbar
#[derive(Clone, Debug, PartialEq)]
struct Reserved {
    monitor: Rect,
    edge: Edge,
    thickness: i32,
}

struct Inner {
    settings: Settings,
    /// Monitor donde está la barra ahora
    current: Option<u32>,
    /// Grosor a reservar en píxeles CSS, según la UI (0 = nada)
    reserve_css: f64,
    reserved: Option<Reserved>,
    /// Some(ocultación automática de antes) mientras la barra de Windows está oculta por el dock
    hidden_windows: Option<bool>,
    /// Barra de Windows que se ocultó (para volver a mostrarla si la barra cambia de monitor)
    hidden_hwnd: Option<isize>,
    /// La barra de Windows asoma para usar la bandeja: (desde cuándo, último uso)
    peek: Option<(Instant, Instant)>,
}

pub struct Taskbar {
    app: AppHandle,
    helper: Arc<Helper>,
    layer: Arc<WindowLayer>,
    file: PathBuf,
    restore_file: PathBuf,
    inner: Mutex<Inner>,
    on_change: Box<dyn Fn(Value) + Send + Sync>,
}

/// Hay que llamarlo antes de `helper.start()` (la capa se suscribe a la ventana activa)
pub fn start(app: AppHandle, helper: &Arc<Helper>, app_data: &Path, on_change: impl Fn(Value) + Send + Sync + 'static) -> Arc<Taskbar> {
    let file = paths::data_file(app_data, "dock-taskbar.json");
    let restore_file = paths::data_file(app_data, "taskbar-restore.json");
    let settings = load(&file);
    let layer = window_layer::start(helper, window_layer::Mode::Fullscreen);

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
        layer,
        file,
        restore_file,
        inner: Mutex::new(Inner {
            settings,
            current: None,
            reserve_css: 0.0,
            reserved: None,
            hidden_windows: leftover,
            hidden_hwnd: None,
            peek: None,
        }),
        on_change: Box::new(on_change),
    })
}

impl Taskbar {
    /// Con el resto de la app lista: crea la ventana si está activada y empieza a vigilar
    pub fn attach(self: &Arc<Self>) {
        if self.inner.lock().unwrap().settings.enabled {
            self.ensure_window();
        }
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
                let now = signature(&display::monitors());
                let mut inner = taskbar.inner.lock().unwrap();
                if now != last {
                    last = now;
                    taskbar.sync(&mut inner);
                    (taskbar.on_change)(taskbar.state_of(&inner));
                } else {
                    taskbar.keep_windows_hidden(&mut inner, tick % GUARD_EVERY == 0);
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
        })
    }

    /// Cambia los ajustes desde la UI, los guarda y recoloca la barra. No desde el hilo principal
    pub fn update(&self, patch: &Value) -> Value {
        let enabled = self.apply_patch(patch);
        // La ventana se crea sin el candado: crearla espera al hilo principal
        if enabled {
            self.ensure_window();
        }
        let mut inner = self.inner.lock().unwrap();
        self.sync(&mut inner);
        let state = self.state_of(&inner);
        (self.on_change)(state.clone());
        state
    }

    /// Guarda los ajustes nuevos; devuelve si la barra queda activada
    fn apply_patch(&self, patch: &Value) -> bool {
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
        inner.settings.enabled
    }

    /// Grosor que debe reservarse (píxeles CSS; 0 = nada, p. ej. con ocultación automática)
    pub fn set_reserve(&self, thickness: f64) {
        let thickness = if thickness.is_finite() { thickness.clamp(0.0, MAX_RESERVE) } else { 0.0 };
        let mut inner = self.inner.lock().unwrap();
        if (inner.reserve_css - thickness).abs() < 0.5 {
            return;
        }
        inner.reserve_css = thickness;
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
        if inner.reserved.take().is_some() {
            if let Some(own) = self.own_hwnd() {
                appbar_remove(own); // ya en el hilo principal
            }
        }
        self.restore_windows(&mut inner);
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

    fn own_hwnd(&self) -> Option<isize> {
        self.app.get_webview_window(LABEL).and_then(|w| w.hwnd().ok()).map(raw)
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
        let monitor = target(&monitors, &inner.settings).cloned();
        let (Some(monitor), true) = (monitor, inner.settings.enabled) else {
            inner.current = None;
            self.unreserve(inner);
            self.restore_windows(inner);
            if let Some(window) = self.app.get_webview_window(LABEL) {
                // Encolado detrás de quitar la reserva, que necesita la ventana
                let w = window.clone();
                let _ = window.run_on_main_thread(move || {
                    let _ = w.destroy();
                });
            }
            return;
        };

        // La crea update/attach (sin el candado); si aún no está, ya se colocará
        let Some(window) = self.app.get_webview_window(LABEL) else { return };
        inner.current = Some(monitor.id);

        // Primero la barra de Windows (cambia el área de trabajo), luego la reserva y la ventana
        if inner.settings.hide_windows {
            self.hide_windows(inner, &monitor);
        } else {
            self.restore_windows(inner);
        }
        self.reserve(inner, &window, &monitor);

        let area = window_area(&monitor, &inner.settings, inner.reserved.as_ref());
        set_bounds(&window, area);
        let w = window.clone();
        thread::spawn(move || {
            thread::sleep(REAPPLY);
            set_bounds(&w, area);
        });
        self.layer.set_area(area);
        println!("[taskbar] {} ({:?}): {}x{} en ({}, {})", monitor.label, inner.settings.edge, area.width, area.height, area.x, area.y);
    }

    /// Crea la ventana de la barra si no existe. Nunca con el candado cogido: espera al hilo
    /// principal
    fn ensure_window(&self) -> Option<WebviewWindow> {
        if let Some(window) = self.app.get_webview_window(LABEL) {
            return Some(window);
        }
        let built = WebviewWindowBuilder::new(&self.app, LABEL, WebviewUrl::App("index.html".into()))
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
                self.layer.attach(window.clone());
                crate::click_through::start(window.clone(), self.app.state::<Arc<crate::click_through::HitRegions>>().inner().clone());
                Some(window)
            }
            Err(err) => {
                eprintln!("[taskbar] no se pudo crear la ventana: {err}");
                None
            }
        }
    }

    // --- Reserva (appbar) ---

    fn reserve(&self, inner: &mut Inner, window: &WebviewWindow, monitor: &Monitor) {
        let thickness = css(inner.reserve_css, monitor.scale);
        if !inner.settings.reserve || thickness <= 0 {
            self.unreserve(inner);
            return;
        }
        let Ok(own) = window.hwnd().map(raw) else { return };
        let wanted = Reserved { monitor: monitor.bounds, edge: inner.settings.edge, thickness };
        if inner.reserved.as_ref() == Some(&wanted) {
            return;
        }
        let new = inner.reserved.is_none();
        inner.reserved = Some(wanted.clone());
        let _ = window.run_on_main_thread(move || appbar_set(own, new, &wanted));
    }

    fn unreserve(&self, inner: &mut Inner) {
        if inner.reserved.take().is_none() {
            return;
        }
        let Some(window) = self.app.get_webview_window(LABEL) else { return };
        if let Ok(own) = window.hwnd().map(raw) {
            let _ = window.run_on_main_thread(move || appbar_remove(own));
        }
    }

    // --- Barra de Windows ---

    fn hide_windows(&self, inner: &mut Inner, monitor: &Monitor) {
        if inner.hidden_windows.is_none() {
            let before = autohide_on();
            // Se apunta antes de tocar nada: si el dock muere ahora, al arrancar se restaura
            let _ = paths::write_atomic(&self.restore_file, &json!({ "autohide": before }).to_string());
            inner.hidden_windows = Some(before);
            println!("[taskbar] se oculta la barra de Windows (ocultación automática antes: {before})");
        }
        set_autohide(true);
        // Si la barra cambió de monitor, la de antes vuelve a verse
        let current = windows_taskbar_on(monitor).map(raw);
        if let Some(old) = inner.hidden_hwnd.filter(|&old| Some(old) != current) {
            let _ = unsafe { ShowWindow(hwnd(old), SW_SHOWNA) };
        }
        inner.hidden_hwnd = current;
        // Mientras asoma para usar la bandeja no se toca
        if let Some(h) = current.filter(|_| inner.peek.is_none()) {
            let _ = unsafe { ShowWindow(hwnd(h), SW_HIDE) };
        }
        self.guard(inner);
    }

    fn restore_windows(&self, inner: &mut Inner) {
        inner.peek = None;
        let Some(before) = inner.hidden_windows.take() else { return };
        inner.hidden_hwnd = None;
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
    fn keep_windows_hidden(&self, inner: &mut Inner, remind: bool) {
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
            inner.hidden_hwnd = None; // fuerza a ocultarla ya
        }
        let monitors = display::monitors();
        let Some(monitor) = target(&monitors, &inner.settings).cloned() else { return };
        let current = windows_taskbar_on(&monitor);
        let changed = current.map(raw) != inner.hidden_hwnd;
        let visible = current.is_some_and(|h| unsafe { IsWindow(Some(h)).as_bool() && IsWindowVisible(h).as_bool() });
        if changed || visible || !autohide_on() {
            self.hide_windows(inner, &monitor);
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
