//! Archivos soltados sobre un icono de la barra de tareas: se abren con esa app.
//!
//! - Un programa o un acceso directo (.exe, .lnk): se lanza con los archivos como argumentos,
//!   cada uno entre comillas y solo si es una ruta completa (nunca un modificador "-x").
//! - Una app de la Store (AppUserModelID con "!"): se le pasan por el gestor de activación de
//!   Windows (IApplicationActivationManager::ActivateForFile).
//! - Una app de escritorio conocida por su id: el programa al que apunta su entrada de AppsFolder.
//!
//! Mismo enfoque que PixelPerch (MIT, src/taskbar/drop.rs).

use std::path::Path;
use windows::Win32::Storage::EnhancedStorage::PKEY_Link_TargetParsingPath;
use windows::Win32::System::Com::StructuredStorage::PropVariantToStringAlloc;
use windows::Win32::System::Com::{CLSCTX_LOCAL_SERVER, COINIT_APARTMENTTHREADED, CoCreateInstance, CoInitializeEx, CoTaskMemFree, CoUninitialize};
use windows::Win32::UI::Shell::Common::ITEMIDLIST;
use windows::Win32::UI::Shell::PropertiesSystem::{GPS_DEFAULT, IPropertyStore, SHGetPropertyStoreFromParsingName};
use windows::Win32::UI::Shell::{
    ApplicationActivationManager, IApplicationActivationManager, ILCreateFromPathW, ILFree, KF_FLAG_DEFAULT, SEE_MASK_FLAG_NO_UI,
    SHCreateShellItemArrayFromIDLists, SHELLEXECUTEINFOW, SHGetKnownFolderPath, ShellExecuteExW,
};
use windows::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;
use windows::core::{HSTRING, PCWSTR, w};

/// Lo más que se pasa de una vez
const MAX_FILES: usize = 50;

/// Con qué se abren los archivos
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Opener {
    /// Ruta de un programa o de un acceso directo
    Program(String),
    /// AppUserModelID de una app de la Store
    Packaged(String),
    /// Id de AppsFolder de una app de escritorio (se busca su programa)
    DesktopApp(String),
}

/// Un argumento de línea de órdenes, entre comillas como lo leen los programas de Windows
fn quoted(path: &str) -> String {
    // Las barras del final se doblan: si no, la última se comería la comilla de cierre
    let slashes = path.len() - path.trim_end_matches('\\').len();
    format!("\"{path}{}\"", "\\".repeat(slashes))
}

/// Solo rutas completas: nunca un modificador, una comilla o un carácter de control
pub(crate) fn sound(path: &str) -> bool {
    let whole = path.starts_with(r"\\") || path.as_bytes().get(1..3) == Some(&b":\\"[..]);
    whole && path.len() <= 1024 && !path.chars().any(|c| c.is_control() || c == '"')
}

/// Los archivos que se pueden pasar: rutas completas que existen
pub fn usable(files: &[String]) -> Vec<String> {
    files.iter().filter(|f| sound(f) && Path::new(f.as_str()).exists()).take(MAX_FILES).cloned().collect()
}

fn open_with_program(program: &str, files: &[String]) -> bool {
    let args: Vec<String> = files.iter().map(|f| quoted(f)).collect();
    let (file, args) = (HSTRING::from(program), HSTRING::from(args.join(" ")));
    let mut info = SHELLEXECUTEINFOW {
        cbSize: size_of::<SHELLEXECUTEINFOW>() as u32,
        fMask: SEE_MASK_FLAG_NO_UI,
        lpFile: PCWSTR(file.as_ptr()),
        lpParameters: PCWSTR(args.as_ptr()),
        nShow: SW_SHOWNORMAL.0,
        ..Default::default()
    };
    unsafe { ShellExecuteExW(&mut info) }.is_ok()
}

fn open_with_packaged(id: &str, files: &[String]) -> bool {
    unsafe {
        let lists: Vec<*mut ITEMIDLIST> = files.iter().map(|f| ILCreateFromPathW(&HSTRING::from(f.as_str()))).collect();
        let real: Vec<*const ITEMIDLIST> = lists.iter().filter(|p| !p.is_null()).map(|p| *p as *const ITEMIDLIST).collect();
        let opened = SHCreateShellItemArrayFromIDLists(&real).and_then(|items| {
            let manager: IApplicationActivationManager = CoCreateInstance(&ApplicationActivationManager, None, CLSCTX_LOCAL_SERVER)?;
            manager.ActivateForFile(&HSTRING::from(id), &items, w!("open")).map(|_| ())
        });
        lists.into_iter().filter(|p| !p.is_null()).for_each(|p| ILFree(Some(p as *const ITEMIDLIST)));
        opened.is_ok()
    }
}

/// El programa al que apunta una app de escritorio de AppsFolder (su acceso directo del menú Inicio)
fn program_of_app(id: &str) -> Option<String> {
    unsafe {
        let name = HSTRING::from(format!("shell:AppsFolder\\{id}"));
        let store: IPropertyStore = SHGetPropertyStoreFromParsingName(&name, None, GPS_DEFAULT).ok()?;
        let value = store.GetValue(&PKEY_Link_TargetParsingPath).ok()?;
        let text = PropVariantToStringAlloc(&value).ok()?;
        let program = text.to_string().ok();
        CoTaskMemFree(Some(text.0 as *const _));
        program.filter(|p| sound(p) && Path::new(p).exists())
    }
}

/// El programa de una app de escritorio de AppsFolder, para abrirla como administrador o mostrarla
/// en su carpeta. En un hilo aparte, con COM listo. Las de la Store (con "!") no tienen
pub fn program_for_app(id: &str) -> Option<String> {
    if id.contains('!') {
        return None;
    }
    // A veces el id ya es la ruta: completa o dentro de una carpeta conocida ("{GUID}\Editor\editor.exe")
    if sound(id) {
        return Path::new(id).exists().then(|| id.to_string());
    }
    let id = id.to_string();
    std::thread::spawn(move || {
        let com = unsafe { CoInitializeEx(None, COINIT_APARTMENTTHREADED) };
        let program = program_of_app(&id).or_else(|| in_known_folder(&id));
        if com.is_ok() {
            unsafe { CoUninitialize() };
        }
        program
    })
    .join()
    .ok()
    .flatten()
}

/// "{6D809377-6AF0-444B-8957-A3773F02200E}\Editor\editor.exe" -> "C:\Program Files\Editor\editor.exe"
fn in_known_folder(id: &str) -> Option<String> {
    let rest = id.strip_prefix('{')?;
    let (guid, rest) = rest.split_once("}\\")?;
    let guid = windows::core::GUID::try_from(guid).ok()?;
    let base = unsafe { SHGetKnownFolderPath(&guid, KF_FLAG_DEFAULT, None) }.ok()?;
    let folder = unsafe { base.to_string() }.ok();
    unsafe { CoTaskMemFree(Some(base.0 as *const _)) };
    let program = Path::new(&folder?).join(rest).to_string_lossy().into_owned();
    (sound(&program) && Path::new(&program).exists()).then_some(program)
}

/// Abre `files` (ya filtrados con `usable`) con `opener`. En un hilo aparte, con COM listo: el
/// shell lo necesita y puede tardar
pub fn open(opener: Opener, files: Vec<String>) -> bool {
    std::thread::spawn(move || {
        let com = unsafe { CoInitializeEx(None, COINIT_APARTMENTTHREADED) };
        let opened = match &opener {
            Opener::Program(program) => open_with_program(program, &files),
            Opener::Packaged(id) => open_with_packaged(id, &files),
            Opener::DesktopApp(id) => program_of_app(id).is_some_and(|program| open_with_program(&program, &files)),
        };
        if com.is_ok() {
            unsafe { CoUninitialize() };
        }
        if !opened {
            eprintln!("[open-with] no se pudieron abrir {} archivo(s) con {opener:?}", files.len());
        }
        opened
    })
    .join()
    .unwrap_or(false)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_path_stays_one_argument() {
        assert_eq!(quoted(r"C:\mis archivos\a.txt"), r#""C:\mis archivos\a.txt""#);
        // Una barra al final se comería la comilla de cierre
        assert_eq!(quoted(r"D:\"), r#""D:\\""#);
    }

    #[test]
    fn only_whole_paths() {
        assert!(sound(r"C:\a.txt") && sound(r"\\servidor\carpeta\a.txt"));
        assert!(!sound("-modificador") && !sound("a.txt") && !sound("C:\\a\" /mal") && !sound("C:\\a\nb"));
        let exe = std::env::current_exe().unwrap().to_string_lossy().into_owned();
        assert_eq!(usable(&[exe.clone(), r"C:\no\existe.txt".into(), "-x".into()]), vec![exe]);
    }
}
