//! Buscador del dock (src/components/search/): qué abre la tecla Windows, el índice de archivos y
//! programas (search_index.rs) y lo que se puede hacer con un resultado.
//!
//! Ajustes en search.json:
//! - winKey: Win sola, Win+S, Win+Q y los botones Inicio y Buscar de la barra propia abren el
//!   buscador del dock en vez del menú Inicio y la búsqueda de Windows (ver win_keys.rs). Ctrl+Esc
//!   y el comando «Menú Inicio de Windows» del buscador siguen abriendo el menú Inicio.
//! - folders: carpetas donde buscar archivos. Sin elegir nada (null), las de siempre de Windows.
//! - drives: discos encendidos o apagados a mano, por letra. Los demás, según su tipo: todos menos
//!   las unidades de red (recorrerlas puede ir lento).
//! - programs: también los programas de Archivos de programa que no están en el menú Inicio.
//!
//! Cada carpeta y cada disco es un árbol del índice, y se recorre de nuevo solo el que lo necesita,
//! en segundo plano y con prioridad baja (también para el disco). Los discos internos se vigilan
//! (search_watch.rs): uno se recorre si cambió algo, al abrir el buscador o cada INTERVAL. Los USB,
//! los discos externos y la red no se vigilan (no se podrían expulsar): al conectarlos, al abrir el
//! buscador si pasó STALE y cada INTERVAL. Todo, cada FULL (tamaños y fechas).

use crate::apps;
use crate::open_with;
use crate::paths;
use crate::search_index::{self, Descriptions, ExeInfo, HOME_BOOST, Index, MAX_FILES, Programs, Root, Tree, WalkRules};
use crate::search_watch::{self, Drive, DriveKind, Target, Watcher};
use regex::Regex;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::collections::{BTreeMap, HashMap};
use std::os::windows::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Condvar, LazyLock, Mutex, RwLock};
use std::thread;
use std::time::{Duration, Instant};
use windows::Win32::Storage::FileSystem::GetLogicalDrives;
use windows::Win32::System::Com::{COINIT_APARTMENTTHREADED, COINIT_DISABLE_OLE1DDE, CoInitializeEx, CoUninitialize};
use windows::Win32::System::Diagnostics::Debug::{SEM_FAILCRITICALERRORS, SetThreadErrorMode};
use windows::Win32::System::Threading::{GetCurrentThread, SetThreadPriority, THREAD_MODE_BACKGROUND_BEGIN};
use windows::Win32::UI::Input::KeyboardAndMouse::{VK_CONTROL, VK_ESCAPE};
use windows::Win32::UI::Shell::{
    ExtractIconExW, OAIF_ALLOW_REGISTRATION, OAIF_EXEC, OAIF_REGISTER_EXT, OPENASINFO, SEE_MASK_NOASYNC, SHELLEXECUTEINFOW, SHEmptyRecycleBinW,
    SHOpenWithDialog, ShellExecuteExW,
};
use windows::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;
use windows::core::{HSTRING, PCWSTR, w};

/// La primera vuelta espera a que el dock termine de arrancar
const START_DELAY: Duration = Duration::from_secs(20);
/// Cada cuánto mira el hilo del índice si toca algo
const TICK: Duration = Duration::from_secs(5);
/// Lo que no se vigila (o cambió), como mucho así de viejo
const INTERVAL: Duration = Duration::from_secs(20 * 60);
/// Todo, para los tamaños y las fechas (los cambios que se vigilan son de nombres)
const FULL: Duration = Duration::from_secs(6 * 60 * 60);
/// Al abrir el buscador: lo que no se vigila, si tiene más de esto
const STALE: Duration = Duration::from_secs(3 * 60);
/// Al abrir el buscador: lo vigilado que cambió, si tiene más de esto
const STALE_CHANGED: Duration = Duration::from_secs(30);
/// Cada cuánto se miran los discos aunque no cambien las letras (una tarjeta entra en su lector)
const PROBE: Duration = Duration::from_secs(60);
const MAX_FOLDERS: usize = 24;
const MAX_FILE_HITS: usize = 40;
const MAX_PROGRAM_HITS: usize = 12;
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

/// Páginas de Configuración de Windows: "ms-settings:display", "ms-settings:privacy-webcam"...
static SETTINGS_URI: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^ms-settings:[a-z0-9-]{1,64}$").unwrap());

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct Config {
    win_key: bool,
    programs: bool,
    /// None: las carpetas de siempre de Windows
    folders: Option<Vec<String>>,
    /// Por letra («D»): lo elegido a mano. Los que no están, según su tipo
    drives: BTreeMap<String, bool>,
}

impl Default for Config {
    fn default() -> Self {
        Self { win_key: true, programs: true, folders: None, drives: BTreeMap::new() }
    }
}

impl Config {
    /// ¿Se busca en este disco? Lo elegido o, si no, todos menos las unidades de red
    fn drive_on(&self, drive: &Drive) -> bool {
        self.drives.get(&drive.letter.to_string()).copied().unwrap_or(drive.kind != DriveKind::Network)
    }

    /// `{"D": true, "E": null}` de la UI: null vuelve a lo de siempre
    fn merge_drives(&mut self, patch: &serde_json::Map<String, Value>) {
        for (key, value) in patch {
            let letter = key.trim().trim_end_matches(['\\', ':']);
            let mut chars = letter.chars();
            let (Some(letter), None) = (chars.next(), chars.next()) else { continue };
            if !letter.is_ascii_alphabetic() {
                continue;
            }
            let letter = letter.to_ascii_uppercase().to_string();
            match value {
                Value::Bool(on) => {
                    self.drives.insert(letter, *on);
                }
                Value::Null => {
                    self.drives.remove(&letter);
                }
                _ => {}
            }
        }
    }
}

/// Una carpeta de siempre de Windows y cómo se llama en español
pub struct KnownFolder {
    pub path: PathBuf,
    pub name: &'static str,
}

/// Un sitio donde se buscan archivos: una carpeta (de siempre o elegida) o un disco entero
#[derive(Clone, Debug, PartialEq)]
struct Source {
    /// La ruta en minúsculas: lo que la identifica
    key: String,
    root: Root,
    drive: bool,
    /// En un disco interno: se vigila en vez de recorrerla cada tanto
    watch: bool,
}

/// Una fuente y su árbol
struct Slot {
    source: Source,
    tree: Option<Arc<Tree>>,
    last_scan: Option<Instant>,
    scanning: bool,
    dirty: Arc<AtomicBool>,
    watched: Arc<AtomicBool>,
}

impl Slot {
    fn new(source: Source) -> Self {
        Self { source, tree: None, last_scan: None, scanning: false, dirty: Arc::default(), watched: Arc::default() }
    }

    fn due(&self, forced: bool, opened: bool) -> bool {
        if self.scanning {
            return false;
        }
        let Some(at) = self.last_scan else { return true };
        let watched = self.watched.load(Ordering::Relaxed);
        forced || due_after(at.elapsed(), !watched || self.dirty.load(Ordering::Relaxed), watched, opened)
    }
}

/// ¿Toca recorrer de nuevo algo de esta edad? `changed`: cambió algo, o no se sabe porque no se vigila
fn due_after(age: Duration, changed: bool, watched: bool, opened: bool) -> bool {
    let stale = if watched { STALE_CHANGED } else { STALE };
    age >= FULL || (changed && (age >= INTERVAL || (opened && age >= stale)))
}

fn key_of(path: &Path) -> String {
    path.to_string_lossy().to_lowercase()
}

fn drive_key(letter: char) -> String {
    format!("{}:\\", letter.to_ascii_lowercase())
}

/// Dónde se buscan archivos: las carpetas (primero: salen con su nombre y por delante) y los discos
/// encendidos, sin repetir ninguno
fn sources(folders: Vec<Root>, drives: &[Drive], config: &Config) -> Vec<Source> {
    let kind_of = |path: &Path| {
        let letter = path.to_string_lossy().chars().next()?.to_ascii_uppercase();
        drives.iter().find(|d| d.letter == letter).map(|d| d.kind)
    };
    let mut out: Vec<Source> = Vec::new();
    for root in folders {
        let key = key_of(&root.path);
        if out.iter().any(|s| s.key == key) {
            continue;
        }
        // En la red (\\nas\fotos) no hay letra: no se vigila
        let watch = !key.starts_with(r"\\") && kind_of(&root.path).is_some_and(DriveKind::watchable);
        out.push(Source { key, root, drive: false, watch });
    }
    for drive in drives.iter().filter(|d| config.drive_on(d)) {
        let key = drive_key(drive.letter);
        if out.iter().any(|s| s.key == key) {
            continue;
        }
        let root = Root { path: PathBuf::from(format!("{}:\\", drive.letter)), name: format!("{}:", drive.letter) };
        out.push(Source { key, root, drive: true, watch: drive.kind.watchable() });
    }
    out
}

/// Las otras fuentes que quedan dentro de la `i` (se recorren aparte): su ruta en minúsculas
fn nested(sources: &[&Source], i: usize) -> Vec<String> {
    let me = &sources[i].key;
    let prefix = if me.ends_with('\\') { me.clone() } else { format!("{me}\\") };
    sources.iter().enumerate().filter(|&(j, s)| j != i && s.key.starts_with(&prefix)).map(|(_, s)| s.key.clone()).collect()
}

/// Lo que hay que vigilar: las fuentes de los discos internos, cada una sin las que tiene dentro
fn watch_targets(slots: &[Slot]) -> Vec<Target> {
    let sources: Vec<&Source> = slots.iter().map(|s| &s.source).collect();
    slots
        .iter()
        .enumerate()
        .filter(|(_, s)| s.source.watch)
        .map(|(i, s)| {
            let prefix = s.source.key.trim_end_matches('\\').len() + 1;
            Target {
                path: s.source.root.path.clone(),
                drive: s.source.drive,
                exclude: nested(&sources, i).into_iter().map(|n| n[prefix..].to_string()).collect(),
                dirty: Arc::clone(&s.dirty),
                watched: Arc::clone(&s.watched),
            }
        })
        .collect()
}

type OnSearch = Arc<dyn Fn() + Send + Sync>;

pub struct Search {
    file: PathBuf,
    known: Vec<KnownFolder>,
    program_roots: Vec<PathBuf>,
    config: Mutex<Config>,
    /// Los discos que hay (los mira el hilo del índice: preguntar puede tardar)
    drives: Mutex<Vec<Drive>>,
    slots: Mutex<Vec<Slot>>,
    programs: RwLock<Arc<Programs>>,
    /// Cuándo se leyeron los programas y de qué carpetas
    programs_at: Mutex<Option<(Instant, Vec<PathBuf>)>>,
    programs_scanning: AtomicBool,
    /// Lo que se busca: se cambia entero cuando termina de recorrerse algo
    index: RwLock<Arc<Index>>,
    descriptions: Mutex<Descriptions>,
    /// Hay que mirar ya (lo mira el hilo del índice)
    wake: (Mutex<bool>, Condvar),
    /// Se abrió el buscador: lo viejo o lo que cambió se recorre ya
    opened: AtomicBool,
    /// «Actualizar ahora»: todo
    forced: AtomicBool,
    stop: AtomicBool,
    /// Mientras la UI graba un atajo, la tecla Windows es de Windows
    suspended: AtomicBool,
    on_search: OnSearch,
    on_change: Box<dyn Fn(Value) + Send + Sync>,
}

/// Lo que solo usa el hilo del índice
#[derive(Default)]
struct Worker {
    mask: u32,
    probed: Option<Instant>,
    buses: HashMap<(char, u32), bool>,
    watcher: Option<Watcher>,
    /// Qué vigila ahora: (fuente, las que tiene dentro)
    watching: Vec<(String, Vec<String>)>,
}

/// ¿Es un .exe una app? Con ventana (no de consola) y con icono propio; su descripción, si lo es
pub(crate) fn inspect(exe: &Path) -> ExeInfo {
    let app = search_index::is_gui_exe(exe) && unsafe { ExtractIconExW(&HSTRING::from(exe.as_os_str()), -1, None, None, 0) } > 0;
    ExeInfo { app, description: if app { crate::game_mode::file_description(exe) } else { None } }
}

/// Rutas completas que la UI puede pedir: sin comillas ni saltos, de un disco o de la red
fn clean_folders(list: &[Value]) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for item in list {
        let Some(text) = item.as_str().map(|t| t.trim().trim_end_matches('\\')) else { continue };
        let text = if text.len() == 2 && text.ends_with(':') { format!("{text}\\") } else { text.to_string() };
        if !open_with::sound(&text) || out.iter().any(|f| f.eq_ignore_ascii_case(&text)) {
            continue;
        }
        out.push(text);
        if out.len() >= MAX_FOLDERS {
            break;
        }
    }
    out
}

/// Programas instalados que Windows no siempre pone en el menú Inicio
fn program_roots() -> Vec<PathBuf> {
    let mut roots: Vec<PathBuf> = ["ProgramFiles", "ProgramFiles(x86)", "ProgramW6432"]
        .into_iter()
        .filter_map(std::env::var_os)
        .map(PathBuf::from)
        .collect();
    if let Some(local) = std::env::var_os("LOCALAPPDATA") {
        roots.push(PathBuf::from(local).join("Programs"));
    }
    let mut seen = Vec::new();
    roots.retain(|r| {
        let key = r.to_string_lossy().to_lowercase();
        let fresh = !seen.contains(&key) && r.is_dir();
        seen.push(key);
        fresh
    });
    roots
}

impl Search {
    pub fn start(
        app_data: &Path,
        known: Vec<KnownFolder>,
        on_search: impl Fn() + Send + Sync + 'static,
        on_change: impl Fn(Value) + Send + Sync + 'static,
    ) -> Arc<Self> {
        let file = paths::data_file(app_data, "search.json");
        let config = std::fs::read_to_string(&file).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default();
        let search = Arc::new(Self {
            file,
            known,
            program_roots: program_roots(),
            config: Mutex::new(config),
            drives: Mutex::default(),
            slots: Mutex::default(),
            programs: RwLock::default(),
            programs_at: Mutex::new(None),
            programs_scanning: AtomicBool::new(false),
            index: RwLock::default(),
            descriptions: Mutex::default(),
            wake: (Mutex::new(false), Condvar::new()),
            opened: AtomicBool::new(false),
            forced: AtomicBool::new(false),
            stop: AtomicBool::new(false),
            suspended: AtomicBool::new(false),
            on_search: Arc::new(on_search),
            on_change: Box::new(on_change),
        });
        search.apply_hook();
        let worker = Arc::clone(&search);
        let _ = thread::Builder::new().name("search-index".into()).spawn(move || worker.run());
        search
    }

    /// Win sola, Win+S y Win+Q: para el buscador del dock o para Windows
    fn apply_hook(&self) {
        let on = self.config.lock().unwrap().win_key && !self.suspended.load(Ordering::Relaxed);
        crate::win_keys::set_search(on.then(|| Arc::clone(&self.on_search)));
    }

    /// El buscador del dock sustituye al de Windows (también los botones Inicio y Buscar de la barra propia)
    pub fn replaces_windows(&self) -> bool {
        self.config.lock().unwrap().win_key
    }

    pub fn suspend(&self, suspended: bool) {
        self.suspended.store(suspended, Ordering::Relaxed);
        self.apply_hook();
    }

    pub fn shutdown(&self) {
        self.stop.store(true, Ordering::Relaxed);
        crate::win_keys::set_search(None);
        self.request();
    }

    /// Las carpetas donde se buscan archivos, con su nombre para la UI
    fn roots(&self, config: &Config) -> Vec<Root> {
        match &config.folders {
            None => self.known.iter().filter(|k| k.path.is_dir()).map(|k| Root { path: k.path.clone(), name: k.name.to_string() }).collect(),
            Some(list) => list.iter().map(|f| Root { path: PathBuf::from(f), name: self.folder_name(Path::new(f)) }).collect(),
        }
    }

    /// «Documentos» para la carpeta de siempre; si no, su nombre (o la ruta, si es un disco)
    fn folder_name(&self, path: &Path) -> String {
        if let Some(k) = self.known.iter().find(|k| k.path.as_os_str().eq_ignore_ascii_case(path.as_os_str())) {
            return k.name.to_string();
        }
        path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_else(|| path.to_string_lossy().into_owned())
    }

    pub fn state(&self) -> Value {
        let config = self.config.lock().unwrap().clone();
        let drives = self.drives.lock().unwrap().clone();
        let index = self.index.read().unwrap().clone();
        // (fuente, entradas, recorriéndose, no cupo todo)
        let slots: Vec<(String, Option<usize>, bool, bool)> = self
            .slots
            .lock()
            .unwrap()
            .iter()
            .map(|s| (s.source.key.clone(), s.tree.as_ref().map(|t| t.count()), s.scanning, s.tree.as_ref().is_some_and(|t| t.truncated())))
            .collect();
        let folders: Vec<Value> = self
            .roots(&config)
            .into_iter()
            .map(|r| json!({ "path": r.path.to_string_lossy(), "name": r.name, "missing": !r.path.is_dir() }))
            .collect();
        let drives: Vec<Value> = drives
            .iter()
            .map(|d| {
                let slot = slots.iter().find(|s| s.0 == drive_key(d.letter));
                json!({
                    "letter": d.letter.to_string(),
                    "label": d.label,
                    "kind": d.kind,
                    "size": d.size,
                    "on": config.drive_on(d),
                    "files": slot.and_then(|s| s.1),
                    "scanning": slot.is_some_and(|s| s.2),
                    "truncated": slot.is_some_and(|s| s.3),
                })
            })
            .collect();
        let scanning = slots.iter().any(|s| s.2) || self.programs_scanning.load(Ordering::Relaxed);
        json!({
            "winKey": config.win_key,
            "programs": config.programs,
            "custom": config.folders.is_some(),
            "folders": folders,
            "drives": drives,
            "status": {
                "files": index.file_count(),
                "programs": index.program_count(),
                "truncated": index.truncated(),
                "scanning": scanning,
                "updatedAt": (index.built_at > 0).then_some(index.built_at),
            },
        })
    }

    fn save(&self, config: &Config) {
        if let Err(err) = paths::write_atomic(&self.file, &serde_json::to_string_pretty(config).unwrap()) {
            eprintln!("[search] no se pudieron guardar los ajustes: {err}");
        }
    }

    /// Cambia los ajustes: winKey, programs, folders (una lista, o null para las de siempre) y
    /// drives (`{"D": false}`; null vuelve a lo de siempre)
    pub fn set(&self, patch: &Value) -> Value {
        let (before, after) = {
            let mut config = self.config.lock().unwrap();
            let before = config.clone();
            if let Some(on) = patch["winKey"].as_bool() {
                config.win_key = on;
            }
            if let Some(on) = patch["programs"].as_bool() {
                config.programs = on;
            }
            match patch.get("folders") {
                Some(Value::Null) => config.folders = None,
                Some(Value::Array(list)) => config.folders = Some(clean_folders(list)),
                _ => {}
            }
            if let Some(Value::Object(drives)) = patch.get("drives") {
                config.merge_drives(drives);
            }
            (before, config.clone())
        };
        if after != before {
            self.save(&after);
            if after.win_key != before.win_key {
                self.apply_hook();
            }
            if after.folders != before.folders || after.programs != before.programs || after.drives != before.drives {
                // Ya, aunque el dock acabe de arrancar
                self.refresh(false);
            }
            (self.on_change)(self.state());
        }
        self.state()
    }

    /// Una carpeta más (elegida con el diálogo de Windows)
    pub fn add_folder(&self, folder: &Path) -> Value {
        let current: Vec<Value> = self.roots(&self.config.lock().unwrap().clone()).into_iter().map(|r| json!(r.path.to_string_lossy())).collect();
        let mut list = current;
        list.push(json!(folder.to_string_lossy()));
        self.set(&json!({ "folders": list }))
    }

    fn request(&self) {
        let (lock, cv) = &self.wake;
        *lock.lock().unwrap() = true;
        cv.notify_all();
    }

    /// Al abrir el buscador: lo viejo o lo que cambió se recorre (lo nuevo aparece en segundos).
    /// Con force, todo
    pub fn refresh(&self, force: bool) {
        let flag = if force { &self.forced } else { &self.opened };
        flag.store(true, Ordering::Relaxed);
        self.request();
    }

    pub fn query(&self, text: &str) -> Value {
        let text: String = text.chars().take(200).collect();
        let index = self.index.read().unwrap().clone();
        let (files, programs) = index.query(&text, MAX_FILE_HITS, MAX_PROGRAM_HITS);
        json!({ "files": files, "programs": programs })
    }

    /// El hilo del índice: mira los discos, qué se busca y qué toca recorrer
    fn run(self: Arc<Self>) {
        unsafe {
            // Prioridad baja para la CPU y para el disco: no se nota mientras juegas o trabajas
            let _ = SetThreadPriority(GetCurrentThread(), THREAD_MODE_BACKGROUND_BEGIN);
            // Un lector de tarjetas vacío no saca el aviso de Windows «no hay disco en la unidad»
            let _ = SetThreadErrorMode(SEM_FAILCRITICALERRORS, None);
        }
        let started = Instant::now();
        let mut worker = Worker::default();
        loop {
            self.check_drives(&mut worker);
            let forced = self.forced.swap(false, Ordering::Relaxed);
            let opened = self.opened.swap(false, Ordering::Relaxed);
            if forced || opened || started.elapsed() >= START_DELAY {
                self.reconcile(&mut worker);
                self.scan_due(forced, opened);
            }
            if self.stop.load(Ordering::Relaxed) {
                return;
            }
            let (lock, cv) = &self.wake;
            let guard = lock.lock().unwrap();
            let (mut requested, _) = cv.wait_timeout_while(guard, TICK, |r| !*r && !self.stop.load(Ordering::Relaxed)).unwrap();
            *requested = false;
            if self.stop.load(Ordering::Relaxed) {
                return;
            }
        }
    }

    /// Los discos: al cambiar las letras y cada PROBE
    fn check_drives(&self, worker: &mut Worker) {
        let mask = unsafe { GetLogicalDrives() };
        if mask == worker.mask && worker.probed.is_some_and(|at| at.elapsed() < PROBE) {
            return;
        }
        worker.mask = mask;
        worker.probed = Some(Instant::now());
        let drives = search_watch::drives(&mut worker.buses);
        let changed = {
            let mut current = self.drives.lock().unwrap();
            let changed = *current != drives;
            *current = drives;
            changed
        };
        if changed {
            (self.on_change)(self.state());
        }
    }

    /// Las fuentes de ahora: las nuevas se recorren, las que sobran se quitan del índice
    fn reconcile(&self, worker: &mut Worker) {
        let config = self.config.lock().unwrap().clone();
        let drives = self.drives.lock().unwrap().clone();
        let wanted = sources(self.roots(&config), &drives, &config);
        let (removed, targets) = {
            let mut slots = self.slots.lock().unwrap();
            let mut old = std::mem::take(&mut *slots);
            for source in wanted {
                match old.iter().position(|s| s.source.key == source.key) {
                    Some(i) => {
                        let mut slot = old.swap_remove(i);
                        slot.source = source;
                        slots.push(slot);
                    }
                    None => slots.push(Slot::new(source)),
                }
            }
            (!old.is_empty(), watch_targets(&slots))
        };
        if removed {
            self.publish();
            (self.on_change)(self.state());
        }
        let watching: Vec<(String, Vec<String>)> = targets.iter().map(|t| (key_of(&t.path), t.exclude.clone())).collect();
        if watching != worker.watching {
            // Primero se cierra el anterior (espera a su hilo)
            worker.watcher = None;
            worker.watcher = (!targets.is_empty()).then(|| Watcher::start(targets));
            worker.watching = watching;
        }
    }

    /// Los programas de los otros discos encendidos van con los de siempre
    fn program_roots_for(&self, config: &Config) -> Vec<PathBuf> {
        let mut roots = self.program_roots.clone();
        let drives = self.drives.lock().unwrap().clone();
        for drive in drives.iter().filter(|d| !matches!(d.kind, DriveKind::System | DriveKind::Network) && config.drive_on(d)) {
            for dir in ["Program Files", "Program Files (x86)"] {
                let path = PathBuf::from(format!("{}:\\{dir}", drive.letter));
                if path.is_dir() && !roots.iter().any(|r| r.as_os_str().eq_ignore_ascii_case(path.as_os_str())) {
                    roots.push(path);
                }
            }
        }
        roots
    }

    fn scan_due(&self, forced: bool, opened: bool) {
        let config = self.config.lock().unwrap().clone();
        let program_roots = if config.programs { self.program_roots_for(&config) } else { Vec::new() };
        let programs_due = match &*self.programs_at.lock().unwrap() {
            None => true,
            Some((at, roots)) => forced || *roots != program_roots || due_after(at.elapsed(), true, false, opened),
        };
        if programs_due {
            self.scan_programs(program_roots);
        }
        let keys: Vec<String> = self.slots.lock().unwrap().iter().map(|s| s.source.key.clone()).collect();
        for key in keys {
            if self.stop.load(Ordering::Relaxed) {
                return;
            }
            let due = self.slots.lock().unwrap().iter().find(|s| s.source.key == key).is_some_and(|s| s.due(forced, opened));
            if due {
                self.scan(&key);
            }
        }
    }

    fn scan_programs(&self, roots: Vec<PathBuf>) {
        self.programs_scanning.store(true, Ordering::Relaxed);
        let mut descriptions = std::mem::take(&mut *self.descriptions.lock().unwrap());
        let programs = Programs::build(&roots, &mut descriptions, inspect, &self.stop);
        *self.descriptions.lock().unwrap() = descriptions;
        *self.programs.write().unwrap() = Arc::new(programs);
        *self.programs_at.lock().unwrap() = Some((Instant::now(), roots));
        self.programs_scanning.store(false, Ordering::Relaxed);
        self.publish();
    }

    /// Recorre una fuente entera y cambia su árbol en el índice
    fn scan(&self, key: &str) {
        let (source, exclude, budget, dirty) = {
            let mut slots = self.slots.lock().unwrap();
            let sources: Vec<&Source> = slots.iter().map(|s| &s.source).collect();
            let Some(i) = sources.iter().position(|s| s.key == key) else { return };
            let exclude = nested(&sources, i);
            // Lo que dejan libre las demás
            let others: usize = slots.iter().enumerate().filter(|&(j, _)| j != i).filter_map(|(_, s)| s.tree.as_ref()).map(|t| t.count()).sum();
            slots[i].scanning = true;
            (slots[i].source.clone(), exclude, MAX_FILES.saturating_sub(others), Arc::clone(&slots[i].dirty))
        };
        (self.on_change)(self.state());
        // Antes de empezar: lo que cambie mientras se recorre la vuelve a marcar
        dirty.store(false, Ordering::Relaxed);
        let started = Instant::now();
        let rules = WalkRules { drive: source.drive, exclude: exclude.into_iter().collect(), budget, boost: if source.drive { 0 } else { HOME_BOOST } };
        let tree = Tree::walk(source.root.clone(), &rules, &self.stop);
        println!(
            "[search] {}: {} entradas{} en {:.1} s",
            source.root.name,
            tree.count(),
            if tree.truncated() { " (tope)" } else { "" },
            started.elapsed().as_secs_f32()
        );
        if let Some(slot) = self.slots.lock().unwrap().iter_mut().find(|s| s.source.key == key) {
            slot.tree = Some(Arc::new(tree));
            slot.last_scan = Some(Instant::now());
            slot.scanning = false;
        }
        self.publish();
        (self.on_change)(self.state());
    }

    /// Lo que se busca, con los árboles y los programas de ahora
    fn publish(&self) {
        let trees = self.slots.lock().unwrap().iter().filter_map(|s| s.tree.clone()).collect();
        let programs = Arc::clone(&self.programs.read().unwrap());
        *self.index.write().unwrap() = Arc::new(Index { trees, programs, built_at: search_index::now_ms() });
    }
}

// --- Qué hacer con un resultado ---------------------------------------------------------------------

/// En su hilo, con COM listo (el shell lo necesita y puede tardar o esperar a que respondas)
fn in_shell_thread(task: impl FnOnce() + Send + 'static) {
    thread::spawn(move || {
        let com = unsafe { CoInitializeEx(None, COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE) };
        task();
        if com.is_ok() {
            unsafe { CoUninitialize() };
        }
    });
}

/// Pide permiso de administrador (el aviso de Windows) y lo abre
fn run_as_admin(program: String) {
    in_shell_thread(move || {
        let file = HSTRING::from(program.as_str());
        let mut info = SHELLEXECUTEINFOW {
            cbSize: size_of::<SHELLEXECUTEINFOW>() as u32,
            fMask: SEE_MASK_NOASYNC,
            lpVerb: w!("runas"),
            lpFile: PCWSTR(file.as_ptr()),
            nShow: SW_SHOWNORMAL.0,
            ..Default::default()
        };
        // Si dices que no en el aviso, falla sin más
        if unsafe { ShellExecuteExW(&mut info) }.is_err() {
            println!("[search] no se abrió como administrador");
        }
    });
}

/// El Explorador en la carpeta, con el archivo seleccionado
fn reveal(path: &str) -> bool {
    Command::new("explorer.exe").raw_arg(format!("/select,\"{path}\"")).spawn().is_ok()
}

/// El diálogo de Windows «¿Cómo quieres abrir este archivo?»
fn open_with_dialog(path: String) {
    in_shell_thread(move || {
        let file = HSTRING::from(path.as_str());
        let info = OPENASINFO { pcszFile: PCWSTR(file.as_ptr()), pcszClass: PCWSTR::null(), oaifInFlags: OAIF_ALLOW_REGISTRATION | OAIF_REGISTER_EXT | OAIF_EXEC };
        let _ = unsafe { SHOpenWithDialog(None, &info) };
    });
}

/// Un archivo o carpeta del índice: open | reveal | openwith | admin (solo programas y accesos directos)
pub fn open(path: &str, how: &str) -> bool {
    if !open_with::sound(path) || !Path::new(path).exists() {
        return false;
    }
    match how {
        "open" => tauri_plugin_opener::open_path(path, None::<&str>).is_ok(),
        "reveal" => reveal(path),
        "openwith" if Path::new(path).is_file() => {
            open_with_dialog(path.to_string());
            true
        }
        "admin" if apps::is_launchable_file(Path::new(path)) => {
            run_as_admin(path.to_string());
            true
        }
        _ => false,
    }
}

/// De una app de AppsFolder: info (dónde está su programa) | admin | reveal
pub fn app(id: &str, how: &str) -> Value {
    if !apps::is_app_id(id) {
        return Value::Null;
    }
    let packaged = id.contains('!');
    let program = open_with::program_for_app(id);
    match (how, program) {
        ("info", program) => json!({ "packaged": packaged, "program": program }),
        ("admin", Some(program)) => {
            run_as_admin(program);
            json!(true)
        }
        ("reveal", Some(program)) => json!(reveal(&program)),
        _ => json!(false),
    }
}

fn run_hidden(program: &str, args: &[&str]) -> bool {
    Command::new(program).args(args).creation_flags(CREATE_NO_WINDOW).spawn().is_ok()
}

/// Comandos de Windows (lista cerrada). Reiniciar, apagar y cerrar la sesión los confirma antes la
/// UI; vaciar la papelera lo confirma Windows. Abrir la papelera es la de la barra de tareas
pub fn system(action: &str) -> bool {
    match action {
        // Con Win+L en el salvapantallas, quita un momento la directiva que no deja bloquear
        "lock" => crate::screensaver::lock_workstation(),
        "sleep" => {
            // Un momento para que el buscador se cierre antes
            thread::spawn(|| {
                thread::sleep(Duration::from_millis(400));
                unsafe { windows::Win32::System::Power::SetSuspendState(false, false, false) };
            });
            true
        }
        "restart" => run_hidden("shutdown.exe", &["/r", "/t", "0"]),
        "shutdown" => run_hidden("shutdown.exe", &["/s", "/t", "0"]),
        "signout" => run_hidden("shutdown.exe", &["/l"]),
        "empty-bin" => {
            in_shell_thread(|| {
                let _ = unsafe { SHEmptyRecycleBinW(None, PCWSTR::null(), 0) };
            });
            true
        }
        "recycle-bin" => Command::new("explorer.exe").arg("shell:RecycleBinFolder").spawn().is_ok(),
        "start-menu" => {
            // Con Ctrl+Esc simulado (el gancho de la tecla Windows lo deja pasar). Después de que
            // el buscador se cierre y devuelva el foco: el menú Inicio se cierra si lo pierde
            thread::spawn(|| {
                thread::sleep(Duration::from_millis(150));
                crate::taskbar::press_keys(&[VK_CONTROL, VK_ESCAPE]);
            });
            true
        }
        uri if SETTINGS_URI.is_match(uri) => Command::new("explorer.exe").arg(uri).spawn().is_ok(),
        _ => false,
    }
}
#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn folders_from_the_ui() {
        let list = [json!(r"C:\Dev\"), json!(r"c:\dev"), json!("D:"), json!("relativa"), json!(r#"C:\a" /x"#), json!(5), json!(r"\\nas\fotos")];
        assert_eq!(clean_folders(&list), [r"C:\Dev", r"D:\", r"\\nas\fotos"]);
    }

    #[test]
    fn only_known_commands() {
        assert!(SETTINGS_URI.is_match("ms-settings:display") && SETTINGS_URI.is_match("ms-settings:privacy-webcam"));
        for bad in ["ms-settings:", "ms-settings:display&x", "https://x.com", "ms-settings:display\" calc", "MS-SETTINGS:display"] {
            assert!(!SETTINGS_URI.is_match(bad), "{bad}");
        }
        assert!(!system("format"));
        assert!(!open("relativa.txt", "open") && !open(r"C:\no\existe.txt", "open"));
        let exe = std::env::current_exe().unwrap().to_string_lossy().into_owned();
        // «Abrir con…» es para archivos; «como administrador», para programas
        assert!(!open(&exe, "borrar"));
        assert_eq!(app("a\"b", "info"), Value::Null);
    }

    #[test]
    fn config_defaults_and_old_files() {
        let config: Config = serde_json::from_str("{}").unwrap();
        assert_eq!(config, Config::default());
        assert!(config.win_key && config.programs && config.folders.is_none() && config.drives.is_empty());
        let config: Config = serde_json::from_str(r#"{"winKey":false,"folders":["C:\\Dev"]}"#).unwrap();
        assert!(!config.win_key && config.programs && config.folders == Some(vec![r"C:\Dev".into()]));
    }

    fn drive(letter: char, kind: DriveKind) -> Drive {
        Drive { letter, kind, label: String::new(), size: None }
    }

    #[test]
    fn every_drive_but_the_network_unless_chosen() {
        let mut config = Config::default();
        for kind in [DriveKind::System, DriveKind::Fixed, DriveKind::External, DriveKind::Removable] {
            assert!(config.drive_on(&drive('D', kind)), "{kind:?}");
        }
        assert!(!config.drive_on(&drive('Z', DriveKind::Network)));
        // De la UI, por letra (como venga); lo raro no cuenta
        let patch = json!({ "d": false, "Z:": true, "E:\\": false, "CD": true, "1": true, "F": "sí" });
        config.merge_drives(patch.as_object().unwrap());
        assert_eq!(config.drives, BTreeMap::from([("D".into(), false), ("E".into(), false), ("Z".into(), true)]));
        assert!(!config.drive_on(&drive('D', DriveKind::Fixed)) && config.drive_on(&drive('Z', DriveKind::Network)));
        // null vuelve a lo de siempre
        config.merge_drives(json!({ "D": null }).as_object().unwrap());
        assert!(config.drive_on(&drive('D', DriveKind::Fixed)));
    }

    #[test]
    fn folders_first_and_each_place_once() {
        let folders = vec![
            Root { path: PathBuf::from(r"C:\Users\Ana\Documents"), name: "Documentos".into() },
            Root { path: PathBuf::from(r"D:\"), name: r"D:\".into() },
            Root { path: PathBuf::from(r"E:\Fotos"), name: "Fotos".into() },
            Root { path: PathBuf::from(r"\\nas\fotos"), name: "fotos".into() },
        ];
        let drives = [drive('C', DriveKind::System), drive('D', DriveKind::Fixed), drive('E', DriveKind::Removable), drive('Z', DriveKind::Network)];
        let list = sources(folders, &drives, &Config::default());
        let keys: Vec<&str> = list.iter().map(|s| s.key.as_str()).collect();
        // D:\ ya está como carpeta, y la red no se enciende sola
        assert_eq!(keys, [r"c:\users\ana\documents", r"d:\", r"e:\fotos", r"\\nas\fotos", r"c:\", r"e:\"]);
        // Se vigila lo de los discos internos (no el USB ni la red)
        let watched: Vec<bool> = list.iter().map(|s| s.watch).collect();
        assert_eq!(watched, [true, true, false, false, true, false]);
        assert!(list[4].drive && !list[0].drive && list[4].root.name == "C:");
        // C:\ deja Documentos a su árbol (y a su vigilante)
        let refs: Vec<&Source> = list.iter().collect();
        assert_eq!(nested(&refs, 4), [r"c:\users\ana\documents"]);
        assert_eq!(nested(&refs, 5), [r"e:\fotos"]);
        let slots: Vec<Slot> = list.into_iter().map(Slot::new).collect();
        let targets = watch_targets(&slots);
        assert_eq!(targets.len(), 3);
        assert_eq!(targets.iter().find(|t| t.drive).unwrap().exclude, [r"users\ana\documents"]);
    }

    #[test]
    #[ignore = "recorre los discos de verdad (solo cuenta: no enseña nombres)"]
    fn system_index() {
        unsafe {
            let _ = SetThreadPriority(GetCurrentThread(), THREAD_MODE_BACKGROUND_BEGIN);
        }
        let home = PathBuf::from(std::env::var_os("USERPROFILE").unwrap());
        let known = [("Desktop", "Escritorio"), ("Documents", "Documentos"), ("Downloads", "Descargas"), ("Pictures", "Imágenes"), ("Videos", "Vídeos"), ("Music", "Música")];
        let folders: Vec<Root> = known.into_iter().map(|(dir, name)| Root { path: home.join(dir), name: name.into() }).filter(|r| r.path.is_dir()).collect();
        let drives = search_watch::drives(&mut HashMap::new());
        for d in &drives {
            println!("disco {}: {:?}, {} GB", d.letter, d.kind, d.size.unwrap_or(0) / 1_000_000_000);
        }
        let list = sources(folders, &drives, &Config::default());
        let refs: Vec<&Source> = list.iter().collect();
        let stop = AtomicBool::new(false);
        let started = Instant::now();
        let mut trees = Vec::new();
        for (i, source) in list.iter().enumerate() {
            let at = Instant::now();
            let rules = WalkRules { drive: source.drive, exclude: nested(&refs, i).into_iter().collect(), ..WalkRules::default() };
            let tree = Tree::walk(source.root.clone(), &rules, &stop);
            println!("{}: {} entradas en {:.1} s{}", source.root.name, tree.count(), at.elapsed().as_secs_f32(), if source.watch { " (se vigila)" } else { "" });
            trees.push(Arc::new(tree));
        }
        let index = Index { trees, ..Index::default() };
        println!("en total: {} entradas en {:.1} s", index.file_count(), started.elapsed().as_secs_f32());
        for query in ["informe", "foto 2024", "pdf", "zz"] {
            let at = Instant::now();
            let (files, _) = index.query(query, MAX_FILE_HITS, 0);
            println!("buscar «{query}»: {} resultados en {:.1} ms", files.len(), at.elapsed().as_secs_f64() * 1000.0);
        }
    }

    #[test]
    fn what_is_due() {
        let minute = Duration::from_secs(60);
        // Lo vigilado sin cambios no se recorre (salvo cada FULL)
        assert!(!due_after(minute * 30, false, true, true));
        assert!(due_after(FULL, false, true, false));
        // Con cambios: al abrir el buscador (pasados 30 s) o cada INTERVAL
        assert!(due_after(minute, true, true, true) && !due_after(minute, true, true, false));
        assert!(!due_after(Duration::from_secs(10), true, true, true));
        assert!(due_after(INTERVAL, true, true, false));
        // Lo que no se vigila: al abrir, si tiene más de STALE
        assert!(!due_after(minute, true, false, true) && due_after(STALE, true, false, true));
    }
}
