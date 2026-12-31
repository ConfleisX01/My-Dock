//! La papelera de la barra de tareas (al final, junto a Inicio, como en el dock de Ubuntu): si
//! tiene algo y los dos iconos de Windows, el de vacía y el de llena. Abrirla y vaciarla son
//! comandos de sistema (search.rs: "recycle-bin" y "empty-bin", que lo confirma Windows).
//!
//! Si tiene algo lo dice el icono de la papelera del escritorio, que Explorer cambia en el registro
//! al tirar algo o vaciarla: leerlo no cuesta nada. Preguntárselo al Shell (SHQueryRecycleBinW)
//! recorre la papelera de cada unidad (unos 100 ms con unos cuantos archivos): solo si el registro
//! no lo dice, y como mucho una vez por minuto.

use crate::tray_icons;
use serde_json::{Value, json};
use std::sync::{Mutex, OnceLock, PoisonError};
use std::thread;
use std::time::{Duration, Instant};
use winreg::RegKey;
use winreg::enums::HKEY_CURRENT_USER;
use windows::Win32::System::Com::{COINIT_APARTMENTTHREADED, COINIT_DISABLE_OLE1DDE, CoInitializeEx, CoUninitialize};
use windows::Win32::UI::Shell::{
    SHDefExtractIconW, SHGSI_ICONLOCATION, SHGetStockIconInfo, SHQUERYRBINFO, SHQueryRecycleBinW, SHSTOCKICONID, SHSTOCKICONINFO, SIID_RECYCLER,
    SIID_RECYCLERFULL,
};
use windows::Win32::UI::WindowsAndMessaging::{DestroyIcon, HICON};
use windows::core::PCWSTR;

/// Lado de los iconos en píxeles: de sobra para el hueco más grande de la barra con la lupa
const ICON_SIZE: u32 = 128;

/// Los dos iconos (vacía, llena), la primera vez que se piden: no cambian
static ICONS: OnceLock<(Option<String>, Option<String>)> = OnceLock::new();

/// El icono de la papelera del escritorio de este usuario: su valor por defecto es el de "full" o
/// el de "empty"
const DESKTOP_ICON_KEY: &str = r"Software\Microsoft\Windows\CurrentVersion\Explorer\CLSID\{645FF040-5081-101B-9F08-00AA002F954E}\DefaultIcon";

/// Sin el registro, cada cuánto se le vuelve a preguntar al Shell
const QUERY_EVERY: Duration = Duration::from_secs(60);
static LAST_QUERY: Mutex<Option<(Instant, bool)>> = Mutex::new(None);

/// En un hilo propio con COM (el Shell lo necesita), esperando lo que devuelva
fn on_shell_thread<T: Send + 'static>(task: impl FnOnce() -> T + Send + 'static) -> Option<T> {
    thread::spawn(move || {
        let com = unsafe { CoInitializeEx(None, COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE) };
        let out = task();
        if com.is_ok() {
            unsafe { CoUninitialize() };
        }
        out
    })
    .join()
    .ok()
}

/// Un icono de los de Windows (el que se ve en el Explorador), en PNG como data URL
fn stock_icon(id: SHSTOCKICONID) -> Option<String> {
    let mut info = SHSTOCKICONINFO { cbSize: size_of::<SHSTOCKICONINFO>() as u32, ..Default::default() };
    unsafe { SHGetStockIconInfo(id, SHGSI_ICONLOCATION, &mut info) }.ok()?;
    let mut icon = HICON::default();
    let found = unsafe { SHDefExtractIconW(PCWSTR(info.szPath.as_ptr()), info.iIcon, 0, Some(&mut icon), None, ICON_SIZE) };
    if found.is_err() || icon.is_invalid() {
        return None;
    }
    let png = tray_icons::icon_png(icon);
    let _ = unsafe { DestroyIcon(icon) };
    png
}

/// Si tiene algo, en cualquiera de las unidades (lo que cuesta: recorre sus papeleras)
fn has_items() -> bool {
    let mut info = SHQUERYRBINFO { cbSize: size_of::<SHQUERYRBINFO>() as u32, ..Default::default() };
    unsafe { SHQueryRecycleBinW(PCWSTR::null(), &mut info) }.is_ok() && info.i64NumItems > 0
}

/// Lo que dice el icono del escritorio: el de llena o el de vacía (None: otro, o los dos iguales)
fn state_from_icon(current: &str, empty: &str, full: &str) -> Option<bool> {
    let same = |a: &str, b: &str| a.trim().eq_ignore_ascii_case(b.trim());
    if same(empty, full) {
        None
    } else if same(current, full) {
        Some(true)
    } else if same(current, empty) {
        Some(false)
    } else {
        None
    }
}

/// Si tiene algo según el registro (None: no lo dice)
fn from_registry() -> Option<bool> {
    let key = RegKey::predef(HKEY_CURRENT_USER).open_subkey(DESKTOP_ICON_KEY).ok()?;
    let read = |name: &str| key.get_value::<String, _>(name).ok();
    state_from_icon(&read("")?, &read("empty")?, &read("full")?)
}

/// Si tiene algo (la barra lo pregunta cada poco): lo que dice el registro o, si no, el Shell
pub fn full() -> bool {
    if let Some(full) = from_registry() {
        return full;
    }
    let mut last = LAST_QUERY.lock().unwrap_or_else(PoisonError::into_inner);
    if let Some((at, full)) = *last
        && at.elapsed() < QUERY_EVERY
    {
        return full;
    }
    let full = on_shell_thread(has_items).unwrap_or(false);
    *last = Some((Instant::now(), full));
    full
}

/// { empty, full }: sus dos iconos (null si Windows no da alguno; la barra pone uno suyo)
pub fn icons() -> Value {
    let (empty, full) = on_shell_thread(|| ICONS.get_or_init(|| (stock_icon(SIID_RECYCLER), stock_icon(SIID_RECYCLERFULL))).clone()).unwrap_or_default();
    json!({ "empty": empty, "full": full })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_the_state_from_the_desktop_icon() {
        let (empty, full) = (r"%SystemRoot%\System32\imageres.dll,-55", r"%SystemRoot%\System32\imageres.dll,-54");
        assert_eq!(state_from_icon(full, empty, full), Some(true));
        assert_eq!(state_from_icon(&empty.to_uppercase(), empty, full), Some(false));
        assert_eq!(state_from_icon(&format!("{full} "), empty, full), Some(true));
        // Un icono que no es ninguno de los dos, o los dos iguales: no lo dice
        assert_eq!(state_from_icon(r"C:\Iconos\papelera.ico,0", empty, full), None);
        assert_eq!(state_from_icon(full, full, full), None);
    }

    /// Lee la papelera de verdad (solo lee): `cargo test --lib recycle_bin -- --ignored --nocapture`
    #[test]
    #[ignore]
    fn reads_the_real_bin() {
        let icons = icons();
        let size = |key: &str| icons[key].as_str().map_or(0, str::len);
        let started = Instant::now();
        let registry = from_registry();
        let read = started.elapsed();
        let shell = on_shell_thread(has_items);
        println!(
            "registro: {registry:?} ({read:?}) | Shell: {shell:?} ({:?}) | icono vacía: {} bytes | icono llena: {} bytes",
            started.elapsed() - read,
            size("empty"),
            size("full")
        );
        assert!(registry.is_none() || registry == shell, "el registro y el Shell no coinciden");
        assert!(icons["empty"].as_str().is_some_and(|s| s.starts_with("data:image/png;base64,")));
        assert!(icons["full"].as_str().is_some_and(|s| s.starts_with("data:image/png;base64,")));
    }
}
