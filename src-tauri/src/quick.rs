//! Lo del sistema que enseña y cambia la barra superior (topbar.rs) y que no da el helper: el
//! idioma del teclado, los escritorios virtuales, la red, el Wi-Fi y el Bluetooth, el sonido (las
//! salidas, el micrófono y cuál es el predeterminado) y el modo oscuro de Windows.
//!
//! - Teclado: cada ventana tiene su idioma; el que se enseña es el de la activa y cambiarlo es
//!   pedírselo a ella (WM_INPUTLANGCHANGEREQUEST). La barra no se activa al hacerle clic, así que
//!   la activa sigue siendo la tuya.
//! - Escritorios virtuales: Windows no tiene una API pública para listarlos ni para cambiar de uno
//!   a otro. Cuántos hay y cuál se ve se leen del registro (lo que guarda el Explorador), y se cambia
//!   con sus atajos: Ctrl+Win+←/→, Win+Tab y Ctrl+Win+D.
//! - Red: el perfil con el que se sale a internet (Windows.Networking.Connectivity).
//! - Wi-Fi y Bluetooth: Windows.Devices.Radios, lo mismo que los botones del centro de actividades.
//! - Sonido: Core Audio. Para cambiar la salida o el micrófono predeterminados se usa IPolicyConfig,
//!   la interfaz sin documentar del propio panel de sonido (la usan EarTrumpet, SoundSwitch...).
//! - Modo oscuro: AppsUseLightTheme y SystemUsesLightTheme, y el aviso a las ventanas
//!   (WM_SETTINGCHANGE con "ImmersiveColorSet"), como hace Configuración › Colores.
//!
//! COM y WinRT: cada función que los usa los inicia en su hilo (multihilo) y los cierra al acabar.
//! Se llaman desde hilos aparte, nunca desde el principal.

use serde_json::{Value, json};
use std::collections::HashMap;
use std::ffi::c_void;
use std::sync::{LazyLock, Mutex};
use std::thread;
use std::time::Duration;
use windows::Devices::Radios::{Radio, RadioAccessStatus, RadioKind, RadioState};
use windows::Networking::Connectivity::{NetworkConnectivityLevel, NetworkInformation};
use windows::Win32::Devices::FunctionDiscovery::PKEY_Device_FriendlyName;
use windows::Win32::Foundation::{LPARAM, WPARAM};
use windows::Win32::Globalization::{GetLocaleInfoEx, LCIDToLocaleName, LOCALE_SISO639LANGNAME, LOCALE_SLOCALIZEDDISPLAYNAME};
use windows::Win32::Media::Audio::Endpoints::IAudioEndpointVolume;
use windows::Win32::Media::Audio::{
    DEVICE_STATE_ACTIVE, EDataFlow, ERole, IMMDevice, IMMDeviceEnumerator, MMDeviceEnumerator, eCapture, eCommunications, eConsole, eMultimedia,
    eRender,
};
use windows::Win32::System::Com::StructuredStorage::PropVariantToStringAlloc;
use windows::Win32::System::Com::{CLSCTX_ALL, COINIT_MULTITHREADED, CoCreateInstance, CoInitializeEx, CoTaskMemFree, CoUninitialize, STGM_READ};
use windows::Win32::System::RemoteDesktop::ProcessIdToSessionId;
use windows::Win32::UI::Input::KeyboardAndMouse::{GetKeyboardLayout, GetKeyboardLayoutList, HKL, VIRTUAL_KEY, VK_CONTROL, VK_LEFT, VK_LWIN, VK_RIGHT, VK_TAB};
use windows::Win32::UI::Shell::SHLoadIndirectString;
use windows::Win32::UI::WindowsAndMessaging::{
    GetForegroundWindow, GetWindowThreadProcessId, HWND_BROADCAST, PostMessageW, SMTO_ABORTIFHUNG, SendMessageTimeoutW, WM_INPUTLANGCHANGEREQUEST,
    WM_SETTINGCHANGE,
};
use windows::core::{GUID, HRESULT, HSTRING, IUnknown, Interface, PCWSTR, PWSTR, w};
use winreg::RegKey;
use winreg::enums::{HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE, KEY_READ};

/// COM multihilo en este hilo mientras vive
struct Com(bool);

impl Com {
    fn init() -> Self {
        // S_OK o S_FALSE (ya estaba): los dos piden su CoUninitialize. Si el hilo ya era de otro
        // modelo, no se toca
        Com(unsafe { CoInitializeEx(None, COINIT_MULTITHREADED) }.is_ok())
    }
}

impl Drop for Com {
    fn drop(&mut self) {
        if self.0 {
            unsafe { CoUninitialize() };
        }
    }
}

/// Texto de una cadena que reservó COM, y la libera
fn take_text(text: PWSTR) -> Option<String> {
    if text.is_null() {
        return None;
    }
    let value = unsafe { text.to_string() }.ok();
    unsafe { CoTaskMemFree(Some(text.0 as *const c_void)) };
    value
}

// --- Teclado -------------------------------------------------------------------------------------

const MAX_LAYOUTS: usize = 32;
const KEYBOARD_LAYOUTS: &str = r"SYSTEM\CurrentControlSet\Control\Keyboard Layouts";

/// Los 32 bits de abajo del HKL, en hexadecimal: con eso basta para reconocerlo en la lista
fn hkl_id(hkl: HKL) -> String {
    format!("{:08x}", hkl.0 as usize as u32)
}

/// Idioma (LANGID): la palabra de abajo
fn lang_of(hkl: usize) -> u16 {
    (hkl & 0xffff) as u16
}

/// Distribución del teclado: la palabra de arriba (con 0xF___, una con «Layout Id»)
fn device_of(hkl: usize) -> u16 {
    ((hkl >> 16) & 0xffff) as u16
}

/// La clave del registro de la distribución (KLID, "0000080A"), o el «Layout Id» que hay que buscar
fn klid_of(device: u16, lang: u16) -> Result<String, String> {
    if device & 0xf000 == 0xf000 {
        Err(format!("{:04x}", device & 0x0fff))
    } else {
        Ok(format!("{:08X}", if device == 0 { lang } else { device } as u32))
    }
}

fn locale_name(lang: u16) -> Option<String> {
    let mut buf = [0u16; 85];
    let len = unsafe { LCIDToLocaleName(lang as u32, Some(&mut buf), 0) };
    (len > 1).then(|| String::from_utf16_lossy(&buf[..len as usize - 1]))
}

fn locale_info(locale: &str, kind: u32) -> Option<String> {
    let name = HSTRING::from(locale);
    let mut buf = [0u16; 128];
    let len = unsafe { GetLocaleInfoEx(&name, kind, Some(&mut buf)) };
    (len > 1).then(|| String::from_utf16_lossy(&buf[..len as usize - 1]))
}

/// Nombre de la distribución en el idioma de Windows («Latinoamericano», «Estados Unidos»...)
fn layout_name(device: u16, lang: u16) -> Option<String> {
    let layouts = RegKey::predef(HKEY_LOCAL_MACHINE).open_subkey_with_flags(KEYBOARD_LAYOUTS, KEY_READ).ok()?;
    let klid = match klid_of(device, lang) {
        Ok(klid) => klid,
        Err(layout_id) => layouts.enum_keys().flatten().find(|name| {
            layouts
                .open_subkey(name)
                .ok()
                .and_then(|key| key.get_value::<String, _>("Layout Id").ok())
                .is_some_and(|id| id.eq_ignore_ascii_case(&layout_id))
        })?,
    };
    let key = layouts.open_subkey(&klid).ok()?;
    if let Ok(display) = key.get_value::<String, _>("Layout Display Name") {
        let mut buf = [0u16; 256];
        if unsafe { SHLoadIndirectString(&HSTRING::from(display.as_str()), &mut buf, None) }.is_ok() {
            let end = buf.iter().position(|&c| c == 0).unwrap_or(buf.len());
            let text = String::from_utf16_lossy(&buf[..end]);
            if !text.trim().is_empty() {
                return Some(text);
            }
        }
    }
    key.get_value::<String, _>("Layout Text").ok()
}

/// Idiomas que se describieron ya (no cambian): por su id
static DESCRIBED: LazyLock<Mutex<HashMap<String, Value>>> = LazyLock::new(Mutex::default);

fn describe(hkl: HKL) -> Value {
    let id = hkl_id(hkl);
    if let Some(known) = DESCRIBED.lock().unwrap().get(&id) {
        return known.clone();
    }
    let raw = hkl.0 as usize;
    let lang = lang_of(raw);
    let locale = locale_name(lang);
    let short = locale.as_deref().and_then(|l| locale_info(l, LOCALE_SISO639LANGNAME)).unwrap_or_else(|| "??".into()).to_uppercase();
    let language = locale.as_deref().and_then(|l| locale_info(l, LOCALE_SLOCALIZEDDISPLAYNAME));
    let value = json!({ "id": id, "short": short, "language": language, "layout": layout_name(device_of(raw), lang) });
    DESCRIBED.lock().unwrap().insert(id, value.clone());
    value
}

fn layouts() -> Vec<HKL> {
    let mut buf = [HKL::default(); MAX_LAYOUTS];
    let count = unsafe { GetKeyboardLayoutList(Some(&mut buf)) }.max(0) as usize;
    buf[..count.min(MAX_LAYOUTS)].to_vec()
}

/// El idioma del teclado de la ventana activa (su id); barato, se mira a menudo
pub fn keyboard_current() -> String {
    let hkl = unsafe {
        let foreground = GetForegroundWindow();
        let thread = if foreground.0.is_null() { 0 } else { GetWindowThreadProcessId(foreground, None) };
        GetKeyboardLayout(thread)
    };
    hkl_id(hkl)
}

/// { current, layouts: [{ id, short ("ES"), language ("Español (México)"), layout ("Latinoamericano") }] }
pub fn keyboard() -> Value {
    json!({ "current": keyboard_current(), "layouts": layouts().into_iter().map(describe).collect::<Vec<_>>() })
}

/// Cambia el idioma de la ventana activa a uno de los instalados
pub fn set_keyboard(id: &str) -> bool {
    let Some(hkl) = layouts().into_iter().find(|h| hkl_id(*h) == id) else { return false };
    let foreground = unsafe { GetForegroundWindow() };
    if foreground.0.is_null() {
        return false;
    }
    unsafe { PostMessageW(Some(foreground), WM_INPUTLANGCHANGEREQUEST, WPARAM(0), LPARAM(hkl.0 as isize)) }.is_ok()
}

// --- Escritorios virtuales -----------------------------------------------------------------------

const EXPLORER: &str = r"Software\Microsoft\Windows\CurrentVersion\Explorer";
/// Ctrl+Win+D: un escritorio nuevo
const VK_D: VIRTUAL_KEY = VIRTUAL_KEY(0x44);
/// Entre dos saltos de escritorio: Windows anima cada uno
const DESKTOP_STEP: Duration = Duration::from_millis(90);
/// Lo más que se enseña (Windows deja tener muchos más, pero no caben)
const MAX_DESKTOPS: usize = 12;

/// (cuántos hay, cuál se ve) a partir de los GUID del registro. Sin lista (nunca se creó otro), uno
fn desktops_from(ids: Option<&[u8]>, current: Option<&[u8]>) -> (usize, usize) {
    let Some(ids) = ids.filter(|b| b.len() >= 16 && b.len() % 16 == 0) else { return (1, 0) };
    let count = ids.len() / 16;
    let index = current.filter(|c| c.len() == 16).and_then(|c| ids.chunks(16).position(|id| id == c)).unwrap_or(0);
    (count, index)
}

/// Un GUID guardado en binario, como lo escribe el registro ("{XXXXXXXX-XXXX-...}")
fn guid_text(b: &[u8]) -> String {
    let d1 = u32::from_le_bytes([b[0], b[1], b[2], b[3]]);
    let d2 = u16::from_le_bytes([b[4], b[5]]);
    let d3 = u16::from_le_bytes([b[6], b[7]]);
    format!(
        "{{{d1:08X}-{d2:04X}-{d3:04X}-{:02X}{:02X}-{:02X}{:02X}{:02X}{:02X}{:02X}{:02X}}}",
        b[8], b[9], b[10], b[11], b[12], b[13], b[14], b[15]
    )
}

struct Desktops {
    ids: Option<Vec<u8>>,
    current: Option<Vec<u8>>,
}

fn read_desktops() -> Desktops {
    let user = RegKey::predef(HKEY_CURRENT_USER);
    let ids = user
        .open_subkey(format!(r"{EXPLORER}\VirtualDesktops"))
        .ok()
        .and_then(|k| k.get_raw_value("VirtualDesktopIDs").ok())
        .map(|v| v.bytes.into_owned());
    let mut session = 0u32;
    let _ = unsafe { ProcessIdToSessionId(std::process::id(), &mut session) };
    // Windows 10 lo guarda por sesión; Windows 11, junto a la lista
    let current = [format!(r"{EXPLORER}\SessionInfo\{session}\VirtualDesktops"), format!(r"{EXPLORER}\VirtualDesktops")]
        .iter()
        .find_map(|path| user.open_subkey(path).ok()?.get_raw_value("CurrentVirtualDesktop").ok())
        .map(|v| v.bytes.into_owned());
    Desktops { ids, current }
}

/// { count, current, names }: los escritorios (como mucho MAX_DESKTOPS) y el que se ve (desde 0).
/// `names`: el nombre que le pusiste a cada uno (null si no tiene)
pub fn desktops() -> Value {
    let read = read_desktops();
    let (count, current) = desktops_from(read.ids.as_deref(), read.current.as_deref());
    let user = RegKey::predef(HKEY_CURRENT_USER);
    let names: Vec<Value> = match read.ids.as_deref().filter(|_| count > 1) {
        Some(ids) => ids
            .chunks(16)
            .take(MAX_DESKTOPS)
            .map(|id| {
                user.open_subkey(format!(r"{EXPLORER}\VirtualDesktops\Desktops\{}", guid_text(id)))
                    .ok()
                    .and_then(|k| k.get_value::<String, _>("Name").ok())
                    .filter(|n| !n.trim().is_empty())
                    .map(|n| Value::String(n.chars().take(40).collect()))
                    .unwrap_or(Value::Null)
            })
            .collect(),
        None => vec![Value::Null],
    };
    json!({ "count": count.min(MAX_DESKTOPS), "current": current.min(MAX_DESKTOPS - 1), "names": names })
}

/// Ir al escritorio `target` (desde 0): tantos Ctrl+Win+←/→ como haga falta
pub fn switch_desktop(target: usize) -> bool {
    let read = read_desktops();
    let (count, current) = desktops_from(read.ids.as_deref(), read.current.as_deref());
    if target >= count {
        return false;
    }
    if target == current {
        return true;
    }
    let (key, steps) = if target > current { (VK_RIGHT, target - current) } else { (VK_LEFT, current - target) };
    thread::spawn(move || {
        for step in 0..steps {
            if step > 0 {
                thread::sleep(DESKTOP_STEP);
            }
            crate::taskbar::press_keys(&[VK_CONTROL, VK_LWIN, key]);
        }
    });
    true
}

/// La vista de tareas (Win+Tab): las ventanas y los escritorios, como Actividades en GNOME
pub fn overview() {
    crate::taskbar::press_keys(&[VK_LWIN, VK_TAB]);
}

/// Un escritorio nuevo (Ctrl+Win+D): Windows pasa a él
pub fn new_desktop() {
    crate::taskbar::press_keys(&[VK_CONTROL, VK_LWIN, VK_D]);
}

// --- Red -----------------------------------------------------------------------------------------

/// { kind: "wifi" | "ethernet" | "cellular" | "none", name, signal (0-5 rayas, solo Wi-Fi), internet }
pub fn network() -> Value {
    let _com = Com::init();
    let Ok(profile) = NetworkInformation::GetInternetConnectionProfile() else { return json!({ "kind": "none", "internet": false }) };
    let level = profile.GetNetworkConnectivityLevel().unwrap_or(NetworkConnectivityLevel::None);
    if level == NetworkConnectivityLevel::None {
        return json!({ "kind": "none", "internet": false });
    }
    let wifi = profile.IsWlanConnectionProfile().unwrap_or(false);
    let cellular = profile.IsWwanConnectionProfile().unwrap_or(false);
    let ssid = wifi
        .then(|| profile.WlanConnectionProfileDetails().and_then(|d| d.GetConnectedSsid()).ok())
        .flatten()
        .map(|s| s.to_string())
        .filter(|s| !s.is_empty());
    let name = ssid.or_else(|| profile.ProfileName().ok().map(|s| s.to_string())).map(|s| s.chars().take(64).collect::<String>());
    let signal = if wifi || cellular { profile.GetSignalBars().and_then(|r| r.Value()).ok() } else { None };
    json!({
        "kind": if wifi { "wifi" } else if cellular { "cellular" } else { "ethernet" },
        "name": name,
        "signal": signal,
        "internet": level == NetworkConnectivityLevel::InternetAccess,
    })
}

// --- Wi-Fi y Bluetooth ---------------------------------------------------------------------------

fn radio_list() -> Option<Vec<Radio>> {
    let list = Radio::GetRadiosAsync().ok()?.join().ok()?;
    Some(list.into_iter().collect())
}

/// { wifi, bluetooth }: true encendido, false apagado, null si el equipo no lo tiene (o está
/// desactivado en el Administrador de dispositivos)
pub fn radios() -> Value {
    let _com = Com::init();
    let (mut wifi, mut bluetooth) = (Value::Null, Value::Null);
    for radio in radio_list().unwrap_or_default() {
        let on = match radio.State() {
            Ok(RadioState::On) => true,
            Ok(RadioState::Off) => false,
            _ => continue,
        };
        match radio.Kind() {
            Ok(RadioKind::WiFi) if !wifi.as_bool().unwrap_or(false) => wifi = json!(on),
            Ok(RadioKind::Bluetooth) if !bluetooth.as_bool().unwrap_or(false) => bluetooth = json!(on),
            _ => {}
        }
    }
    json!({ "wifi": wifi, "bluetooth": bluetooth })
}

/// Enciende o apaga el Wi-Fi o el Bluetooth (kind: "wifi" | "bluetooth")
pub fn set_radio(kind: &str, on: bool) -> bool {
    let wanted = match kind {
        "wifi" => RadioKind::WiFi,
        "bluetooth" => RadioKind::Bluetooth,
        _ => return false,
    };
    let _com = Com::init();
    let allowed = Radio::RequestAccessAsync().and_then(|op| op.join()).is_ok_and(|status| status == RadioAccessStatus::Allowed);
    if !allowed {
        eprintln!("[quick] Windows no deja cambiar las radios");
        return false;
    }
    let state = if on { RadioState::On } else { RadioState::Off };
    let mut done = false;
    for radio in radio_list().unwrap_or_default() {
        if radio.Kind().ok() == Some(wanted) {
            done |= radio.SetStateAsync(state).and_then(|op| op.join()).is_ok_and(|status| status == RadioAccessStatus::Allowed);
        }
    }
    done
}

// --- Sonido --------------------------------------------------------------------------------------

/// IPolicyConfig (sin documentar, de Windows 7 en adelante). Solo hace falta SetDefaultEndpoint, la
/// 11.ª función tras las 3 de IUnknown: GetMixFormat, GetDeviceFormat, ResetDeviceFormat,
/// SetDeviceFormat, Get/SetProcessingPeriod, Get/SetShareMode y Get/SetPropertyValue
const POLICY_CONFIG_CLSID: GUID = GUID::from_u128(0x870af99c_171d_4f9e_af0d_e63df40c2bc9);
const POLICY_CONFIG_IID: GUID = GUID::from_u128(0xf8679f50_850a_41cf_9c72_430f290290c8);

#[repr(C)]
struct PolicyConfigVtbl {
    _unknown: [usize; 3],
    _before: [usize; 10],
    set_default_endpoint: unsafe extern "system" fn(this: *mut c_void, device: PCWSTR, role: ERole) -> HRESULT,
}

/// Una salida o una entrada de audio: (id de Core Audio, nombre)
struct Device {
    id: String,
    name: String,
}

fn enumerator() -> Option<IMMDeviceEnumerator> {
    unsafe { CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL) }.ok()
}

fn device_id(device: &IMMDevice) -> Option<String> {
    take_text(unsafe { device.GetId() }.ok()?)
}

fn device_name(device: &IMMDevice) -> Option<String> {
    let store = unsafe { device.OpenPropertyStore(STGM_READ) }.ok()?;
    let value = unsafe { store.GetValue(&PKEY_Device_FriendlyName) }.ok()?;
    take_text(unsafe { PropVariantToStringAlloc(&value) }.ok()?)
}

fn devices(enumerator: &IMMDeviceEnumerator, flow: EDataFlow) -> Vec<Device> {
    let Ok(collection) = (unsafe { enumerator.EnumAudioEndpoints(flow, DEVICE_STATE_ACTIVE) }) else { return Vec::new() };
    let count = unsafe { collection.GetCount() }.unwrap_or(0);
    (0..count.min(32))
        .filter_map(|i| {
            let device = unsafe { collection.Item(i) }.ok()?;
            let id = device_id(&device)?;
            let name = device_name(&device).unwrap_or_else(|| "Dispositivo de audio".into());
            Some(Device { id, name: name.chars().take(120).collect() })
        })
        .collect()
}

fn default_id(enumerator: &IMMDeviceEnumerator, flow: EDataFlow) -> Option<String> {
    let device = unsafe { enumerator.GetDefaultAudioEndpoint(flow, eConsole) }.ok()?;
    device_id(&device)
}

fn microphone(enumerator: &IMMDeviceEnumerator) -> Option<IAudioEndpointVolume> {
    let device = unsafe { enumerator.GetDefaultAudioEndpoint(eCapture, eConsole) }.ok()?;
    unsafe { device.Activate::<IAudioEndpointVolume>(CLSCTX_ALL, None) }.ok()
}

/// { output: [{ id, name, default }], input: [...], mic: { level (0-100), muted } | null }
pub fn audio() -> Value {
    let _com = Com::init();
    let Some(enumerator) = enumerator() else { return json!({ "output": [], "input": [], "mic": null }) };
    let list = |flow: EDataFlow| {
        let current = default_id(&enumerator, flow);
        devices(&enumerator, flow)
            .into_iter()
            .map(|d| json!({ "default": current.as_deref() == Some(d.id.as_str()), "id": d.id, "name": d.name }))
            .collect::<Vec<_>>()
    };
    let mic = microphone(&enumerator).and_then(|volume| {
        let level = unsafe { volume.GetMasterVolumeLevelScalar() }.ok()?;
        let muted = unsafe { volume.GetMute() }.ok()?.as_bool();
        Some(json!({ "level": (level.clamp(0.0, 1.0) * 100.0).round() as i64, "muted": muted }))
    });
    json!({ "output": list(eRender), "input": list(eCapture), "mic": mic })
}

/// Volumen (0-100) y silencio del micrófono predeterminado
pub fn set_microphone(level: Option<f64>, muted: Option<bool>) -> bool {
    let _com = Com::init();
    let Some(volume) = enumerator().as_ref().and_then(microphone) else { return false };
    let mut ok = true;
    if let Some(level) = level.filter(|l| l.is_finite()) {
        ok &= unsafe { volume.SetMasterVolumeLevelScalar((level.clamp(0.0, 100.0) / 100.0) as f32, std::ptr::null()) }.is_ok();
    }
    if let Some(muted) = muted {
        ok &= unsafe { volume.SetMute(muted, std::ptr::null()) }.is_ok();
    }
    ok
}

/// Hace predeterminada una salida o una entrada (para todo: multimedia, juegos y llamadas). Solo
/// una que esté conectada ahora: el id viene de la UI
pub fn set_default_device(id: &str) -> bool {
    let _com = Com::init();
    let Some(enumerator) = enumerator() else { return false };
    let known = [eRender, eCapture].into_iter().any(|flow| devices(&enumerator, flow).iter().any(|d| d.id == id));
    if !known {
        return false;
    }
    let Ok(policy) = (unsafe { CoCreateInstance::<_, IUnknown>(&POLICY_CONFIG_CLSID, None, CLSCTX_ALL) }) else { return false };
    let mut raw: *mut c_void = std::ptr::null_mut();
    if unsafe { policy.query(&POLICY_CONFIG_IID, &mut raw) }.is_err() || raw.is_null() {
        return false;
    }
    // `raw` lleva su propia referencia: se suelta al final
    let config = unsafe { IUnknown::from_raw(raw) };
    let vtbl = unsafe { &**(raw as *const *const PolicyConfigVtbl) };
    let device = HSTRING::from(id);
    let ok = [eConsole, eMultimedia, eCommunications]
        .into_iter()
        .all(|role| unsafe { (vtbl.set_default_endpoint)(raw, PCWSTR(device.as_ptr()), role) }.is_ok());
    drop(config);
    ok
}

// --- Modo oscuro ---------------------------------------------------------------------------------

const PERSONALIZE: &str = r"Software\Microsoft\Windows\CurrentVersion\Themes\Personalize";

/// Las apps de Windows en modo oscuro
pub fn dark_mode() -> bool {
    RegKey::predef(HKEY_CURRENT_USER)
        .open_subkey(PERSONALIZE)
        .ok()
        .and_then(|key| key.get_value::<u32, _>("AppsUseLightTheme").ok())
        .is_some_and(|light| light == 0)
}

/// Modo oscuro (o claro) para las apps y para Windows, y el aviso a las ventanas abiertas
pub fn set_dark_mode(dark: bool) -> bool {
    let Ok((key, _)) = RegKey::predef(HKEY_CURRENT_USER).create_subkey(PERSONALIZE) else { return false };
    let light = u32::from(!dark);
    let apps = key.set_value("AppsUseLightTheme", &light).is_ok();
    let system = key.set_value("SystemUsesLightTheme", &light).is_ok();
    // En otro hilo: se espera a cada ventana (con tope si alguna no responde)
    thread::spawn(|| unsafe {
        let _ = SendMessageTimeoutW(
            HWND_BROADCAST,
            WM_SETTINGCHANGE,
            WPARAM(0),
            LPARAM(w!("ImmersiveColorSet").as_ptr() as isize),
            SMTO_ABORTIFHUNG,
            500,
            None,
        );
    });
    apps && system
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_virtual_desktops() {
        let a = [1u8; 16];
        let b = [2u8; 16];
        let c = [3u8; 16];
        let ids: Vec<u8> = [a, b, c].concat();
        assert_eq!(desktops_from(Some(&ids), Some(&b)), (3, 1));
        assert_eq!(desktops_from(Some(&ids), Some(&c)), (3, 2));
        // El actual no está en la lista (recién borrado): el primero
        assert_eq!(desktops_from(Some(&ids), Some(&[9u8; 16])), (3, 0));
        assert_eq!(desktops_from(Some(&ids), None), (3, 0));
        // Sin lista (nunca se creó otro) o con basura: uno solo
        assert_eq!(desktops_from(None, Some(&a)), (1, 0));
        assert_eq!(desktops_from(Some(&[1, 2, 3]), None), (1, 0));
        assert_eq!(desktops_from(Some(&ids[..20]), None), (1, 0));
    }

    #[test]
    fn writes_guids_like_the_registry() {
        let bytes = [0x78, 0x56, 0x34, 0x12, 0xbc, 0x9a, 0xf0, 0xde, 0x01, 0x23, 0x45, 0x67, 0x89, 0xab, 0xcd, 0xef];
        assert_eq!(guid_text(&bytes), "{12345678-9ABC-DEF0-0123-456789ABCDEF}");
    }

    #[test]
    fn splits_keyboard_layouts() {
        // Español (México) con el teclado latinoamericano
        let hkl = 0x080a_080a_usize;
        assert_eq!((lang_of(hkl), device_of(hkl)), (0x080a, 0x080a));
        assert_eq!(klid_of(device_of(hkl), lang_of(hkl)), Ok("0000080A".to_string()));
        // Inglés (EE. UU.) con el teclado internacional: una distribución con «Layout Id»
        let international = 0xf001_0409_usize;
        assert_eq!(klid_of(device_of(international), lang_of(international)), Err("0001".to_string()));
        // En 64 bits el HKL va con signo: el id son los 32 bits de abajo
        assert_eq!(hkl_id(HKL(0xffff_ffff_f001_0409_u64 as usize as *mut c_void)), "f0010409");
    }

    /// Lee lo de verdad sin cambiar nada:  cargo test --lib quick -- --ignored --nocapture
    /// (solo cuenta cosas: no enseña nombres de redes ni de dispositivos)
    #[test]
    #[ignore = "lee el teclado, los escritorios, la red, las radios y el audio de Windows"]
    fn reads_the_system() {
        let keyboard = keyboard();
        let layouts = keyboard["layouts"].as_array().unwrap();
        assert!(!layouts.is_empty());
        assert!(layouts.iter().all(|l| l["short"].as_str().is_some_and(|s| s.len() >= 2)));
        println!("teclado: {} idiomas, el actual en la lista: {}", layouts.len(), layouts.iter().any(|l| l["id"] == keyboard["current"]));
        let desktops = desktops();
        println!("escritorios: {} (se ve el {})", desktops["count"], desktops["current"]);
        let network = network();
        println!("red: {} · internet {} · con nombre {}", network["kind"], network["internet"], network["name"].is_string());
        println!("radios: {}", radios());
        let audio = audio();
        let count = |key: &str| audio[key].as_array().map_or(0, Vec::len);
        let defaults = |key: &str| audio[key].as_array().map_or(0, |l| l.iter().filter(|d| d["default"] == true).count());
        println!(
            "audio: {} salidas ({} predeterminada), {} entradas ({} predeterminada), micrófono {}",
            count("output"),
            defaults("output"),
            count("input"),
            defaults("input"),
            if audio["mic"].is_null() { "no" } else { "sí" }
        );
        println!("modo oscuro: {}", dark_mode());
    }
}
