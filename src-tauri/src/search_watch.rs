//! Lo que el índice del buscador (search.rs) sabe de los discos sin recorrerlos: cuáles hay y de
//! qué tipo, y en qué carpetas cambió algo (ReadDirectoryChangesW).
//!
//! Solo se vigilan los discos internos: con una carpeta abierta para vigilarla, Windows no deja
//! expulsar un USB ni un disco externo. Un solo hilo vigila todo con E/S superpuesta y solo marca
//! qué hay que recorrer de nuevo: qué cambios cuentan lo dice search_index::relevant_change, y lo
//! oculto o del sistema se mira aquí (no está en el índice).

use crate::search_index::relevant_change;
use serde::Serialize;
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc;
use std::thread::{self, JoinHandle};
use std::time::Duration;
use windows::Win32::Foundation::{CloseHandle, HANDLE, WAIT_OBJECT_0, WAIT_TIMEOUT};
use windows::Win32::Storage::FileSystem::{
    CreateFileW, FILE_FLAG_BACKUP_SEMANTICS, FILE_FLAG_OVERLAPPED, FILE_FLAGS_AND_ATTRIBUTES, FILE_LIST_DIRECTORY, FILE_NOTIFY_CHANGE_DIR_NAME,
    FILE_NOTIFY_CHANGE_FILE_NAME, FILE_SHARE_DELETE, FILE_SHARE_READ, FILE_SHARE_WRITE, GetDiskFreeSpaceExW, GetDriveTypeW, GetFileAttributesW,
    GetLogicalDrives, GetVolumeInformationW, INVALID_FILE_ATTRIBUTES, OPEN_EXISTING, ReadDirectoryChangesW,
};
use windows::Win32::System::IO::{CancelIoEx, DeviceIoControl, GetOverlappedResult, OVERLAPPED};
use windows::Win32::System::Threading::{CreateEventW, GetCurrentThread, ResetEvent, SetThreadPriority, THREAD_MODE_BACKGROUND_BEGIN, WaitForMultipleObjects};
use windows::core::{HSTRING, PCWSTR};

const DRIVE_REMOVABLE: u32 = 2;
const DRIVE_FIXED: u32 = 3;
const DRIVE_REMOTE: u32 = 4;
const DRIVE_RAMDISK: u32 = 6;
const IOCTL_STORAGE_QUERY_PROPERTY: u32 = 0x002D_1400;
/// STORAGE_BUS_TYPE de lo que se conecta por fuera: 1394, USB, SD, MMC y discos virtuales (.vhd)
const EXTERNAL_BUSES: [u32; 5] = [0x4, 0x7, 0xC, 0xD, 0xF];

const FILE_ACTION_ADDED: u32 = 1;
const FILE_ACTION_RENAMED_NEW_NAME: u32 = 5;
const HIDDEN_OR_SYSTEM: u32 = 0x2 | 0x4;
const BUFFER: usize = 64 * 1024;
/// WaitForMultipleObjects espera como mucho 64 cosas a la vez
const MAX_WATCHES: usize = 64;
/// Cada cuánto mira si tiene que parar
const POLL_MS: u32 = 250;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum DriveKind {
    /// El de Windows
    System,
    Fixed,
    /// Fijo, pero por USB (o un .vhd): se puede desconectar
    External,
    /// Memorias USB y tarjetas
    Removable,
    Network,
}

impl DriveKind {
    /// Se puede vigilar sin estorbar: un disco interno
    pub fn watchable(self) -> bool {
        matches!(self, Self::System | Self::Fixed)
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Drive {
    pub letter: char,
    pub kind: DriveKind,
    /// El nombre del volumen («Datos»), o vacío
    pub label: String,
    pub size: Option<u64>,
}

/// ¿Va por USB (o es un .vhd)? Lo dice el propio disco (IOCTL_STORAGE_QUERY_PROPERTY), abriendo el
/// volumen sin pedir acceso a nada: no hace falta ser administrador
fn external(letter: char) -> bool {
    let volume = HSTRING::from(format!(r"\\.\{letter}:"));
    let Ok(handle) = (unsafe { CreateFileW(&volume, 0, FILE_SHARE_READ | FILE_SHARE_WRITE, None, OPEN_EXISTING, FILE_FLAGS_AND_ATTRIBUTES(0), None) }) else {
        return false;
    };
    // STORAGE_PROPERTY_QUERY: StorageDeviceProperty y PropertyStandardQuery (todo ceros)
    let query = [0u32; 3];
    // STORAGE_DEVICE_DESCRIPTOR: BusType en el byte 28
    let mut descriptor = [0u32; 256];
    let mut bytes = 0u32;
    let ok = unsafe {
        DeviceIoControl(
            handle,
            IOCTL_STORAGE_QUERY_PROPERTY,
            Some(query.as_ptr().cast()),
            size_of_val(&query) as u32,
            Some(descriptor.as_mut_ptr().cast()),
            size_of_val(&descriptor) as u32,
            Some(&raw mut bytes),
            None,
        )
    }
    .is_ok();
    unsafe {
        let _ = CloseHandle(handle);
    }
    ok && bytes >= 32 && EXTERNAL_BUSES.contains(&descriptor[7])
}

/// Los discos que hay ahora (sin CD ni DVD). `buses`: si cada uno es externo, por letra y número de
/// serie, para preguntárselo una sola vez
pub fn drives(buses: &mut HashMap<(char, u32), bool>) -> Vec<Drive> {
    let mask = unsafe { GetLogicalDrives() };
    let system = std::env::var("SystemDrive").ok().and_then(|s| s.chars().next()).unwrap_or('C').to_ascii_uppercase();
    let mut out = Vec::new();
    for i in 0..26u8 {
        if mask & (1 << i) == 0 {
            continue;
        }
        let letter = char::from(b'A' + i);
        let root = HSTRING::from(format!("{letter}:\\"));
        let kind = match unsafe { GetDriveTypeW(&root) } {
            DRIVE_REMOVABLE => DriveKind::Removable,
            DRIVE_FIXED | DRIVE_RAMDISK => DriveKind::Fixed,
            DRIVE_REMOTE => DriveKind::Network,
            _ => continue,
        };
        // A una unidad de red no se le pregunta nada: desconectada, tarda en contestar
        if kind == DriveKind::Network {
            out.push(Drive { letter, kind, label: String::new(), size: None });
            continue;
        }
        let mut label = [0u16; 261];
        let mut serial = 0u32;
        // Falla sin disco dentro (un lector de tarjetas vacío) o con el disco bloqueado (BitLocker)
        if unsafe { GetVolumeInformationW(&root, Some(&mut label), Some(&raw mut serial), None, None, None) }.is_err() {
            continue;
        }
        let end = label.iter().position(|&c| c == 0).unwrap_or(label.len());
        let mut total = 0u64;
        let size = unsafe { GetDiskFreeSpaceExW(&root, None, Some(&raw mut total), None) }.is_ok().then_some(total);
        let kind = if letter == system {
            DriveKind::System
        } else if kind == DriveKind::Fixed && *buses.entry((letter, serial)).or_insert_with(|| external(letter)) {
            DriveKind::External
        } else {
            kind
        };
        out.push(Drive { letter, kind, label: String::from_utf16_lossy(&label[..end]), size });
    }
    out
}

/// Una carpeta que se vigila y a quién avisa
pub struct Target {
    pub path: PathBuf,
    /// Un disco entero (se salta lo mismo que al recorrerlo)
    pub drive: bool,
    /// Otras raíces dentro de esta, relativas y en minúsculas: sus cambios los ve su propio vigilante
    pub exclude: Vec<String>,
    /// Cambió algo que está (o estaría) en el índice: hay que recorrerla de nuevo
    pub dirty: Arc<AtomicBool>,
    /// Se está vigilando de verdad. Si no se pudo (o dejó de poderse), el buscador la recorre cada tanto
    pub watched: Arc<AtomicBool>,
}

/// Vigila hasta que se suelta
pub struct Watcher {
    stop: Arc<AtomicBool>,
    thread: Option<JoinHandle<()>>,
}

impl Watcher {
    /// Al volver, cada carpeta ya se vigila (o se sabe que no se pudo: `watched` sigue en false)
    pub fn start(targets: Vec<Target>) -> Self {
        let stop = Arc::new(AtomicBool::new(false));
        let (ready, started) = mpsc::channel();
        let flag = Arc::clone(&stop);
        let thread = thread::Builder::new().name("search-watch".into()).spawn(move || run(targets, &flag, &ready)).ok();
        if thread.is_some() {
            let _ = started.recv_timeout(Duration::from_secs(5));
        }
        Self { stop, thread }
    }
}

impl Drop for Watcher {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::Relaxed);
        if let Some(thread) = self.thread.take() {
            let _ = thread.join();
        }
    }
}

fn run(targets: Vec<Target>, stop: &AtomicBool, ready: &mpsc::Sender<()>) {
    unsafe {
        let _ = SetThreadPriority(GetCurrentThread(), THREAD_MODE_BACKGROUND_BEGIN);
    }
    let mut watches: Vec<Watch> = targets.into_iter().take(MAX_WATCHES).filter_map(Watch::open).collect();
    let _ = ready.send(());
    while !stop.load(Ordering::Relaxed) && !watches.is_empty() {
        let events: Vec<HANDLE> = watches.iter().map(|w| w.event).collect();
        let signaled = unsafe { WaitForMultipleObjects(&events, false, POLL_MS) };
        if signaled == WAIT_TIMEOUT {
            continue;
        }
        let i = signaled.0.wrapping_sub(WAIT_OBJECT_0.0) as usize;
        if i >= watches.len() {
            thread::sleep(Duration::from_millis(u64::from(POLL_MS)));
            continue;
        }
        if !watches[i].read() {
            // La carpeta ya no está o el disco se fue: que el buscador la recorra cuando toque
            let watch = watches.swap_remove(i);
            watch.target.dirty.store(true, Ordering::Relaxed);
            watch.close(false);
        }
    }
    for watch in watches {
        watch.close(true);
    }
}

/// Los FILE_NOTIFY_INFORMATION de un lote: (acción, ruta relativa)
fn notifications(data: &[u8]) -> impl Iterator<Item = (u32, String)> + '_ {
    let mut at = Some(0usize);
    std::iter::from_fn(move || {
        let start = at?;
        let head = data.get(start..start + 12)?;
        let word = |i: usize| u32::from_le_bytes([head[i], head[i + 1], head[i + 2], head[i + 3]]);
        let (next, action, len) = (word(0) as usize, word(4), word(8) as usize);
        let name = data.get(start + 12..start + 12 + len)?;
        let units: Vec<u16> = name.as_chunks::<2>().0.iter().map(|&c| u16::from_le_bytes(c)).collect();
        at = (next != 0).then_some(start + next);
        Some((action, String::from_utf16_lossy(&units)))
    })
}

struct Watch {
    target: Target,
    dir: HANDLE,
    event: HANDLE,
    // Windows escribe en ellos mientras espera: no se mueven ni se sueltan hasta que acabe
    overlapped: Box<OVERLAPPED>,
    buffer: Box<[u32]>,
}

impl Watch {
    fn open(target: Target) -> Option<Watch> {
        let path = HSTRING::from(target.path.as_os_str());
        let share = FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE;
        let flags = FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OVERLAPPED;
        let dir = unsafe { CreateFileW(&path, FILE_LIST_DIRECTORY.0, share, None, OPEN_EXISTING, flags, None) }.ok()?;
        let Ok(event) = (unsafe { CreateEventW(None, true, false, PCWSTR::null()) }) else {
            unsafe {
                let _ = CloseHandle(dir);
            }
            return None;
        };
        let mut watch = Watch { target, dir, event, overlapped: Box::default(), buffer: vec![0u32; BUFFER / 4].into_boxed_slice() };
        if !watch.arm() {
            watch.close(false);
            return None;
        }
        watch.target.watched.store(true, Ordering::Relaxed);
        Some(watch)
    }

    /// Pide el siguiente lote de cambios: vuelve enseguida y el evento avisa cuando llega
    fn arm(&mut self) -> bool {
        *self.overlapped = OVERLAPPED { hEvent: self.event, ..Default::default() };
        let filter = FILE_NOTIFY_CHANGE_FILE_NAME | FILE_NOTIFY_CHANGE_DIR_NAME;
        let overlapped: *mut OVERLAPPED = &raw mut *self.overlapped;
        unsafe { ReadDirectoryChangesW(self.dir, self.buffer.as_mut_ptr().cast(), BUFFER as u32, true, filter, None, Some(overlapped), None) }.is_ok()
    }

    /// Llegó un lote: ¿cambia el índice? Y a esperar el siguiente. false si ya no se puede vigilar
    fn read(&mut self) -> bool {
        let mut bytes = 0u32;
        let ok = unsafe { GetOverlappedResult(self.dir, &raw const *self.overlapped, &raw mut bytes, false) }.is_ok();
        unsafe {
            let _ = ResetEvent(self.event);
        }
        if !ok {
            return false;
        }
        // Ya marcada: no hace falta leer más hasta que la recorran
        if !self.target.dirty.load(Ordering::Relaxed) && self.changed(bytes as usize) {
            self.target.dirty.store(true, Ordering::Relaxed);
        }
        self.arm()
    }

    fn changed(&self, bytes: usize) -> bool {
        // 0: no cupieron (muchos cambios a la vez) y no se sabe cuáles
        if bytes == 0 {
            return true;
        }
        let data: &[u8] = unsafe { std::slice::from_raw_parts(self.buffer.as_ptr().cast(), bytes.min(BUFFER)) };
        notifications(data).any(|(action, rel)| self.relevant(action, &rel))
    }

    /// Lo que está dentro de algo oculto o del sistema no está en el índice; lo nuevo y oculto, tampoco
    fn relevant(&self, action: u32, rel: &str) -> bool {
        if !relevant_change(rel, self.target.drive, &self.target.exclude) {
            return false;
        }
        let added = matches!(action, FILE_ACTION_ADDED | FILE_ACTION_RENAMED_NEW_NAME);
        let parts: Vec<&str> = rel.split('\\').filter(|p| !p.is_empty()).collect();
        let mut path = self.target.path.clone();
        for (i, part) in parts.iter().enumerate() {
            path.push(part);
            let last = i + 1 == parts.len();
            if last && !added {
                return true; // ya no está: no hay nada que mirar
            }
            let attributes = unsafe { GetFileAttributesW(&HSTRING::from(path.as_os_str())) };
            if attributes == INVALID_FILE_ATTRIBUTES {
                // Si se fue lo nuevo, era un temporal; si se fue una carpeta de camino, cambió algo grande
                return !last;
            }
            if attributes & HIDDEN_OR_SYSTEM != 0 {
                return false;
            }
        }
        true
    }

    /// `pending`: hay una espera en marcha, que se cancela (y se espera a que acabe) antes de soltar nada
    fn close(self, pending: bool) {
        unsafe {
            if pending {
                let _ = CancelIoEx(self.dir, Some(&raw const *self.overlapped));
                let mut bytes = 0u32;
                let _ = GetOverlappedResult(self.dir, &raw const *self.overlapped, &raw mut bytes, true);
            }
            let _ = CloseHandle(self.event);
            let _ = CloseHandle(self.dir);
        }
        self.target.watched.store(false, Ordering::Relaxed);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::time::Instant;

    fn wait_for(flag: &AtomicBool, ms: u64) -> bool {
        let until = Instant::now() + Duration::from_millis(ms);
        while Instant::now() < until && !flag.load(Ordering::Relaxed) {
            thread::sleep(Duration::from_millis(20));
        }
        flag.load(Ordering::Relaxed)
    }

    #[test]
    fn reads_the_notifications() {
        // Dos FILE_NOTIFY_INFORMATION seguidos: «a.txt» añadido y «dir\b» quitado (UTF-16, alineados a 4)
        let record = |action: u32, name: &str, last: bool| {
            let units: Vec<u8> = name.encode_utf16().flat_map(u16::to_le_bytes).collect();
            let size = (12 + units.len()).next_multiple_of(4);
            let mut out = Vec::new();
            out.extend((if last { 0 } else { size as u32 }).to_le_bytes());
            out.extend(action.to_le_bytes());
            out.extend((units.len() as u32).to_le_bytes());
            out.extend(units);
            out.resize(size, 0);
            out
        };
        let mut data = record(1, "a.txt", false);
        data.extend(record(2, r"dir\b", true));
        let got: Vec<(u32, String)> = notifications(&data).collect();
        assert_eq!(got, [(1, "a.txt".to_string()), (2, r"dir\b".to_string())]);
        // Un lote cortado no se sale del búfer
        assert_eq!(notifications(&data[..20]).count(), 0);
    }

    #[test]
    fn marks_only_what_the_index_would_see() {
        let root = std::env::temp_dir().join(format!("my-dock-watch-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(root.join("node_modules")).unwrap();
        fs::create_dir_all(root.join("Otra/Sub")).unwrap();
        let dirty = Arc::new(AtomicBool::new(false));
        let watched = Arc::new(AtomicBool::new(false));
        let target = Target { path: root.clone(), drive: false, exclude: vec!["otra".into()], dirty: Arc::clone(&dirty), watched: Arc::clone(&watched) };
        let watcher = Watcher::start(vec![target]);
        assert!(watched.load(Ordering::Relaxed));
        // Ni lo de node_modules, ni lo de otra raíz, ni una descarga a medias
        fs::write(root.join("node_modules/x.js"), "x").unwrap();
        fs::write(root.join("Otra/Sub/y.txt"), "y").unwrap();
        fs::write(root.join("informe.pdf.crdownload"), "z").unwrap();
        assert!(!wait_for(&dirty, 600));
        // Un archivo de verdad, sí
        fs::write(root.join("nota.txt"), "n").unwrap();
        assert!(wait_for(&dirty, 3000));
        drop(watcher);
        assert!(!watched.load(Ordering::Relaxed));
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn a_missing_folder_is_not_watched() {
        let watched = Arc::new(AtomicBool::new(false));
        let target = Target {
            path: PathBuf::from(r"C:\no\existe\my-dock"),
            drive: false,
            exclude: Vec::new(),
            dirty: Arc::default(),
            watched: Arc::clone(&watched),
        };
        let _watcher = Watcher::start(vec![target]);
        assert!(!watched.load(Ordering::Relaxed));
    }

    #[test]
    fn finds_the_system_drive() {
        let drives = drives(&mut HashMap::new());
        let system = std::env::var("SystemDrive").unwrap().chars().next().unwrap().to_ascii_uppercase();
        let found = drives.iter().find(|d| d.letter == system).expect("el disco de Windows");
        assert_eq!(found.kind, DriveKind::System);
        assert!(found.size.is_some_and(|s| s > 0));
    }
}
