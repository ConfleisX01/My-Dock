//! Monitor del dock: port de electron/display.cjs. Elige en qué monitor vive el dock y lo mantiene
//! ahí cuando cambian las pantallas (conectar/desconectar, apagar el monitor, cambiar resolución,
//! escala o la barra de tareas).
//!
//! Los ajustes van en <datos>/dock-display.json porque se necesitan antes de crear la ventana; la
//! primera vez se copian los de Electron (ver paths.rs). Su id no sirve aquí, pero el nombre del
//! monitor sí: se reconoce por él y se adopta el id nuevo (adopt_by_label).
//!
//! Diferencias con Electron:
//!  - Las pantallas se leen con Win32 (EnumDisplayMonitors y DisplayConfig, para el nombre real
//!    del monitor). El id es una huella de la ruta del dispositivo del monitor, que no cambia si
//!    Windows renumera las pantallas (en Electron sí); el nombre sigue sirviendo de respaldo.
//!  - `bounds` va en píxeles físicos: con escalas distintas encajan sin solaparse en el mapa.
//!  - Tauri no avisa de los cambios de pantalla: se revisan cada segundo (es barato).

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::collections::HashMap;
use crate::paths;
use std::path::PathBuf;
use std::sync::{Arc, Mutex, OnceLock};
use std::thread;
use std::time::Duration;
use tauri::{PhysicalPosition, PhysicalSize, WebviewWindow};
use windows::Win32::Devices::Display::{
    DISPLAYCONFIG_DEVICE_INFO_GET_SOURCE_NAME, DISPLAYCONFIG_DEVICE_INFO_GET_TARGET_NAME, DISPLAYCONFIG_DEVICE_INFO_HEADER,
    DISPLAYCONFIG_MODE_INFO, DISPLAYCONFIG_PATH_INFO, DISPLAYCONFIG_SOURCE_DEVICE_NAME, DISPLAYCONFIG_TARGET_DEVICE_NAME,
    DisplayConfigGetDeviceInfo, GetDisplayConfigBufferSizes, QDC_ONLY_ACTIVE_PATHS, QueryDisplayConfig,
};
use windows::Win32::Foundation::{ERROR_SUCCESS, HWND, LPARAM, RECT};
use windows::Win32::Graphics::Gdi::{EnumDisplayMonitors, GetMonitorInfoW, HDC, HMONITOR, MONITORINFO, MONITORINFOEXW};
use windows::Win32::UI::HiDpi::{GetDpiForMonitor, MDT_EFFECTIVE_DPI};
use windows::Win32::UI::WindowsAndMessaging::{GetForegroundWindow, SetForegroundWindow};
use windows::core::BOOL;

const POLL: Duration = Duration::from_millis(1000);
const SETTLE: Duration = Duration::from_millis(400); // Windows cambia las pantallas en varios pasos
const REAPPLY: Duration = Duration::from_millis(50); // al cambiar de escala, el primer ajuste usa la anterior
const MONITORINFOF_PRIMARY: u32 = 1;

// --- Pantallas ---------------------------------------------------------------------------------

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
pub struct Rect {
    pub x: i32,
    pub y: i32,
    pub width: i32,
    pub height: i32,
}

impl From<RECT> for Rect {
    fn from(r: RECT) -> Self {
        Self { x: r.left, y: r.top, width: r.right - r.left, height: r.bottom - r.top }
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct Monitor {
    pub id: u32,
    pub label: String,
    pub bounds: Rect,
    pub work_area: Rect,
    pub scale: f64,
    pub primary: bool,
}

impl Monitor {
    /// Lo que ve la UI (DockDisplay)
    fn public(&self) -> Value {
        json!({
            "id": self.id,
            "label": self.label,
            "bounds": self.bounds,
            "scaleFactor": self.scale,
            "width": self.bounds.width,
            "height": self.bounds.height,
            "primary": self.primary,
        })
    }
}

/// FNV-1a: una huella corta y estable (cabe en un número de JavaScript)
fn stable_id(key: &str) -> u32 {
    key.to_lowercase().bytes().fold(0x811c_9dc5, |h, b| (h ^ u32::from(b)).wrapping_mul(0x0100_0193))
}

fn wide(buf: &[u16]) -> String {
    let end = buf.iter().position(|&c| c == 0).unwrap_or(buf.len());
    String::from_utf16_lossy(&buf[..end])
}

/// "\\.\DISPLAY1" -> (nombre del monitor, ruta de su dispositivo), según DisplayConfig
fn display_config_names() -> HashMap<String, (String, String)> {
    let mut out = HashMap::new();
    unsafe {
        let (mut paths_len, mut modes_len) = (0u32, 0u32);
        if GetDisplayConfigBufferSizes(QDC_ONLY_ACTIVE_PATHS, &mut paths_len, &mut modes_len) != ERROR_SUCCESS {
            return out;
        }
        let mut paths = vec![DISPLAYCONFIG_PATH_INFO::default(); paths_len as usize];
        let mut modes = vec![DISPLAYCONFIG_MODE_INFO::default(); modes_len as usize];
        let status = QueryDisplayConfig(
            QDC_ONLY_ACTIVE_PATHS,
            &mut paths_len,
            paths.as_mut_ptr(),
            &mut modes_len,
            modes.as_mut_ptr(),
            None,
        );
        if status != ERROR_SUCCESS {
            return out;
        }
        paths.truncate(paths_len as usize);

        for path in &paths {
            let mut source = DISPLAYCONFIG_SOURCE_DEVICE_NAME::default();
            source.header = DISPLAYCONFIG_DEVICE_INFO_HEADER {
                r#type: DISPLAYCONFIG_DEVICE_INFO_GET_SOURCE_NAME,
                size: size_of::<DISPLAYCONFIG_SOURCE_DEVICE_NAME>() as u32,
                adapterId: path.sourceInfo.adapterId,
                id: path.sourceInfo.id,
            };
            if DisplayConfigGetDeviceInfo(&mut source.header) != 0 {
                continue;
            }
            let mut target = DISPLAYCONFIG_TARGET_DEVICE_NAME::default();
            target.header = DISPLAYCONFIG_DEVICE_INFO_HEADER {
                r#type: DISPLAYCONFIG_DEVICE_INFO_GET_TARGET_NAME,
                size: size_of::<DISPLAYCONFIG_TARGET_DEVICE_NAME>() as u32,
                adapterId: path.targetInfo.adapterId,
                id: path.targetInfo.id,
            };
            if DisplayConfigGetDeviceInfo(&mut target.header) != 0 {
                continue;
            }
            // Pantallas duplicadas: una fuente con dos monitores; se queda el primero
            out.entry(wide(&source.viewGdiDeviceName))
                .or_insert((wide(&target.monitorFriendlyDeviceName), wide(&target.monitorDevicePath)));
        }
    }
    out
}

unsafe extern "system" fn collect_monitor(monitor: HMONITOR, _: HDC, _: *mut RECT, data: LPARAM) -> BOOL {
    let list = unsafe { &mut *(data.0 as *mut Vec<HMONITOR>) };
    list.push(monitor);
    true.into()
}

/// Pantallas conectadas, en el orden de Windows
pub fn monitors() -> Vec<Monitor> {
    let mut handles: Vec<HMONITOR> = Vec::new();
    unsafe {
        let _ = EnumDisplayMonitors(None, None, Some(collect_monitor), LPARAM(&mut handles as *mut _ as isize));
    }
    let names = display_config_names();

    handles
        .into_iter()
        .filter_map(|handle| {
            let mut info = MONITORINFOEXW::default();
            info.monitorInfo.cbSize = size_of::<MONITORINFOEXW>() as u32;
            if !unsafe { GetMonitorInfoW(handle, &mut info as *mut _ as *mut MONITORINFO) }.as_bool() {
                return None;
            }
            let gdi = wide(&info.szDevice);
            let (mut dpi, mut dpi_y) = (0u32, 0u32);
            let scale = match unsafe { GetDpiForMonitor(handle, MDT_EFFECTIVE_DPI, &mut dpi, &mut dpi_y) } {
                Ok(()) if dpi > 0 => f64::from(dpi) / 96.0,
                _ => 1.0,
            };
            let (friendly, device_path) = names.get(&gdi).cloned().unwrap_or_default();
            // "\\.\DISPLAY2" -> "Pantalla 2" si el monitor no dice su nombre
            let number = gdi.trim_start_matches(r"\\.\DISPLAY");
            let label = if friendly.trim().is_empty() { format!("Pantalla {number}") } else { friendly };
            Some(Monitor {
                id: stable_id(if device_path.is_empty() { &gdi } else { &device_path }),
                label,
                bounds: info.monitorInfo.rcMonitor.into(),
                work_area: info.monitorInfo.rcWork.into(),
                scale,
                primary: info.monitorInfo.dwFlags & MONITORINFOF_PRIMARY != 0,
            })
        })
        .collect()
}

// --- Ajustes -----------------------------------------------------------------------------------

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Fallback {
    /// Si el monitor elegido no está, el dock pasa a otro
    Move,
    /// Se oculta hasta que vuelva
    Hide,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Settings {
    /// None = automático: el primer monitor secundario, o el principal si no hay
    pub display_id: Option<u32>,
    /// Nombre del monitor elegido, por si cambia su id
    pub display_label: Option<String>,
    pub fallback: Fallback,
    /// Al reconectar el monitor elegido, volver a él
    pub return_on_reconnect: bool,
    /// Área de trabajo (sin barra de tareas) o la pantalla completa
    pub respect_taskbar: bool,
}

impl Default for Settings {
    fn default() -> Self {
        Self { display_id: None, display_label: None, fallback: Fallback::Move, return_on_reconnect: true, respect_taskbar: true }
    }
}

impl Settings {
    /// Aplica los campos válidos de `patch` (lo que no valga se ignora, como sanitize en display.cjs)
    fn merged(&self, patch: &Value) -> Self {
        let mut next = self.clone();
        if let Some(id) = patch.get("displayId") {
            next.display_id = id.as_u64().and_then(|n| u32::try_from(n).ok());
        }
        if let Some(label) = patch.get("displayLabel") {
            next.display_label = label.as_str().map(|s| s.chars().take(120).collect());
        }
        if let Some(fallback) = patch.get("fallback").and_then(|f| Fallback::deserialize(f).ok()) {
            next.fallback = fallback;
        }
        if let Some(value) = patch.get("returnOnReconnect").and_then(Value::as_bool) {
            next.return_on_reconnect = value;
        }
        if let Some(value) = patch.get("respectTaskbar").and_then(Value::as_bool) {
            next.respect_taskbar = value;
        }
        next
    }

    fn area(&self, monitor: &Monitor) -> Rect {
        if self.respect_taskbar { monitor.work_area } else { monitor.bounds }
    }
}

// --- A qué monitor va el dock (sin efectos: se prueba suelto) ------------------------------------

/// El secundario más a la izquierda (resultado estable), o el principal
fn auto_display(monitors: &[Monitor]) -> Option<&Monitor> {
    monitors
        .iter()
        .filter(|m| !m.primary)
        .min_by_key(|m| m.bounds.x)
        .or_else(|| monitors.iter().find(|m| m.primary))
        .or_else(|| monitors.first())
}

/// Monitor que debería usar el dock ahora mismo; None = ocultarlo
fn resolve_target<'a>(monitors: &'a [Monitor], settings: &Settings, current: Option<u32>, reconnect: bool) -> Option<&'a Monitor> {
    let Some(wanted_id) = settings.display_id else { return auto_display(monitors) };

    let wanted = monitors.iter().find(|m| m.id == wanted_id).or_else(|| {
        settings.display_label.as_ref().and_then(|label| monitors.iter().find(|m| &m.label == label))
    });
    if let Some(wanted) = wanted {
        // Volvió el monitor elegido pero el usuario prefiere no moverse: se queda donde está
        let here = monitors.iter().find(|m| Some(m.id) == current);
        if let Some(here) = here.filter(|h| reconnect && !settings.return_on_reconnect && h.id != wanted.id) {
            return Some(here);
        }
        return Some(wanted);
    }

    match settings.fallback {
        Fallback::Hide => None,
        Fallback::Move => auto_display(monitors),
    }
}

/// El monitor elegido ya no tiene ese id (Windows lo cambió, o el ajuste viene de Electron) pero
/// sigue ahí con el mismo nombre: se adopta su id actual. true si cambió algo
fn adopt_by_label(settings: &mut Settings, monitors: &[Monitor]) -> bool {
    let Some(id) = settings.display_id else { return false };
    if monitors.iter().any(|m| m.id == id) {
        return false;
    }
    let found = settings.display_label.as_ref().and_then(|label| monitors.iter().find(|m| &m.label == label));
    match found {
        Some(m) => {
            settings.display_id = Some(m.id);
            true
        }
        None => false,
    }
}

/// Huella de la configuración de pantallas: si cambia, hay que recolocar
fn signature(monitors: &[Monitor]) -> Vec<(u32, Rect, Rect, u64)> {
    monitors.iter().map(|m| (m.id, m.bounds, m.work_area, m.scale.to_bits())).collect()
}

// --- Gestor ------------------------------------------------------------------------------------

struct Inner {
    settings: Settings,
    /// Monitor donde está el dock ahora (None = oculto)
    current: Option<u32>,
    /// El monitor elegido no está
    hidden: bool,
    /// Ocultado a mano desde la bandeja (no se guarda: al reiniciar vuelve a verse)
    user_hidden: bool,
}

impl Inner {
    fn visible(&self) -> bool {
        !self.hidden && !self.user_hidden
    }
}

pub struct Display {
    file: PathBuf,
    inner: Mutex<Inner>,
    window: OnceLock<WebviewWindow>,
    on_change: Box<dyn Fn(Value) + Send + Sync>,
}

fn load(file: &PathBuf) -> Settings {
    let Ok(text) = std::fs::read_to_string(file) else { return Settings::default() };
    serde_json::from_str::<Value>(&text).map(|saved| Settings::default().merged(&saved)).unwrap_or_default()
}

/// Dónde crear la ventana (ver `Display::initial`)
pub struct Initial {
    pub area: Option<Rect>,
    pub hidden: bool,
}

pub fn start(app_data: &std::path::Path, on_change: impl Fn(Value) + Send + Sync + 'static) -> Arc<Display> {
    let file = paths::data_file(app_data, "dock-display.json");
    let settings = load(&file);
    Arc::new(Display {
        file,
        inner: Mutex::new(Inner { settings, current: None, hidden: false, user_hidden: false }),
        window: OnceLock::new(),
        on_change: Box::new(on_change),
    })
}

impl Display {
    /// Posición inicial, antes de crear la ventana. hidden = el monitor elegido no está y el
    /// ajuste pide esperar a que vuelva (la ventana se crea igualmente, oculta, en otro)
    pub fn initial(&self) -> Initial {
        let monitors = monitors();
        let mut inner = self.inner.lock().unwrap();
        if adopt_by_label(&mut inner.settings, &monitors) {
            self.save(&inner.settings);
        }
        let target = resolve_target(&monitors, &inner.settings, None, false).cloned();
        let display = target.clone().or_else(|| auto_display(&monitors).cloned());
        inner.hidden = target.is_none();
        inner.current = target.as_ref().map(|m| m.id);
        Initial { area: display.map(|m| inner.settings.area(&m)), hidden: inner.hidden }
    }

    /// Con la ventana creada: empieza a vigilar los cambios de pantalla
    pub fn attach(self: &Arc<Self>, window: WebviewWindow) {
        if self.window.set(window).is_err() {
            return;
        }
        let display = Arc::clone(self);
        thread::spawn(move || {
            let mut last = signature(&monitors());
            loop {
                thread::sleep(POLL);
                let now = signature(&monitors());
                if now == last {
                    continue;
                }
                // Agrupa la ráfaga: espera a que deje de cambiar
                let mut settled = now;
                loop {
                    thread::sleep(SETTLE);
                    let again = signature(&monitors());
                    if again == settled {
                        break;
                    }
                    settled = again;
                }
                // Hay un monitor que antes no estaba: puede ser el elegido que vuelve
                let reconnect = settled.iter().any(|(id, ..)| !last.iter().any(|(old, ..)| old == id));
                last = settled;
                display.apply(reconnect);
            }
        });
    }

    pub fn state(&self) -> Value {
        let inner = self.inner.lock().unwrap();
        self.state_of(&inner, &monitors())
    }

    /// Si se ocultó a mano desde la bandeja
    pub fn user_hidden(&self) -> bool {
        self.inner.lock().unwrap().user_hidden
    }

    /// Ocultar o mostrar a mano (bandeja). Si el monitor elegido no está, se sigue sin ver hasta
    /// que vuelva
    pub fn set_user_hidden(&self, value: bool) {
        let mut inner = self.inner.lock().unwrap();
        let was = inner.visible();
        inner.user_hidden = value;
        let now = inner.visible();
        if let Some(window) = self.window.get() {
            if was && !now {
                let _ = window.hide();
            } else if !was && now {
                show_inactive(window);
            }
        }
    }

    fn state_of(&self, inner: &Inner, monitors: &[Monitor]) -> Value {
        json!({
            "settings": inner.settings,
            "currentId": inner.current,
            "displays": monitors.iter().map(Monitor::public).collect::<Vec<_>>(),
        })
    }

    /// Cambia los ajustes desde la UI, los guarda y recoloca el dock
    pub fn update(&self, patch: &Value) -> Value {
        let monitors = monitors();
        let mut inner = self.inner.lock().unwrap();
        let mut next = inner.settings.merged(patch);

        // Al elegir un monitor se guarda también su nombre
        if patch.get("displayId").is_some() {
            match next.display_id {
                None => next.display_label = None,
                Some(id) => match monitors.iter().find(|m| m.id == id) {
                    Some(m) => next.display_label = Some(m.label.clone()),
                    // id que ya no existe: se ignora el cambio de monitor
                    None => {
                        next.display_id = inner.settings.display_id;
                        next.display_label = inner.settings.display_label.clone();
                    }
                },
            }
        }

        inner.settings = next;
        self.save(&inner.settings);
        self.place(&mut inner, &monitors, false);
        let state = self.state_of(&inner, &monitors);
        (self.on_change)(state.clone());
        state
    }

    fn apply(&self, reconnect: bool) {
        let monitors = monitors();
        let mut inner = self.inner.lock().unwrap();
        if adopt_by_label(&mut inner.settings, &monitors) {
            self.save(&inner.settings);
        }
        self.place(&mut inner, &monitors, reconnect);
        (self.on_change)(self.state_of(&inner, &monitors));
    }

    fn save(&self, settings: &Settings) {
        let text = serde_json::to_string_pretty(settings).unwrap_or_default();
        if let Err(err) = paths::write_atomic(&self.file, &text) {
            eprintln!("[dock] no se pudo guardar la configuración de pantalla: {err}");
        }
    }

    fn place(&self, inner: &mut Inner, monitors: &[Monitor], reconnect: bool) {
        let Some(window) = self.window.get() else { return };
        let target = resolve_target(monitors, &inner.settings, inner.current, reconnect);

        let Some(monitor) = target else {
            if inner.visible() {
                let _ = window.hide();
            }
            inner.hidden = true;
            inner.current = None;
            return;
        };

        let area = inner.settings.area(monitor);
        set_bounds(window, area);
        let w = window.clone();
        thread::spawn(move || {
            thread::sleep(REAPPLY);
            set_bounds(&w, area);
        });

        inner.current = Some(monitor.id);
        if inner.hidden {
            inner.hidden = false;
            // Vuelve el monitor, pero si se ocultó a mano sigue oculto
            if inner.visible() {
                show_inactive(window);
            }
        }
        println!("[dock] monitor {}: {}x{} en ({}, {})", monitor.label, area.width, area.height, area.x, area.y);
    }
}

fn set_bounds(window: &WebviewWindow, area: Rect) {
    let _ = window.set_position(PhysicalPosition::new(area.x, area.y));
    let _ = window.set_size(PhysicalSize::new(area.width.max(1) as u32, area.height.max(1) as u32));
}

/// Como showInactive: tao muestra con SW_SHOW (que activa la ventana) salvo al crearla, así que
/// si el dock se queda con el foco se le devuelve a la app que lo tenía
fn show_inactive(window: &WebviewWindow) {
    let previous = unsafe { GetForegroundWindow() }.0 as isize;
    let _ = window.show();
    let w = window.clone();
    // Detrás del show en la cola del hilo principal: para entonces ya se ha mostrado
    let _ = window.run_on_main_thread(move || {
        let Ok(dock) = w.hwnd() else { return };
        if unsafe { GetForegroundWindow() } == dock && previous != 0 && previous != dock.0 as isize {
            let _ = unsafe { SetForegroundWindow(HWND(previous as *mut _)) };
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    fn monitor(id: u32, label: &str, x: i32, primary: bool) -> Monitor {
        let bounds = Rect { x, y: 0, width: 1920, height: 1080 };
        Monitor { id, label: label.into(), bounds, work_area: Rect { height: 1040, ..bounds }, scale: 1.0, primary }
    }

    fn with(display_id: Option<u32>, label: Option<&str>, fallback: Fallback, return_on_reconnect: bool) -> Settings {
        Settings { display_id, display_label: label.map(String::from), fallback, return_on_reconnect, respect_taskbar: true }
    }

    #[test]
    fn automatic() {
        let main = monitor(1, "Principal", 0, true);
        let right = monitor(2, "Derecha", 1920, false);
        let left = monitor(3, "Izquierda", -1920, false);
        let auto = Settings::default();
        assert_eq!(resolve_target(&[main.clone()], &auto, None, false).unwrap().id, 1);
        // El secundario más a la izquierda
        assert_eq!(resolve_target(&[main.clone(), right.clone(), left], &auto, None, false).unwrap().id, 3);
        assert_eq!(resolve_target(&[right, main], &auto, None, false).unwrap().id, 2);
        assert!(resolve_target(&[], &auto, None, false).is_none());
    }

    #[test]
    fn chosen_missing_and_back() {
        let main = monitor(1, "Principal", 0, true);
        let tv = monitor(2, "TV", 1920, false);
        let all = [main.clone(), tv.clone()];
        let only_main = [main.clone()];

        let move_ = with(Some(2), Some("TV"), Fallback::Move, true);
        assert_eq!(resolve_target(&all, &move_, None, false).unwrap().id, 2);
        assert_eq!(resolve_target(&only_main, &move_, Some(2), false).unwrap().id, 1); // se mueve
        let hide = with(Some(2), Some("TV"), Fallback::Hide, true);
        assert!(resolve_target(&only_main, &hide, Some(2), false).is_none()); // se oculta

        // Vuelve: con returnOnReconnect se va a él; sin él, se queda donde estaba
        assert_eq!(resolve_target(&all, &move_, Some(1), true).unwrap().id, 2);
        let stay = with(Some(2), Some("TV"), Fallback::Move, false);
        assert_eq!(resolve_target(&all, &stay, Some(1), true).unwrap().id, 1);
        // Sin reconexión (p. ej. al elegirlo a mano) sí va al elegido
        assert_eq!(resolve_target(&all, &stay, Some(1), false).unwrap().id, 2);

        // Si cambió el id, se reconoce por el nombre
        let renamed = [main, monitor(99, "TV", 1920, false)];
        assert_eq!(resolve_target(&renamed, &move_, None, false).unwrap().id, 99);
    }

    #[test]
    fn settings_patch() {
        let base = Settings::default();
        let next = base.merged(&json!({
            "displayId": 1234,
            "fallback": "hide",
            "returnOnReconnect": false,
            "respectTaskbar": "sí", // no es booleano: se ignora
            "otra": 1,
        }));
        assert_eq!(next.display_id, Some(1234));
        assert_eq!(next.fallback, Fallback::Hide);
        assert!(!next.return_on_reconnect);
        assert!(next.respect_taskbar);
        assert_eq!(next.merged(&json!({ "fallback": "explotar" })).fallback, Fallback::Hide);
        assert_eq!(next.merged(&json!({ "displayId": null })).display_id, None);
        assert_eq!(next.merged(&json!({ "displayId": -5 })).display_id, None);

        // Lo que ve la UI, con los nombres de display.cjs
        let value = serde_json::to_value(&next).unwrap();
        assert_eq!(value, json!({
            "displayId": 1234, "displayLabel": null, "fallback": "hide", "returnOnReconnect": false, "respectTaskbar": true,
        }));
        let m = monitor(1, "A", 0, true);
        assert_eq!(next.area(&m).height, 1040);
        assert_eq!(Settings { respect_taskbar: false, ..next }.area(&m).height, 1080);
    }

    #[test]
    fn adopts_id_by_label() {
        let monitors = [monitor(1, "Principal", 0, true), monitor(7, "24G2W1G3-", -1080, false)];
        // Como llega de Electron: otro id, mismo nombre
        let mut s = with(Some(2311542369), Some("24G2W1G3-"), Fallback::Hide, true);
        assert!(adopt_by_label(&mut s, &monitors));
        assert_eq!(s.display_id, Some(7));
        assert!(!adopt_by_label(&mut s, &monitors)); // ya está al día
        // Sin ese monitor no se toca (el respaldo de "hide"/"move" decide)
        let mut gone = with(Some(5), Some("TV"), Fallback::Hide, true);
        assert!(!adopt_by_label(&mut gone, &monitors));
        assert_eq!(gone.display_id, Some(5));
    }

    #[test]
    fn ids_are_stable() {
        assert_eq!(stable_id(r"\\?\DISPLAY#DEL40F4#5&1"), stable_id(r"\\?\display#del40f4#5&1"));
        assert_ne!(stable_id(r"\\.\DISPLAY1"), stable_id(r"\\.\DISPLAY2"));
    }

    /// Lee las pantallas reales:  cargo test --lib display -- --ignored --nocapture
    #[test]
    #[ignore = "lee las pantallas del sistema"]
    fn system_monitors() {
        let list = monitors();
        assert!(!list.is_empty());
        for m in &list {
            println!("{m:?}");
        }
        assert!(list.iter().any(|m| m.primary));
    }
}
