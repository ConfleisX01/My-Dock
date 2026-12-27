//! Prioridad del dock mientras juegas.
//!
//! El dock nunca toma el foco (WS_EX_NOACTIVATE): mientras usas una píldora, la ventana activa
//! sigue siendo el juego, y Windows le da preferencia en la CPU y en la GPU a la app activa. Con el
//! juego usando la GPU a fondo, lo que dibuja WebView2 (en sus propios procesos, msedgewebview2.exe)
//! espera su turno en cada fotograma y las píldoras van lentas aunque sobren recursos en el
//! Administrador de tareas. Durante la partida, el dock y sus procesos de WebView2 suben a prioridad
//! «por encima de lo normal» en la CPU y «alta» en la GPU; al terminar vuelven a como estaban.
//! Sin ser administrador, Windows deja subir la de la GPU hasta alta; tiempo real no se usa: puede
//! colgar el driver y quitarle demasiado al juego.
//!
//! Los procesos de WebView2 se buscan como descendientes del dock (el navegador es hijo suyo; el de
//! la GPU y los de las páginas, del navegador), comprobando que cada uno nació después que su padre
//! (el pid de un proceso que ya terminó se reutiliza). Se repasan cada 30 s: WebView2 puede crear
//! procesos nuevos (otra ventana, el de la GPU si se reinicia) o cambiar la prioridad de los suyos.

use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use windows::Win32::Foundation::{CloseHandle, FILETIME, HANDLE};
use windows::Win32::System::Diagnostics::ToolHelp::{CreateToolhelp32Snapshot, PROCESSENTRY32W, Process32FirstW, Process32NextW, TH32CS_SNAPPROCESS};
use windows::Win32::System::Threading::{
    ABOVE_NORMAL_PRIORITY_CLASS, BELOW_NORMAL_PRIORITY_CLASS, GetPriorityClass, GetProcessTimes, IDLE_PRIORITY_CLASS, NORMAL_PRIORITY_CLASS, OpenProcess,
    PROCESS_CREATION_FLAGS, PROCESS_QUERY_LIMITED_INFORMATION, PROCESS_SET_INFORMATION, SetPriorityClass,
};

/// Cada cuánto se repasan los procesos durante la partida
const REFRESH: Duration = Duration::from_secs(30);
const WEBVIEW_EXE: &str = "msedgewebview2.exe";

// Clases de prioridad de la GPU (D3DKMT_SCHEDULINGPRIORITYCLASS)
const GPU_NORMAL: i32 = 2;
const GPU_HIGH: i32 = 4;

// No están en el crate windows sin las cabeceras del kit de drivers; gdi32.dll las exporta
#[link(name = "gdi32", kind = "raw-dylib")]
unsafe extern "system" {
    fn D3DKMTGetProcessSchedulingPriorityClass(process: HANDLE, priority: *mut i32) -> i32;
    fn D3DKMTSetProcessSchedulingPriorityClass(process: HANDLE, priority: i32) -> i32;
}

/// Cómo estaba un proceso antes de subirlo, para dejarlo igual al terminar
#[derive(Clone, Copy, Debug)]
struct Before {
    cpu: PROCESS_CREATION_FLAGS,
    gpu: i32,
}

#[derive(Default)]
struct State {
    active: bool,
    raised: HashMap<u32, Before>,
}

pub struct Priority {
    own_pid: u32,
    state: Mutex<State>,
    /// Cambia al subir o bajar: el hilo que repasa los procesos se para si ya no es el de ahora
    epoch: Arc<AtomicU64>,
}

impl Priority {
    pub fn new() -> Arc<Self> {
        Arc::new(Self { own_pid: std::process::id(), state: Mutex::default(), epoch: Arc::new(AtomicU64::new(0)) })
    }

    /// Sube la prioridad (`true`) o la deja como estaba; repetir lo mismo no hace nada
    pub fn set(self: &Arc<Self>, active: bool) {
        let mut state = self.state.lock().unwrap();
        if state.active == active {
            return;
        }
        state.active = active;
        let epoch = self.epoch.fetch_add(1, Ordering::SeqCst) + 1;

        if !active {
            let raised = std::mem::take(&mut state.raised);
            let count = raised.len();
            for (pid, before) in raised {
                restore(pid, before);
            }
            println!("[prioridad] vuelve a la normal ({count} procesos)");
            return;
        }

        self.raise_all(&mut state);
        println!("[prioridad] alta mientras juegas: el dock y {} procesos de WebView2", state.raised.len().saturating_sub(1));
        drop(state);

        let me = Arc::clone(self);
        std::thread::spawn(move || {
            loop {
                std::thread::sleep(REFRESH);
                if me.epoch.load(Ordering::SeqCst) != epoch {
                    return;
                }
                let mut state = me.state.lock().unwrap();
                if !state.active || me.epoch.load(Ordering::SeqCst) != epoch {
                    return;
                }
                me.raise_all(&mut state);
            }
        });
    }

    /// El dock y sus procesos de WebView2 de ahora; los que ya no están se olvidan
    fn raise_all(&self, state: &mut State) {
        let mut pids = webview_processes(self.own_pid);
        pids.push(self.own_pid);
        state.raised.retain(|pid, _| pids.contains(pid));
        for pid in pids {
            // Lo de antes solo la primera vez: después ya sería lo que puso el dock
            if let Some(before) = raise(pid) {
                state.raised.entry(pid).or_insert(before);
            }
        }
    }
}

/// Un proceso abierto para cambiar su prioridad
struct Process(HANDLE);

impl Process {
    fn open(pid: u32) -> Option<Self> {
        unsafe { OpenProcess(PROCESS_SET_INFORMATION | PROCESS_QUERY_LIMITED_INFORMATION, false, pid) }.ok().map(Self)
    }

    fn cpu(&self) -> PROCESS_CREATION_FLAGS {
        PROCESS_CREATION_FLAGS(unsafe { GetPriorityClass(self.0) })
    }

    fn gpu(&self) -> i32 {
        let mut class = GPU_NORMAL;
        if unsafe { D3DKMTGetProcessSchedulingPriorityClass(self.0, &mut class) } != 0 {
            return GPU_NORMAL;
        }
        class
    }
}

impl Drop for Process {
    fn drop(&mut self) {
        let _ = unsafe { CloseHandle(self.0) };
    }
}

/// Sube un proceso; devuelve cómo estaba (None si no se pudo tocar). Lo que ya va más alto se queda
fn raise(pid: u32) -> Option<Before> {
    let process = Process::open(pid)?;
    let before = Before { cpu: process.cpu(), gpu: process.gpu() };
    let low = [IDLE_PRIORITY_CLASS, BELOW_NORMAL_PRIORITY_CLASS, NORMAL_PRIORITY_CLASS].contains(&before.cpu);
    let cpu = low && unsafe { SetPriorityClass(process.0, ABOVE_NORMAL_PRIORITY_CLASS) }.is_ok();
    let gpu = before.gpu < GPU_HIGH && unsafe { D3DKMTSetProcessSchedulingPriorityClass(process.0, GPU_HIGH) } == 0;
    (cpu || gpu || !low).then_some(before)
}

/// Lo deja como estaba (si el proceso sigue ahí)
fn restore(pid: u32, before: Before) {
    let Some(process) = Process::open(pid) else { return };
    if process.cpu() == ABOVE_NORMAL_PRIORITY_CLASS && before.cpu != ABOVE_NORMAL_PRIORITY_CLASS {
        let _ = unsafe { SetPriorityClass(process.0, before.cpu) };
    }
    if process.gpu() == GPU_HIGH && before.gpu != GPU_HIGH {
        let _ = unsafe { D3DKMTSetProcessSchedulingPriorityClass(process.0, before.gpu) };
    }
}

/// Un proceso de la lista del sistema
#[derive(Clone, Copy, Debug)]
struct Entry {
    pid: u32,
    parent: u32,
    webview: bool,
}

/// Los procesos de WebView2 que cuelgan del dock
fn webview_processes(root: u32) -> Vec<u32> {
    let entries = snapshot();
    descendants(&entries, root, created_at)
}

fn snapshot() -> Vec<Entry> {
    let Ok(handle) = (unsafe { CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) }) else { return Vec::new() };
    let mut entries = Vec::new();
    let mut entry = PROCESSENTRY32W { dwSize: size_of::<PROCESSENTRY32W>() as u32, ..Default::default() };
    let mut more = unsafe { Process32FirstW(handle, &mut entry) }.is_ok();
    while more {
        let len = entry.szExeFile.iter().position(|&c| c == 0).unwrap_or(entry.szExeFile.len());
        let name = String::from_utf16_lossy(&entry.szExeFile[..len]);
        entries.push(Entry { pid: entry.th32ProcessID, parent: entry.th32ParentProcessID, webview: name.eq_ignore_ascii_case(WEBVIEW_EXE) });
        more = unsafe { Process32NextW(handle, &mut entry) }.is_ok();
    }
    let _ = unsafe { CloseHandle(handle) };
    entries
}

/// Hora de creación de un proceso (en intervalos de 100 ns), para saber si de verdad es hijo de otro
fn created_at(pid: u32) -> Option<u64> {
    let handle = unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) }.ok()?;
    let (mut created, mut exited, mut kernel, mut user) = (FILETIME::default(), FILETIME::default(), FILETIME::default(), FILETIME::default());
    let ok = unsafe { GetProcessTimes(handle, &mut created, &mut exited, &mut kernel, &mut user) }.is_ok();
    let _ = unsafe { CloseHandle(handle) };
    ok.then(|| (u64::from(created.dwHighDateTime) << 32) | u64::from(created.dwLowDateTime))
}

/// Los de WebView2 que descienden de `root`: hijos suyos y, de ellos, sus hijos. Un hijo tiene que
/// haber nacido después que su padre: si no, su «padre» es un proceso que ya terminó y dejó el pid
fn descendants(entries: &[Entry], root: u32, created: impl Fn(u32) -> Option<u64>) -> Vec<u32> {
    let mut found: Vec<u32> = Vec::new();
    let mut pending = vec![(root, created(root))];
    while let Some((parent, parent_born)) = pending.pop() {
        for e in entries.iter().filter(|e| e.parent == parent && e.webview && e.pid != root) {
            if found.contains(&e.pid) {
                continue;
            }
            let born = created(e.pid);
            let after = matches!((parent_born, born), (Some(p), Some(c)) if c >= p);
            if after {
                found.push(e.pid);
                pending.push((e.pid, born));
            }
        }
    }
    found
}

#[cfg(test)]
mod tests {
    use super::*;

    fn entry(pid: u32, parent: u32, webview: bool) -> Entry {
        Entry { pid, parent, webview }
    }

    #[test]
    fn finds_the_webview_tree() {
        // 10 = el dock; 20 = su WebView2 (navegador) y 21, 22 sus hijos; 30 = el helper (no es WebView2);
        // 40 = un WebView2 de otra app; 50 = uno cuyo «padre» 10 es más nuevo que él (pid reutilizado)
        let entries = [entry(10, 1, false), entry(20, 10, true), entry(21, 20, true), entry(22, 20, true), entry(30, 10, false), entry(40, 99, true), entry(50, 10, true)];
        let born = |pid: u32| Some(match pid {
            10 => 100,
            50 => 50,
            other => 100 + u64::from(other),
        });
        let mut found = descendants(&entries, 10, born);
        found.sort_unstable();
        assert_eq!(found, vec![20, 21, 22]);
        // Sin poder leer cuándo nació, no se toca
        assert!(descendants(&entries, 10, |_| None).is_empty());
    }

    /// Con el propio proceso de la prueba: sube y vuelve a como estaba
    #[test]
    fn raises_and_restores_own_process() {
        let pid = std::process::id();
        let process = Process::open(pid).unwrap();
        let before = raise(pid).expect("se puede subir el propio proceso");
        assert_eq!(process.cpu(), ABOVE_NORMAL_PRIORITY_CLASS);
        assert_eq!(process.gpu(), GPU_HIGH);
        restore(pid, before);
        assert_eq!(process.cpu(), before.cpu);
        assert_eq!(process.gpu(), before.gpu);
    }
}
