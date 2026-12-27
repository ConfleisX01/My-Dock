//! Modo juego: detecta cuándo empiezas y terminas de jugar.
//!
//! Empieza cuando la ventana activa (módulo "window" del helper) es de un juego instalado de
//! Steam, Epic o GOG: su ejecutable está dentro de la carpeta del juego (games.rs). Si la UI lo
//! pide, también cuenta cualquier otra app en pantalla completa, salvo navegadores, reproductores
//! y similares. Termina cuando ese proceso se cierra o lleva IDLE_END sin ser la ventana activa
//! (un juego que se queda en segundo plano, o una herramienta de Steam que vive en la bandeja,
//! como Wallpaper Engine). Salir un momento con Alt+Tab no corta la partida.
//!
//! Qué hacer al empezar y al terminar (No molestar, la luz, el resumen) lo decide la UI con el
//! evento dock:game-mode. La prioridad del dock durante la partida (priority.rs), aquí.

use crate::games::Games;
use crate::helper::Helper;
use crate::priority::Priority;
use serde::Deserialize;
use serde_json::{Value, json};
use std::ffi::c_void;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use windows::Win32::Foundation::{CloseHandle, FILETIME, HANDLE, WAIT_OBJECT_0, WAIT_TIMEOUT};
use windows::Win32::Storage::FileSystem::{GetFileVersionInfoSizeW, GetFileVersionInfoW, VerQueryValueW};
use windows::Win32::System::Threading::{
    GetProcessTimes, OpenProcess, PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION, PROCESS_SYNCHRONIZE,
    QueryFullProcessImageNameW, WaitForSingleObject,
};
use windows::core::{HSTRING, PWSTR};

/// Tiempo sin ser la ventana activa tras el que la partida se da por terminada
const IDLE_END: Duration = Duration::from_secs(10 * 60);
/// Cada cuánto se mira si lleva demasiado en segundo plano
const IDLE_CHECK: Duration = Duration::from_secs(30);
/// Si el proceso empezó hace menos que esto, la partida cuenta desde que se abrió (la pantalla
/// de carga también es jugar); si no, desde que se detectó
const RECENT_START: Duration = Duration::from_secs(3 * 60);

/// Apps que se ponen en pantalla completa sin ser juegos (en minúsculas)
const NOT_GAMES: [&str; 24] = [
    "chrome.exe", "msedge.exe", "firefox.exe", "opera.exe", "opera_gx.exe", "brave.exe", "vivaldi.exe", "arc.exe",
    "vlc.exe", "mpv.exe", "mpc-hc64.exe", "mpc-be64.exe", "potplayermini64.exe", "wmplayer.exe", "video.ui.exe",
    "applicationframehost.exe", "powerpnt.exe", "ms-teams.exe", "zoom.exe", "obs64.exe", "explorer.exe",
    "spotify.exe", "netflix.exe", "photos.exe",
];

/// Ajustes que manda la UI (Configuración › Concentración › Modo juego)
#[derive(Clone, Debug, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Config {
    pub enabled: bool,
    /// Cualquier app en pantalla completa cuenta como juego
    pub fullscreen: bool,
    /// Ids que no cuentan: "steam:431960" o, para apps en pantalla completa, "exe:<nombre>.exe"
    pub excluded: Vec<String>,
    /// Más prioridad para el dock durante la partida (priority.rs)
    pub boost: bool,
}

impl Default for Config {
    fn default() -> Self {
        Self { enabled: false, fullscreen: false, excluded: Vec::new(), boost: true }
    }
}

struct Session {
    id: u64,
    pid: u32,
    game: Value,
    started_at: u64,
    /// Creación del proceso: con el pid, identifica la partida si el dock se reinicia
    process_started_at: u64,
    /// Desde cuándo no es la ventana activa (ms)
    left_at: Option<u64>,
}

impl Session {
    fn game_id(&self) -> &str {
        self.game["id"].as_str().unwrap_or_default()
    }

    fn json(&self, ended: Option<(u64, &str)>) -> Value {
        let mut value = json!({
            "active": ended.is_none(),
            "pid": self.pid,
            "game": self.game,
            "startedAt": self.started_at,
            "processStartedAt": self.process_started_at,
        });
        if let Some((at, reason)) = ended {
            value["endedAt"] = json!(at);
            value["reason"] = json!(reason);
        }
        value
    }
}

#[derive(Default)]
struct Inner {
    config: Config,
    session: Option<Session>,
    next_id: u64,
    /// Última ventana activa (pid, pantalla completa)
    foreground: Option<(u32, bool)>,
    /// La última que se comprobó, para no repetir
    checked: Option<(u32, bool)>,
}

pub struct GameMode {
    games: Arc<Games>,
    own_pid: u32,
    priority: Arc<Priority>,
    inner: Mutex<Inner>,
    emit: Box<dyn Fn(&Value) + Send + Sync>,
}

/// Se suscribe al módulo "window" del helper; hay que llamarlo antes de `helper.start()`
pub fn start(helper: &Arc<Helper>, games: Arc<Games>, emit: impl Fn(&Value) + Send + Sync + 'static) -> Arc<GameMode> {
    let mode = Arc::new(GameMode { games, own_pid: std::process::id(), priority: Priority::new(), inner: Mutex::default(), emit: Box::new(emit) });
    let m = Arc::clone(&mode);
    helper.on("window", move |msg| {
        if msg["type"] != "foreground" {
            return;
        }
        let window = &msg["window"];
        let pid = window["pid"].as_u64().and_then(|p| u32::try_from(p).ok()).unwrap_or(0);
        let minimized = window["minimized"].as_bool().unwrap_or(false);
        // Nada activo o minimizada: cuenta como haber salido del juego
        let pid = if minimized { 0 } else { pid };
        m.on_foreground(pid, window["fullscreen"].as_bool().unwrap_or(false));
    });
    mode
}

fn now_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_millis() as u64)
}

impl GameMode {
    pub fn configure(self: &Arc<Self>, config: Config) -> Value {
        let mut inner = self.inner.lock().unwrap();
        if inner.config == config {
            return Self::state_of(&inner);
        }
        inner.config = config;
        inner.checked = None; // con otros ajustes la misma ventana puede contar o no

        // Apagado, o "no es un juego" a mitad de partida: termina sin más
        let cancel = inner.session.as_ref().is_some_and(|s| !inner.config.enabled || inner.config.excluded.iter().any(|e| e == s.game_id()));
        if cancel {
            let session = inner.session.take().unwrap();
            println!("[modo juego] cancelada: {}", session.game["name"].as_str().unwrap_or("?"));
            (self.emit)(&session.json(Some((now_ms(), "cancelled"))));
        }

        self.sync_priority(&inner);
        let state = Self::state_of(&inner);
        let foreground = inner.foreground;
        drop(inner);
        if let Some((pid, fullscreen)) = foreground {
            self.on_foreground(pid, fullscreen);
        }
        state
    }

    pub fn state(&self) -> Value {
        Self::state_of(&self.inner.lock().unwrap())
    }

    /// Prioridad alta mientras haya partida (si está activado); con el bloqueo puesto, para que dos
    /// cambios seguidos no se apliquen al revés
    fn sync_priority(&self, inner: &Inner) {
        self.priority.set(inner.session.is_some() && inner.config.enabled && inner.config.boost);
    }

    fn state_of(inner: &Inner) -> Value {
        inner.session.as_ref().map_or_else(|| json!({ "active": false }), |s| s.json(None))
    }

    fn on_foreground(self: &Arc<Self>, pid: u32, fullscreen: bool) {
        let mut inner = self.inner.lock().unwrap();
        inner.foreground = Some((pid, fullscreen));

        if let Some(session) = inner.session.as_mut() {
            // Vuelve al juego o sale de él (el propio dock no cuenta: es pasar por una píldora)
            if pid == session.pid {
                session.left_at = None;
            } else if pid != self.own_pid && session.left_at.is_none() {
                session.left_at = Some(now_ms());
            }
            return;
        }

        if pid == 0 || pid == self.own_pid || !inner.config.enabled || inner.checked == Some((pid, fullscreen)) {
            return;
        }
        inner.checked = Some((pid, fullscreen));
        let config = inner.config.clone();
        drop(inner);

        let mode = Arc::clone(self);
        tauri::async_runtime::spawn(async move { mode.check(pid, fullscreen, config).await });
    }

    /// ¿Es un juego la app de `pid`? Si lo es, empieza la partida
    async fn check(self: Arc<Self>, pid: u32, fullscreen: bool, config: Config) {
        let Some(process) = Process::open(pid) else { return };
        let Some(exe) = process.exe() else { return };

        let game = match self.games.find_by_exe(&exe).await {
            Some(game) => serde_json::to_value(game).unwrap_or(Value::Null),
            None if config.fullscreen && fullscreen && is_candidate(&exe) => json!({
                "id": exe_id(&exe),
                "store": null,
                "name": app_name(&exe),
                "coverUrl": null,
                "iconUrl": self.games.exe_icon(&exe).await,
            }),
            None => return,
        };
        if config.excluded.iter().any(|e| Some(e.as_str()) == game["id"].as_str()) {
            return;
        }

        let now = now_ms();
        let process_started_at = process.started_at().unwrap_or(now);
        let recent = now.saturating_sub(process_started_at) < RECENT_START.as_millis() as u64;

        let mut inner = self.inner.lock().unwrap();
        // Mientras se comprobaba pudo empezar otra partida, cambiar los ajustes o la ventana
        if inner.session.is_some() || inner.config != config || inner.foreground.map(|(p, _)| p) != Some(pid) {
            return;
        }
        inner.next_id += 1;
        let session = Session {
            id: inner.next_id,
            pid,
            game,
            started_at: if recent { process_started_at } else { now },
            process_started_at,
            left_at: None,
        };
        println!("[modo juego] empieza: {} (pid {pid})", session.game["name"].as_str().unwrap_or("?"));
        (self.emit)(&session.json(None));
        let id = session.id;
        inner.session = Some(session);
        self.sync_priority(&inner);
        drop(inner);

        // Esperar a que se cierre o se quede en segundo plano (en un hilo: la espera bloquea)
        let mode = Arc::clone(&self);
        std::thread::spawn(move || {
            loop {
                if process.wait(IDLE_CHECK) {
                    mode.finish(id, None);
                    return;
                }
                if !mode.still_playing(id) {
                    return;
                }
            }
        });
    }

    /// Sigue la partida `id`? Si lleva IDLE_END en segundo plano, la termina y devuelve false
    fn still_playing(&self, id: u64) -> bool {
        let left_at = {
            let inner = self.inner.lock().unwrap();
            match inner.session.as_ref() {
                Some(s) if s.id == id => s.left_at,
                _ => return false, // cancelada
            }
        };
        match left_at {
            Some(at) if now_ms().saturating_sub(at) >= IDLE_END.as_millis() as u64 => {
                self.finish(id, Some(at));
                false
            }
            _ => true,
        }
    }

    /// Termina la partida `id`: al cerrarse el juego (`idle_since` None) o por inactividad (la
    /// partida acabó cuando dejó de ser la ventana activa)
    fn finish(&self, id: u64, idle_since: Option<u64>) {
        let mut inner = self.inner.lock().unwrap();
        if inner.session.as_ref().is_none_or(|s| s.id != id) {
            return;
        }
        let session = inner.session.take().unwrap();
        inner.checked = None; // la ventana activa se vuelve a comprobar (p. ej. el mismo juego relanzado)
        self.sync_priority(&inner);
        let (ended_at, reason) = match idle_since {
            Some(at) => (at, "idle"),
            // Se cerró estando en segundo plano: acabó al salir de él
            None => (session.left_at.unwrap_or_else(now_ms), "exit"),
        };
        println!("[modo juego] termina ({reason}): {}", session.game["name"].as_str().unwrap_or("?"));
        (self.emit)(&session.json(Some((ended_at, reason))));
    }
}

/// Id para excluir una app que no es de ninguna tienda
fn exe_id(exe: &Path) -> String {
    format!("exe:{}", exe.file_name().map(|n| n.to_string_lossy().to_lowercase()).unwrap_or_default())
}

/// Fuera de los juegos conocidos, ¿puede contar esta app en pantalla completa?
fn is_candidate(exe: &Path) -> bool {
    let name = exe.file_name().map(|n| n.to_string_lossy().to_lowercase()).unwrap_or_default();
    let in_windows = exe.to_string_lossy().to_lowercase().starts_with(r"c:\windows\");
    !name.is_empty() && !NOT_GAMES.contains(&name.as_str()) && !in_windows
}

/// Nombre para mostrar: la descripción del ejecutable ("ELDEN RING™") o, si no tiene, su nombre
fn app_name(exe: &Path) -> String {
    file_description(exe)
        .filter(|d| !d.trim().is_empty())
        .unwrap_or_else(|| exe.file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default())
}

pub(crate) fn file_description(exe: &Path) -> Option<String> {
    let path = HSTRING::from(exe.as_os_str());
    unsafe {
        let size = GetFileVersionInfoSizeW(&path, None);
        if size == 0 {
            return None;
        }
        let mut data = vec![0u8; size as usize];
        GetFileVersionInfoW(&path, None, size, data.as_mut_ptr().cast()).ok()?;

        // Primer idioma y página de códigos de la tabla de traducciones
        let mut ptr: *mut c_void = std::ptr::null_mut();
        let mut len = 0u32;
        if !VerQueryValueW(data.as_ptr().cast(), &HSTRING::from(r"\VarFileInfo\Translation"), &mut ptr, &mut len).as_bool() || len < 4 {
            return None;
        }
        let lang = *(ptr as *const u16);
        let codepage = *(ptr as *const u16).add(1);

        let key = HSTRING::from(format!(r"\StringFileInfo\{lang:04x}{codepage:04x}\FileDescription"));
        if !VerQueryValueW(data.as_ptr().cast(), &key, &mut ptr, &mut len).as_bool() || len == 0 {
            return None;
        }
        let text = std::slice::from_raw_parts(ptr as *const u16, len as usize);
        let end = text.iter().position(|&c| c == 0).unwrap_or(text.len());
        Some(String::from_utf16_lossy(&text[..end]).trim().to_string())
    }
}

/// Proceso abierto para leer su ruta e inicio y esperar a que termine
struct Process(HANDLE);

// El handle de un proceso se puede usar desde cualquier hilo
unsafe impl Send for Process {}

impl Process {
    fn open(pid: u32) -> Option<Self> {
        unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION | PROCESS_SYNCHRONIZE, false, pid) }.ok().map(Self)
    }

    fn exe(&self) -> Option<PathBuf> {
        let mut buf = [0u16; 1024];
        let mut len = buf.len() as u32;
        unsafe { QueryFullProcessImageNameW(self.0, PROCESS_NAME_WIN32, PWSTR(buf.as_mut_ptr()), &mut len) }.ok()?;
        Some(PathBuf::from(String::from_utf16_lossy(&buf[..len as usize])))
    }

    /// Hora de creación, en ms desde 1970
    fn started_at(&self) -> Option<u64> {
        let (mut created, mut exited, mut kernel, mut user) = (FILETIME::default(), FILETIME::default(), FILETIME::default(), FILETIME::default());
        unsafe { GetProcessTimes(self.0, &mut created, &mut exited, &mut kernel, &mut user) }.ok()?;
        let ticks = (u64::from(created.dwHighDateTime) << 32) | u64::from(created.dwLowDateTime);
        // FILETIME: intervalos de 100 ns desde 1601
        ticks.checked_sub(116_444_736_000_000_000).map(|t| t / 10_000)
    }

    /// Espera como mucho `timeout`; true si el proceso terminó (o ya no se puede esperar)
    fn wait(&self, timeout: Duration) -> bool {
        let result = unsafe { WaitForSingleObject(self.0, timeout.as_millis() as u32) };
        if result == WAIT_TIMEOUT {
            return false;
        }
        if result != WAIT_OBJECT_0 {
            eprintln!("[modo juego] no se pudo esperar al proceso: {result:?}");
        }
        true
    }
}

impl Drop for Process {
    fn drop(&mut self) {
        let _ = unsafe { CloseHandle(self.0) };
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn candidates() {
        assert!(is_candidate(Path::new(r"D:\Juegos\Minecraft\Minecraft.exe")));
        assert!(!is_candidate(Path::new(r"C:\Program Files\Google\Chrome\Application\chrome.exe")));
        assert!(!is_candidate(Path::new(r"C:\Program Files\VideoLAN\VLC\VLC.EXE")));
        assert!(!is_candidate(Path::new(r"C:\Windows\System32\mmc.exe")));
        assert_eq!(exe_id(Path::new(r"D:\Juegos\Minecraft\Minecraft.exe")), "exe:minecraft.exe");
    }

    #[test]
    fn own_process() {
        let process = Process::open(std::process::id()).expect("se puede abrir el propio proceso");
        assert_eq!(process.exe().unwrap(), std::env::current_exe().unwrap());
        let started = process.started_at().unwrap();
        assert!(started <= now_ms() && now_ms() - started < 10 * 60_000, "empezó hace poco");
        assert!(!process.wait(Duration::from_millis(10)), "sigue en marcha");
    }

    #[test]
    fn names() {
        // notepad.exe tiene descripción ("Bloc de notas" o "Notepad" según el idioma)
        let notepad = Path::new(r"C:\Windows\System32\notepad.exe");
        if notepad.exists() {
            assert!(!app_name(notepad).eq_ignore_ascii_case("notepad"), "usa la descripción del ejecutable");
        }
        assert_eq!(app_name(Path::new(r"C:\no-existe\mi-juego.exe")), "mi-juego");
    }

    /// Detecta el final de un proceso de verdad
    #[test]
    fn waits_for_exit() {
        let mut child = std::process::Command::new("cmd").args(["/c", "ping -n 2 127.0.0.1 > nul"]).spawn().unwrap();
        let process = Process::open(child.id()).unwrap();
        assert!(process.wait(Duration::from_secs(10)));
        let _ = child.wait();
    }
}
