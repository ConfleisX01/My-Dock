//! Los programas que más trabajan ahora: la CPU de cada uno entre dos vistazos y su memoria, juntos
//! por programa (las diez pestañas de un navegador cuentan como uno). Para el salvapantallas (lo
//! que sigue corriendo mientras no estás: una descarga, una compilación, una grabación) y para la
//! API de la IA local (ai_api.rs).
//!
//! Un vistazo recorre la lista de procesos (ToolHelp) y lee de cada uno su tiempo de CPU y su
//! memoria (unos milisegundos). Con el anterior de hace poco, la CPU es lo que usó desde entonces;
//! si no hay uno reciente, se toman dos seguidos. El nombre, el de la descripción del ejecutable
//! («Google Chrome» en vez de chrome.exe), se guarda para no leerlo cada vez.

use crate::game_mode::file_description;
use serde_json::{Value, json};
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::Mutex;
use std::time::{Duration, Instant};
use windows::Win32::Foundation::{CloseHandle, FILETIME, HANDLE};
use windows::Win32::System::Diagnostics::ToolHelp::{CreateToolhelp32Snapshot, PROCESSENTRY32W, Process32FirstW, Process32NextW, TH32CS_SNAPPROCESS};
use windows::Win32::System::Threading::{GetProcessTimes, OpenProcess, PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION, QueryFullProcessImageNameW};
use windows::core::PWSTR;

/// Un vistazo anterior más viejo que esto no vale: se toman dos seguidos
const FRESH: Duration = Duration::from_secs(20);
/// Entre los dos vistazos seguidos
const GAP: Duration = Duration::from_millis(450);

/// Lo que no es un programa tuyo (el núcleo, la memoria comprimida) o lo que siempre está y no
/// dice nada (el del propio dock y sus páginas, el compositor de ventanas)
const SKIP: [&str; 13] = [
    "[system process]",
    "system",
    "registry",
    "memory compression",
    "secure system",
    "idle",
    "smss.exe",
    "csrss.exe",
    "wininit.exe",
    "winlogon.exe",
    "dwm.exe",
    "msedgewebview2.exe",
    "fontdrvhost.exe",
];

// GetProcessMemoryInfo, sin la característica ProcessStatus del crate windows
#[repr(C)]
#[derive(Default)]
struct MemoryCounters {
    cb: u32,
    page_fault_count: u32,
    peak_working_set_size: usize,
    working_set_size: usize,
    quota_peak_paged_pool_usage: usize,
    quota_paged_pool_usage: usize,
    quota_peak_non_paged_pool_usage: usize,
    quota_non_paged_pool_usage: usize,
    pagefile_usage: usize,
    peak_pagefile_usage: usize,
}

#[link(name = "kernel32", kind = "raw-dylib")]
unsafe extern "system" {
    fn K32GetProcessMemoryInfo(process: HANDLE, counters: *mut MemoryCounters, cb: u32) -> i32;
}

/// Un proceso en un vistazo
#[derive(Clone, Debug)]
struct Proc {
    pid: u32,
    exe: String,
    /// Cuándo nació (100 ns): con el pid, para no confundirlo con otro que reutilizó el pid
    born: u64,
    /// Tiempo de CPU usado desde que nació (100 ns)
    cpu: u64,
    /// Memoria en uso (working set, bytes)
    memory: u64,
}

struct Sample {
    at: Instant,
    procs: Vec<Proc>,
}

/// Un programa en la lista: su nombre, cuánta CPU usa (%, de toda la máquina), su memoria (MB) y
/// cuántos procesos lo forman
#[derive(Clone, Debug, PartialEq)]
pub struct Busy {
    pub name: String,
    pub exe: String,
    pub cpu: f64,
    pub memory_mb: u64,
    pub count: usize,
}

impl Busy {
    pub fn to_json(&self) -> Value {
        json!({ "name": self.name, "exe": self.exe, "cpu": self.cpu, "memoryMb": self.memory_mb, "processes": self.count })
    }
}

#[derive(Default)]
pub struct Processes {
    last: Mutex<Option<Sample>>,
    /// El nombre de cada ejecutable (en minúsculas), ya leído
    names: Mutex<HashMap<String, String>>,
}

fn ticks(t: FILETIME) -> u64 {
    (u64::from(t.dwHighDateTime) << 32) | u64::from(t.dwLowDateTime)
}

/// Lo que se puede leer de un proceso sin permisos de administrador (los del sistema, no)
fn read(pid: u32) -> Option<(u64, u64, u64)> {
    let handle = unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) }.ok()?;
    let (mut created, mut exited, mut kernel, mut user) = (FILETIME::default(), FILETIME::default(), FILETIME::default(), FILETIME::default());
    let times = unsafe { GetProcessTimes(handle, &mut created, &mut exited, &mut kernel, &mut user) }.is_ok();
    let mut counters = MemoryCounters { cb: size_of::<MemoryCounters>() as u32, ..Default::default() };
    let memory = unsafe { K32GetProcessMemoryInfo(handle, &mut counters, counters.cb) } != 0;
    let _ = unsafe { CloseHandle(handle) };
    times.then(|| (ticks(created), ticks(kernel) + ticks(user), if memory { counters.working_set_size as u64 } else { 0 }))
}

fn exe_path(pid: u32) -> Option<PathBuf> {
    let handle = unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) }.ok()?;
    let mut buf = [0u16; 1024];
    let mut len = buf.len() as u32;
    let ok = unsafe { QueryFullProcessImageNameW(handle, PROCESS_NAME_WIN32, PWSTR(buf.as_mut_ptr()), &mut len) }.is_ok();
    let _ = unsafe { CloseHandle(handle) };
    ok.then(|| PathBuf::from(String::from_utf16_lossy(&buf[..len as usize])))
}

fn snapshot(own_pid: u32) -> Vec<Proc> {
    let Ok(handle) = (unsafe { CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) }) else { return Vec::new() };
    let mut list = Vec::new();
    let mut entry = PROCESSENTRY32W { dwSize: size_of::<PROCESSENTRY32W>() as u32, ..Default::default() };
    let mut more = unsafe { Process32FirstW(handle, &mut entry) }.is_ok();
    while more {
        let len = entry.szExeFile.iter().position(|&c| c == 0).unwrap_or(entry.szExeFile.len());
        let exe = String::from_utf16_lossy(&entry.szExeFile[..len]);
        let pid = entry.th32ProcessID;
        if pid != 0 && pid != own_pid && !SKIP.contains(&exe.to_lowercase().as_str()) {
            if let Some((born, cpu, memory)) = read(pid) {
                list.push(Proc { pid, exe, born, cpu, memory });
            }
        }
        more = unsafe { Process32NextW(handle, &mut entry) }.is_ok();
    }
    let _ = unsafe { CloseHandle(handle) };
    list
}

/// «chrome.exe» → «Chrome» (si el ejecutable no dice cómo se llama)
fn plain_name(exe: &str) -> String {
    let stem = exe.strip_suffix(".exe").or_else(|| exe.strip_suffix(".EXE")).unwrap_or(exe);
    let mut chars = stem.chars();
    match chars.next() {
        Some(first) => first.to_uppercase().chain(chars).collect(),
        None => exe.to_owned(),
    }
}

/// Lo que usó cada programa entre dos vistazos, del que más al que menos. `elapsed`: el tiempo
/// entre ellos; `cpus`: los procesadores (el 100 % es la máquina entera)
fn busiest(before: &[Proc], now: &[Proc], elapsed: Duration, cpus: usize) -> Vec<(String, f64, u64, usize, u32)> {
    let previous: HashMap<(u32, u64), u64> = before.iter().map(|p| ((p.pid, p.born), p.cpu)).collect();
    let window = elapsed.as_nanos() as f64 / 100.0 * cpus.max(1) as f64;
    // Por ejecutable: CPU, memoria, procesos y el pid del que más trabaja (para leer su nombre)
    let mut groups: HashMap<String, (String, f64, u64, usize, (u64, u32))> = HashMap::new();
    for p in now {
        // Uno que acaba de nacer: todo lo que usó es de ahora
        let used = p.cpu.saturating_sub(previous.get(&(p.pid, p.born)).copied().unwrap_or(if before.is_empty() { p.cpu } else { 0 }));
        let entry = groups.entry(p.exe.to_lowercase()).or_insert_with(|| (p.exe.clone(), 0.0, 0, 0, (0, p.pid)));
        entry.1 += if window > 0.0 { used as f64 / window * 100.0 } else { 0.0 };
        entry.2 += p.memory;
        entry.3 += 1;
        if used >= entry.4.0 {
            entry.4 = (used, p.pid);
        }
    }
    let mut list: Vec<_> = groups.into_values().map(|(exe, cpu, memory, count, (_, pid))| (exe, cpu.min(100.0), memory, count, pid)).collect();
    list.sort_by(|a, b| b.1.total_cmp(&a.1).then(b.2.cmp(&a.2)));
    list
}

impl Processes {
    /// Los `limit` programas que más CPU usan ahora (con al menos `min_cpu` %). Bloquea un momento
    /// si no hay un vistazo reciente: fuera del hilo principal
    pub fn top(&self, limit: usize, min_cpu: f64) -> Vec<Busy> {
        let own = std::process::id();
        let cpus = std::thread::available_parallelism().map_or(1, |n| n.get());
        let previous = {
            let mut last = self.last.lock().unwrap();
            match last.take() {
                Some(sample) if sample.at.elapsed() < FRESH => sample,
                _ => {
                    let first = Sample { at: Instant::now(), procs: snapshot(own) };
                    std::thread::sleep(GAP);
                    first
                }
            }
        };
        let now = Sample { at: Instant::now(), procs: snapshot(own) };
        let list = busiest(&previous.procs, &now.procs, now.at.duration_since(previous.at), cpus);
        *self.last.lock().unwrap() = Some(now);

        list.into_iter()
            .filter(|(_, cpu, ..)| *cpu >= min_cpu)
            .take(limit)
            .map(|(exe, cpu, memory, count, pid)| Busy {
                name: self.name_of(&exe, pid),
                exe,
                cpu: (cpu * 10.0).round() / 10.0,
                memory_mb: memory / (1024 * 1024),
                count,
            })
            .collect()
    }

    /// El nombre con que se presenta el programa (la descripción de su ejecutable)
    fn name_of(&self, exe: &str, pid: u32) -> String {
        let key = exe.to_lowercase();
        if let Some(name) = self.names.lock().unwrap().get(&key) {
            return name.clone();
        }
        let name = exe_path(pid)
            .and_then(|path| file_description(&path))
            .filter(|d| !d.is_empty() && d.chars().count() <= 60)
            .unwrap_or_else(|| plain_name(exe));
        self.names.lock().unwrap().insert(key, name.clone());
        name
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn proc(pid: u32, exe: &str, cpu: u64, memory: u64) -> Proc {
        Proc { pid, exe: exe.into(), born: 1, cpu, memory }
    }

    #[test]
    fn groups_by_program_and_measures_the_gap() {
        let before = [proc(1, "chrome.exe", 1_000, 0), proc(2, "chrome.exe", 5_000, 0), proc(3, "code.exe", 0, 0)];
        // En 1 s con 2 procesadores caben 2e7 unidades de 100 ns: 1e7 es el 50 %
        let now = [proc(1, "chrome.exe", 1_000 + 2_000_000, 100 << 20), proc(2, "chrome.exe", 5_000 + 2_000_000, 50 << 20), proc(3, "code.exe", 10_000_000, 10 << 20)];
        let list = busiest(&before, &now, Duration::from_secs(1), 2);
        assert_eq!(list[0].0, "code.exe");
        assert!((list[0].1 - 50.0).abs() < 1e-9);
        assert_eq!(list[1].0, "chrome.exe");
        assert!((list[1].1 - 20.0).abs() < 1e-9);
        assert_eq!((list[1].2, list[1].3), (150 << 20, 2));
    }

    #[test]
    fn a_reused_pid_is_another_process() {
        let before = [Proc { pid: 7, exe: "a.exe".into(), born: 1, cpu: 9_000_000, memory: 0 }];
        // El pid 7 ahora es otro (nació después): todo lo suyo cuenta como nuevo, sin restar el de antes
        let now = [Proc { pid: 7, exe: "b.exe".into(), born: 2, cpu: 1_000_000, memory: 0 }];
        let list = busiest(&before, &now, Duration::from_secs(1), 1);
        assert_eq!(list[0].0, "b.exe");
        assert!((list[0].1 - 10.0).abs() < 1e-9);
    }

    #[test]
    fn names_without_description() {
        assert_eq!(plain_name("obs64.exe"), "Obs64");
        assert_eq!(plain_name("Code.EXE"), "Code");
        assert_eq!(plain_name("x"), "X");
    }

    /// Solo lee: la lista de verdad, sin nombres ni rutas en la salida
    #[test]
    #[ignore]
    fn reads_the_real_processes() {
        let processes = Processes::default();
        let started = Instant::now();
        let top = processes.top(8, 0.0);
        println!("{} programas en {:?}", top.len(), started.elapsed());
        assert!(!top.is_empty());
        let started = Instant::now();
        let again = processes.top(8, 0.0);
        println!("otra vez (con el vistazo de antes) en {:?}; con memoria: {}", started.elapsed(), again.iter().filter(|b| b.memory_mb > 0).count());
    }
}
