//! Iconos de la bandeja del sistema para la barra de tareas propia (Windows 10).
//!
//! No se sustituye a la bandeja de Windows (eso obligaría a hacerse pasar por su ventana,
//! Shell_TrayWnd, por la que pasa mucho más): se leen los iconos que ya tiene el Explorador en
//! sus barras de herramientas (ToolbarWindow32 dentro de TrayNotifyWnd y de la ventana de iconos
//! ocultos). Cada botón guarda en `dwData` la ficha del icono en la memoria del Explorador: la
//! ventana de la app, su id, el mensaje con el que avisarla y el HICON. Se lee con un búfer en
//! su proceso (VirtualAllocEx + ReadProcessMemory), sin escribir nada suyo.
//!
//! Un clic se le manda a la app como lo hace la barra de Windows: los mensajes del ratón por su
//! mensaje de aviso. En Windows 11 esas barras ya no existen: la lista sale vacía y la barra se
//! queda con el botón que hace asomar la bandeja de Windows.

use base64::Engine;
use serde::Serialize;
use std::collections::HashMap;
use std::ffi::c_void;
use std::io::Cursor;
use std::sync::Mutex;
use windows::Win32::Foundation::{CloseHandle, HANDLE, HWND, LPARAM, POINT, WPARAM};
use windows::Win32::Graphics::Gdi::{
    BI_RGB, BITMAP, BITMAPINFO, BITMAPINFOHEADER, DIB_RGB_COLORS, DeleteObject, GetDC, GetDIBits, GetObjectW, HBITMAP, HGDIOBJ, ReleaseDC,
};
use windows::Win32::System::Diagnostics::Debug::ReadProcessMemory;
use windows::Win32::System::Memory::{MEM_COMMIT, MEM_RELEASE, MEM_RESERVE, PAGE_READWRITE, VirtualAllocEx, VirtualFreeEx};
use windows::Win32::System::Threading::{
    OpenProcess, PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION, PROCESS_VM_OPERATION, PROCESS_VM_READ, QueryFullProcessImageNameW,
};
use windows::Win32::UI::Shell::ExtractIconExW;
use windows::Win32::UI::WindowsAndMessaging::{
    AllowSetForegroundWindow, DestroyIcon, FindWindowExW, FindWindowW, GetCursorPos, GetIconInfo, GetWindowThreadProcessId, HICON, ICONINFO, IsWindow, PostMessageW,
    SMTO_ABORTIFHUNG, SendMessageTimeoutW,
};
use windows::core::{PCWSTR, PWSTR, w};

const WM_USER: u32 = 0x400;
const TB_GETBUTTON: u32 = WM_USER + 23;
const TB_BUTTONCOUNT: u32 = WM_USER + 24;
const TB_GETBUTTONTEXTW: u32 = WM_USER + 75;
const TBSTATE_HIDDEN: u8 = 0x08;
/// Lo más que se espera al Explorador por mensaje (si está colgado, no se le espera)
const SEND_TIMEOUT_MS: u32 = 300;
const MAX_ICONS: usize = 64;
const MAX_TIP: usize = 128;

/// TBBUTTON en 64 bits
#[repr(C)]
#[derive(Clone, Copy, Default)]
struct TbButton {
    bitmap: i32,
    command: i32,
    state: u8,
    style: u8,
    reserved: [u8; 6],
    data: usize,
    string: isize,
}

/// Lo que se sabe de la ficha que guarda el Explorador (no documentada, la misma desde Windows 7):
/// ventana, id, mensaje de aviso, un campo sin nombre, la versión con la que se registró el icono
/// (NOTIFYICON_VERSION: 0 o 4 en la práctica) y el icono
#[repr(C)]
#[derive(Clone, Copy, Default, Debug)]
struct TrayData {
    hwnd: usize,
    uid: u32,
    callback: u32,
    unknown: u32,
    version: u32,
    hicon: usize,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TrayIcon {
    /// Ventana e id de la app: identifican el icono
    pub key: String,
    #[serde(skip)]
    pub hwnd: isize,
    #[serde(skip)]
    pub uid: u32,
    #[serde(skip)]
    pub callback: u32,
    /// Lo que dice al pasar el puntero (su nombre y estado)
    pub tip: String,
    /// PNG como data URL
    pub icon: Option<String>,
    /// En la zona de iconos ocultos de Windows (la flecha), no a la vista
    pub hidden: bool,
    /// Del propio Explorador (el volumen, la red, la batería…): la barra superior ya los tiene
    pub system: bool,
    #[serde(skip)]
    pub version: u32,
}

/// Proceso del Explorador abierto para leer su memoria, con un búfer suyo
struct Remote {
    process: HANDLE,
    buffer: *mut c_void,
    pid: u32,
}

const BUFFER: usize = 1024;

impl Remote {
    fn open(toolbar: HWND) -> Option<Self> {
        let mut pid = 0u32;
        unsafe { GetWindowThreadProcessId(toolbar, Some(&mut pid)) };
        if pid == 0 {
            return None;
        }
        let process = unsafe { OpenProcess(PROCESS_VM_OPERATION | PROCESS_VM_READ | PROCESS_QUERY_LIMITED_INFORMATION, false, pid) }.ok()?;
        let buffer = unsafe { VirtualAllocEx(process, None, BUFFER, MEM_COMMIT | MEM_RESERVE, PAGE_READWRITE) };
        if buffer.is_null() {
            let _ = unsafe { CloseHandle(process) };
            return None;
        }
        Some(Self { process, buffer, pid })
    }

    fn read<T: Copy + Default>(&self, at: usize) -> Option<T> {
        let mut value = T::default();
        let mut got = 0usize;
        let ok = unsafe { ReadProcessMemory(self.process, at as *const c_void, (&mut value as *mut T).cast(), size_of::<T>(), Some(&mut got)) };
        (ok.is_ok() && got == size_of::<T>()).then_some(value)
    }

    fn read_text(&self, at: usize, chars: usize) -> String {
        let mut buf = vec![0u16; chars];
        let mut got = 0usize;
        let ok = unsafe { ReadProcessMemory(self.process, at as *const c_void, buf.as_mut_ptr().cast(), chars * 2, Some(&mut got)) };
        if ok.is_err() {
            return String::new();
        }
        let len = buf.iter().position(|&c| c == 0).unwrap_or(buf.len());
        String::from_utf16_lossy(&buf[..len])
    }
}

impl Drop for Remote {
    fn drop(&mut self) {
        unsafe {
            let _ = VirtualFreeEx(self.process, self.buffer, 0, MEM_RELEASE);
            let _ = CloseHandle(self.process);
        }
    }
}

fn send(window: HWND, msg: u32, wp: usize, lp: isize) -> Option<usize> {
    let mut result = 0usize;
    let ok = unsafe { SendMessageTimeoutW(window, msg, WPARAM(wp), LPARAM(lp), SMTO_ABORTIFHUNG, SEND_TIMEOUT_MS, Some(&mut result)) };
    (ok.0 != 0).then_some(result)
}

fn child(parent: HWND, class: PCWSTR) -> Option<HWND> {
    unsafe { FindWindowExW(Some(parent), None, class, None) }.ok().filter(|h| !h.0.is_null())
}

/// Las barras de herramientas de la bandeja: (barra, ¿iconos ocultos?)
fn toolbars() -> Vec<(HWND, bool)> {
    let mut list = Vec::new();
    unsafe {
        if let Some(notify) = FindWindowW(w!("Shell_TrayWnd"), None).ok().and_then(|tray| child(tray, w!("TrayNotifyWnd"))) {
            // Iconos a la vista de las apps
            if let Some(tb) = child(notify, w!("SysPager")).and_then(|pager| child(pager, w!("ToolbarWindow32"))) {
                list.push((tb, false));
            }
        }
        if let Some(tb) = FindWindowW(w!("NotifyIconOverflowWindow"), None).ok().and_then(|overflow| child(overflow, w!("ToolbarWindow32"))) {
            list.push((tb, true));
        }
    }
    list
}

/// Los iconos de la bandeja, primero los que Windows tiene a la vista
fn read_all(icons: &IconCache) -> Vec<TrayIcon> {
    let mut out = Vec::new();
    for (toolbar, hidden) in toolbars() {
        let Some(remote) = Remote::open(toolbar) else { continue };
        let count = send(toolbar, TB_BUTTONCOUNT, 0, 0).unwrap_or(0).min(MAX_ICONS);
        for i in 0..count {
            if send(toolbar, TB_GETBUTTON, i, remote.buffer as isize).is_none() {
                continue;
            }
            let Some(button) = remote.read::<TbButton>(remote.buffer as usize) else { continue };
            if button.state & TBSTATE_HIDDEN != 0 || button.data == 0 {
                continue;
            }
            let Some(data) = remote.read::<TrayData>(button.data) else { continue };
            if data.hwnd == 0 || !unsafe { IsWindow(Some(HWND(data.hwnd as *mut _))) }.as_bool() {
                continue;
            }
            let mut owner = 0u32;
            unsafe { GetWindowThreadProcessId(HWND(data.hwnd as *mut _), Some(&mut owner)) };
            let tip = match send(toolbar, TB_GETBUTTONTEXTW, button.command as usize, remote.buffer as isize) {
                Some(len) if len > 0 && len != usize::MAX => remote.read_text(remote.buffer as usize, (len).min(MAX_TIP)),
                _ => String::new(),
            };
            out.push(TrayIcon {
                key: format!("{}:{}", data.hwnd, data.uid),
                hwnd: data.hwnd as isize,
                uid: data.uid,
                callback: data.callback,
                tip,
                // El HICON puede haberlo destruido ya la app (el Explorador guarda su copia aparte):
                // entonces, el icono de su programa
                icon: icons.get(data.hicon).or_else(|| icons.of_program(HWND(data.hwnd as *mut _))),
                hidden,
                system: owner != 0 && owner == remote.pid,
                version: if data.version <= 4 { data.version } else { 0 },
            });
        }
    }
    out
}

/// Bandeja leída por última vez (los clics se buscan ahí por su clave) y sus iconos ya convertidos
#[derive(Default)]
pub struct TrayIcons {
    cache: IconCache,
    last: Mutex<Vec<TrayIcon>>,
}

impl TrayIcons {
    /// Lee la bandeja ahora. Puede tardar si el Explorador va lento: no desde el hilo principal
    pub fn list(&self) -> Vec<TrayIcon> {
        let list = read_all(&self.cache);
        *self.last.lock().unwrap() = list.clone();
        list
    }

    /// Clic en un icono (left | right | double), donde está el puntero. false si ya no está
    pub fn click(&self, key: &str, click: &str) -> bool {
        let click = match click {
            "left" => Click::Left,
            "right" => Click::Right,
            "double" => Click::Double,
            _ => return false,
        };
        let Some(icon) = self.last.lock().unwrap().iter().find(|i| i.key == key).cloned() else { return false };
        let mut at = POINT::default();
        let _ = unsafe { GetCursorPos(&mut at) };
        send_click(&icon, click, (at.x, at.y))
    }
}

// --- Iconos -----------------------------------------------------------------------------------

/// PNG de cada HICON ya convertido (el mismo icono no se vuelve a convertir en cada lectura)
#[derive(Default)]
pub struct IconCache {
    handles: Mutex<HashMap<usize, Option<String>>>,
    programs: Mutex<HashMap<String, Option<String>>>,
}

const MAX_CACHED: usize = 256;

/// Ruta del programa dueño de una ventana
fn program_of(window: HWND) -> Option<String> {
    let mut pid = 0u32;
    unsafe { GetWindowThreadProcessId(window, Some(&mut pid)) };
    let process = unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) }.ok()?;
    let mut buf = [0u16; 1024];
    let mut len = buf.len() as u32;
    let ok = unsafe { QueryFullProcessImageNameW(process, PROCESS_NAME_WIN32, PWSTR(buf.as_mut_ptr()), &mut len) };
    let _ = unsafe { CloseHandle(process) };
    ok.ok()?;
    Some(String::from_utf16_lossy(&buf[..len as usize]))
}

impl IconCache {
    /// Icono del programa de la ventana (el pequeño de su .exe)
    fn of_program(&self, window: HWND) -> Option<String> {
        let path = program_of(window)?;
        let mut cache = self.programs.lock().unwrap();
        if let Some(found) = cache.get(&path) {
            return found.clone();
        }
        let wide: Vec<u16> = path.encode_utf16().chain(Some(0)).collect();
        let mut small = HICON::default();
        let got = unsafe { ExtractIconExW(PCWSTR(wide.as_ptr()), 0, None, Some(&mut small), 1) };
        let png = (got > 0 && !small.0.is_null()).then(|| icon_png(small)).flatten();
        if !small.0.is_null() {
            let _ = unsafe { DestroyIcon(small) };
        }
        if cache.len() >= MAX_CACHED {
            cache.clear();
        }
        cache.insert(path, png.clone());
        png
    }

    fn get(&self, hicon: usize) -> Option<String> {
        if hicon == 0 {
            return None;
        }
        let mut cache = self.handles.lock().unwrap();
        if let Some(found) = cache.get(&hicon) {
            return found.clone();
        }
        if cache.len() >= MAX_CACHED {
            cache.clear();
        }
        let png = icon_png(HICON(hicon as *mut _));
        cache.insert(hicon, png.clone());
        png
    }
}

/// BGRA de abajo arriba o de arriba abajo -> RGBA; si no trae transparencia, opaco
fn to_rgba(mut bgra: Vec<u8>) -> Vec<u8> {
    let has_alpha = bgra.chunks_exact(4).any(|p| p[3] != 0);
    for p in bgra.chunks_exact_mut(4) {
        p.swap(0, 2);
        if !has_alpha {
            p[3] = 255;
        }
    }
    bgra
}

/// HICON (de otro proceso: son objetos del sistema) -> PNG como data URL
pub(crate) fn icon_png(hicon: HICON) -> Option<String> {
    let mut info = ICONINFO::default();
    unsafe { GetIconInfo(hicon, &mut info) }.ok()?;
    let free = |bitmap: HBITMAP| {
        if !bitmap.0.is_null() {
            let _ = unsafe { DeleteObject(HGDIOBJ(bitmap.0)) };
        }
    };
    let result = (|| {
        if info.hbmColor.0.is_null() {
            return None; // icono monocromo: no se usan en la bandeja
        }
        let mut bm = BITMAP::default();
        let size = unsafe { GetObjectW(HGDIOBJ(info.hbmColor.0), size_of::<BITMAP>() as i32, Some((&mut bm as *mut BITMAP).cast())) };
        let (w, h) = (bm.bmWidth, bm.bmHeight);
        if size == 0 || w <= 0 || h <= 0 || w > 256 || h > 256 {
            return None;
        }
        let mut bmi = BITMAPINFO {
            bmiHeader: BITMAPINFOHEADER {
                biSize: size_of::<BITMAPINFOHEADER>() as u32,
                biWidth: w,
                biHeight: -h, // de arriba abajo
                biPlanes: 1,
                biBitCount: 32,
                biCompression: BI_RGB.0,
                ..Default::default()
            },
            ..Default::default()
        };
        let mut pixels = vec![0u8; (w * h * 4) as usize];
        let dc = unsafe { GetDC(None) };
        let lines = unsafe { GetDIBits(dc, info.hbmColor, 0, h as u32, Some(pixels.as_mut_ptr().cast()), &mut bmi, DIB_RGB_COLORS) };
        unsafe { ReleaseDC(None, dc) };
        if lines == 0 {
            return None;
        }
        let image = image::RgbaImage::from_raw(w as u32, h as u32, to_rgba(pixels))?;
        let mut png = Cursor::new(Vec::new());
        image.write_to(&mut png, image::ImageFormat::Png).ok()?;
        Some(format!("data:image/png;base64,{}", base64::engine::general_purpose::STANDARD.encode(png.into_inner())))
    })();
    free(info.hbmColor);
    free(info.hbmMask);
    result
}

// --- Clics ------------------------------------------------------------------------------------

/// Qué hizo el puntero sobre un icono
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Click {
    Left,
    Right,
    Double,
}

const WM_LBUTTONDOWN: usize = 0x201;
const WM_LBUTTONUP: usize = 0x202;
const WM_LBUTTONDBLCLK: usize = 0x203;
const WM_RBUTTONDOWN: usize = 0x204;
const WM_RBUTTONUP: usize = 0x205;
const WM_CONTEXTMENU: usize = 0x7B;
const NIN_SELECT: usize = 0x400;

/// (wParam, lParam) de cada mensaje que la barra de Windows manda por `click`, según la versión
/// con la que se registró el icono (NOTIFYICON_VERSION): desde la 3 también NIN_SELECT y
/// WM_CONTEXTMENU; desde la 4, con el punto y el id dentro
fn callback_messages(version: u32, click: Click, uid: u32, x: i16, y: i16) -> Vec<(usize, isize)> {
    let mut msgs = match click {
        Click::Left => vec![WM_LBUTTONDOWN, WM_LBUTTONUP, NIN_SELECT],
        Click::Right => vec![WM_RBUTTONDOWN, WM_RBUTTONUP, WM_CONTEXTMENU],
        Click::Double => vec![WM_LBUTTONDBLCLK, WM_LBUTTONUP],
    };
    if version < 3 {
        msgs.retain(|&m| m != NIN_SELECT && m != WM_CONTEXTMENU);
    }
    let point = (x as u16 as usize) | ((y as u16 as usize) << 16);
    msgs.into_iter()
        .map(|m| if version >= 4 { (point, (m | ((uid as u16 as usize) << 16)) as isize) } else { (uid as usize, m as isize) })
        .collect()
}

/// Manda el clic a la app del icono (`at`: dónde, en píxeles de pantalla, para su menú). false si
/// la app ya no está
fn send_click(icon: &TrayIcon, click: Click, at: (i32, i32)) -> bool {
    let hwnd = HWND(icon.hwnd as *mut _);
    if !unsafe { IsWindow(Some(hwnd)) }.as_bool() {
        return false;
    }
    if icon.callback == 0 {
        return true;
    }
    // La app puede sacar su menú o su ventana al frente
    let mut pid = 0u32;
    unsafe {
        GetWindowThreadProcessId(hwnd, Some(&mut pid));
        let _ = AllowSetForegroundWindow(pid);
    }
    for (wp, lp) in callback_messages(icon.version, click, icon.uid, at.0 as i16, at.1 as i16) {
        if unsafe { PostMessageW(Some(hwnd), icon.callback, WPARAM(wp), LPARAM(lp)) }.is_err() {
            break;
        }
    }
    true
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn messages_by_version() {
        // Versión 4: el punto en wParam; el mensaje y el id en lParam
        let p = 10 | (20 << 16);
        assert_eq!(callback_messages(4, Click::Left, 3, 10, 20), vec![(p, 0x201 | (3 << 16)), (p, 0x202 | (3 << 16)), (p, 0x400 | (3 << 16))]);
        // Antiguas: el id en wParam, solo el ratón
        assert_eq!(callback_messages(0, Click::Left, 3, 10, 20), vec![(3, 0x201), (3, 0x202)]);
        assert_eq!(callback_messages(0, Click::Right, 1, 0, 0), vec![(1, 0x204), (1, 0x205)]);
        // Versión 3: los mensajes nuevos con la forma antigua
        assert_eq!(callback_messages(3, Click::Right, 5, 10, 20), vec![(5, 0x204), (5, 0x205), (5, 0x7B)]);
        assert_eq!(callback_messages(0, Click::Double, 1, 0, 0), vec![(1, 0x203), (1, 0x202)]);
        // Un punto a la izquierda del monitor principal conserva el signo
        let (wp, _) = callback_messages(4, Click::Left, 1, -5, 7)[0];
        assert_eq!(((wp & 0xFFFF) as u16 as i16, (wp >> 16) as u16 as i16), (-5, 7));
    }

    #[test]
    fn rgba_from_bgra() {
        assert_eq!(to_rgba(vec![1, 2, 3, 255, 4, 5, 6, 0]), vec![3, 2, 1, 255, 6, 5, 4, 0]);
        // Sin canal alfa (todo 0): opaco
        assert_eq!(to_rgba(vec![1, 2, 3, 0]), vec![3, 2, 1, 255]);
    }

    /// Lee la bandeja de verdad: `cargo test --lib tray_icons -- --ignored --nocapture`
    #[test]
    #[ignore]
    fn reads_real_tray() {
        let cache = IconCache::default();
        for icon in read_all(&cache) {
            println!(
                "{:>24} uid={:<5} cb=0x{:04x} v{} oculto={} icono={} «{}»",
                icon.key,
                icon.uid,
                icon.callback,
                icon.version,
                icon.hidden,
                icon.icon.as_ref().map_or(0, |s| s.len()),
                icon.tip.lines().next().unwrap_or("")
            );
        }
    }
}
