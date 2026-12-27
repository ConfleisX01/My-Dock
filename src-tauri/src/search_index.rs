//! Índice propio del buscador: los nombres de tus archivos y carpetas, y los programas que no
//! están en el menú Inicio. Solo nombres, tamaños y fechas (nunca el contenido), en memoria.
//!
//! - Archivos: un árbol por cada sitio donde se busca (una carpeta o un disco entero), así se
//!   recorre de nuevo solo el que cambió. Se saltan las carpetas ocultas o del sistema, los enlaces
//!   (así no hay bucles), lo que generan las herramientas de programación (node_modules, .git... y
//!   toda carpeta con CACHEDIR.TAG, como el target de Rust) y las bibliotecas de juegos (los juegos
//!   ya salen en Apps). En un disco entero, además, Windows y Archivos de programa (en su raíz) y
//!   toda carpeta con punto (.rustup, .vscode...: datos de herramientas).
//! - Programas: los .exe de Archivos de programa y de AppData\Local\Programs, sin desinstaladores,
//!   actualizadores ni ayudantes. Su nombre es la descripción del archivo («Visual Studio Code»).
//!
//! Buscar recorre los nombres ya plegados (minúsculas y sin tildes): con cien mil archivos tarda
//! unos pocos milisegundos.

use memchr::memmem::Finder;
use serde::Serialize;
use std::collections::{HashMap, HashSet};
use std::fs;
use std::os::windows::fs::MetadataExt;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

/// Lo más que se guarda entre todas las carpetas y discos (unos 90 bytes de memoria por entrada)
pub const MAX_FILES: usize = 1_500_000;
const MAX_DEPTH: u8 = 24;
const MAX_PROGRAMS: usize = 5_000;
/// Profundidad dentro de Archivos de programa: «obs-studio\bin\64bit\obs64.exe» está a 4
const PROGRAM_DEPTH: u8 = 4;
/// Una palabra de una letra casa con casi todo: para archivos hace falta un poco más
pub const MIN_FILE_QUERY: usize = 2;
/// Las carpetas (las de siempre y las elegidas) salen un poco por delante de un disco entero
pub const HOME_BOOST: i64 = 10;

const HIDDEN: u32 = 0x2;
const SYSTEM: u32 = 0x4;
const REPARSE_POINT: u32 = 0x400;
const NONE: u32 = u32::MAX;

/// Carpetas que nunca interesan (en minúsculas)
const SKIP_DIRS: [&str; 26] = [
    "node_modules", ".git", ".svn", ".hg", "__pycache__", ".venv", "venv", ".gradle", ".idea", ".vs", ".next", ".nuxt", ".cache", ".tox",
    ".mypy_cache", ".pytest_cache", "bower_components", ".terraform", ".angular", ".parcel-cache", ".turbo", ".yarn", "$recycle.bin",
    "system volume information", ".pnpm-store", ".nx",
];

/// Bibliotecas de juegos: miles de archivos de datos, y los juegos ya salen en Apps
const GAME_DIRS: [&str; 8] = ["steamapps", "xboxgames", "epic games", "gog games", "riot games", "ubisoft game launcher", "ea games", "origin games"];

/// En la raíz de un disco entero: Windows, los programas (van aparte) y lo que deja Windows
const DRIVE_ROOT_SKIP: [&str; 19] = [
    "windows", "windows.old", "program files", "program files (x86)", "programdata", "perflogs", "recovery", "$windows.~bt", "$windows.~ws",
    "$sysreset", "$getcurrent", "$winreagent", "msocache", "onedrivetemp", "windowsapps", "wpsystem", "intel", "amd", "nvidia",
];

/// Archivos que van y vienen (descargas a medias, temporales): por ellos no se recorre nada
const TEMP_ENDINGS: [&str; 7] = [".tmp", ".crdownload", ".part", ".partial", ".download", ".swp", "~"];

/// Además, dentro de Archivos de programa
const SKIP_PROGRAM_DIRS: [&str; 36] = [
    "windowsapps", "modifiablewindowsapps", "windows defender", "windows defender advanced threat protection", "windows nt", "windows mail",
    "windows media player", "windows photo viewer", "windows portable devices", "windows security", "windows sidebar", "windowspowershell",
    "microsoft.net", "reference assemblies", "common files", "msbuild", "dotnet", "uninstall information", "installshield installation information",
    "package cache", "resources", "locales", "redist", "_commonredist", "commonredist", "directx", "vcredist", "crashpad", "updates", "update",
    "installer", "uninstall", "temp", "cache", "logs", "drivers",
];

/// Ejecutables que no son la app (trozos del nombre, en minúsculas)
const NOT_APPS: [&str; 30] = [
    "unins", "uninst", "setup", "install", "updat", "crash", "report", "helper", "redist", "elevat", "service", "svc", "daemon", "broker",
    "watchdog", "notifier", "telemetry", "diagnos", "repair", "regsvr", "migrat", "bootstrap", "stub", "cleanup", "sandbox", "subprocess",
    "renderer", "webhelper", "prereq", "dotnetfx",
];

/// Descripciones que delatan un ayudante (en minúsculas)
const NOT_APP_TITLES: [&str; 32] = [
    "setup", "install", "uninstall", "update", "telemetry", "test tool", "driver", "service", "helper", "crash", "diagnostic", "licensing",
    "logger", "launcher stub", "redistributable", "background", "notification", "plug-in", "add-in", "server", "engine", "container",
    "framework", "debug", "wrapper", "socket", "applet", "component", "retriever", "binary", "certificate", "interaction manager",
];

/// Descripciones que no dicen qué app es (el motor con el que está hecha)
const GENERIC_TITLES: [&str; 6] = ["electron", "chromium", "cef", "node.js", "java(tm) platform se binary", "python"];

/// Lo que se sabe de un .exe sin abrirlo otra vez: si es una app con ventana e icono, y su descripción
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ExeInfo {
    pub app: bool,
    pub description: Option<String>,
}

/// Sin tildes ni mayúsculas, como `fold` de la UI (src/lib/text.ts)
pub fn fold(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for c in text.chars().flat_map(char::to_lowercase) {
        out.push(match c {
            'á' | 'à' | 'â' | 'ä' | 'ã' | 'å' => 'a',
            'é' | 'è' | 'ê' | 'ë' => 'e',
            'í' | 'ì' | 'î' | 'ï' => 'i',
            'ó' | 'ò' | 'ô' | 'ö' | 'õ' => 'o',
            'ú' | 'ù' | 'û' | 'ü' => 'u',
            'ñ' => 'n',
            'ç' => 'c',
            'ý' | 'ÿ' => 'y',
            other => other,
        });
    }
    out
}

/// Empieza palabra: al principio o tras un separador
fn at_boundary(text: &str, at: usize) -> bool {
    at == 0 || text[..at].ends_with([' ', '-', '_', '.', '(', '[', '{', ',', '+', '&', '\''])
}

/// Qué tan bien casa un nombre (plegado) con la búsqueda (plegada, sin espacios de sobra); 0 si no
/// casa. `stem` es el nombre sin la extensión
pub fn score(name: &str, stem: &str, query: &str) -> u32 {
    if query.is_empty() {
        return 0;
    }
    if stem == query || name == query {
        return 100;
    }
    if name.starts_with(query) {
        return 85;
    }
    if let Some(at) = name.find(query) {
        // Puede estar varias veces: cuenta la mejor
        let starts = at_boundary(name, at) || name.match_indices(query).any(|(i, _)| at_boundary(name, i));
        return if starts { 70 } else { 50 };
    }
    // Varias palabras en otro orden: tienen que estar todas
    let words: Vec<&str> = query.split(' ').filter(|w| !w.is_empty()).collect();
    if words.len() < 2 {
        return 0;
    }
    let mut starts = 0;
    for word in &words {
        let Some(at) = name.find(word) else { return 0 };
        if at_boundary(name, at) {
            starts += 1;
        }
    }
    40 + 6 * starts.min(5)
}

/// Lo reciente sube un poco
fn recency(modified: u64, now: u64) -> i64 {
    const DAY: u64 = 86_400_000;
    match now.saturating_sub(modified) {
        age if age < DAY => 60,
        age if age < 7 * DAY => 40,
        age if age < 30 * DAY => 20,
        age if age < 365 * DAY => 5,
        _ => 0,
    }
}

fn millis(time: SystemTime) -> u64 {
    time.duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

pub fn now_ms() -> u64 {
    millis(SystemTime::now())
}

/// ¿Se salta esta carpeta (su nombre en minúsculas)? `top`: está en la raíz; `drive`: un disco entero
fn skip_dir(name: &str, top: bool, drive: bool) -> bool {
    SKIP_DIRS.contains(&name) || GAME_DIRS.contains(&name) || (drive && (name.starts_with('.') || (top && DRIVE_ROOT_SKIP.contains(&name))))
}

/// ¿Puede cambiar el índice un cambio en `rel` (la ruta relativa a la raíz, como la da Windows al
/// vigilarla)? Lo que el recorrido se salta no cuenta, ni lo que está dentro de otra raíz
/// (`exclude`, relativas y en minúsculas: tienen su propio vigilante). Lo oculto lo mira quien vigila
pub fn relevant_change(rel: &str, drive: bool, exclude: &[String]) -> bool {
    let rel = rel.trim_matches('\\').to_lowercase();
    if rel.is_empty() {
        return true;
    }
    let inside = |root: &String| rel.strip_prefix(root.as_str()).is_some_and(|rest| rest.is_empty() || rest.starts_with('\\'));
    if exclude.iter().any(inside) {
        return false;
    }
    let parts: Vec<&str> = rel.split('\\').collect();
    let last = parts.len() - 1;
    for (i, part) in parts.iter().enumerate() {
        // AppData está oculta (no está en el índice) y es lo que más cambia
        if part.starts_with("~$") || *part == "appdata" || SKIP_DIRS.contains(part) || GAME_DIRS.contains(part) {
            return false;
        }
        // La última puede ser un archivo: «.gitignore» sí está en el índice
        if drive && ((i < last && part.starts_with('.')) || (i == 0 && DRIVE_ROOT_SKIP.contains(part))) {
            return false;
        }
    }
    let name = parts[last];
    !TEMP_ENDINGS.iter().any(|end| name.ends_with(end)) && !name.starts_with("ntuser.")
}

#[derive(Clone, Copy, Debug)]
struct Span {
    start: u32,
    len: u32,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Kind {
    File,
    Folder,
}

#[derive(Debug)]
struct Entry {
    name: Span,
    folded: Span,
    /// Carpeta que la contiene (otra entrada) o NONE si está directamente en la raíz
    parent: u32,
    depth: u8,
    kind: Kind,
    size: u64,
    modified: u64,
}

/// Una carpeta que se busca y cómo se llama en la UI («Documentos», «D:»)
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Root {
    pub path: PathBuf,
    pub name: String,
}

/// Cómo se recorre una raíz
#[derive(Debug)]
pub struct WalkRules {
    /// Un disco entero: en su raíz se salta Windows y Archivos de programa, y en todo él las
    /// carpetas con punto
    pub drive: bool,
    /// Carpetas que son otra raíz (se recorren aparte): la ruta completa, en minúsculas. Salen como
    /// carpeta, pero lo que tienen dentro es de su propio árbol
    pub exclude: HashSet<String>,
    /// Cuántas entradas caben (lo que deja libre MAX_FILES el resto de raíces)
    pub budget: usize,
    /// Puntos de más en los resultados
    pub boost: i64,
}

impl Default for WalkRules {
    fn default() -> Self {
        Self { drive: false, exclude: HashSet::new(), budget: MAX_FILES, boost: 0 }
    }
}

/// Los archivos y carpetas de una raíz
#[derive(Debug)]
pub struct Tree {
    root: Root,
    entries: Vec<Entry>,
    names: String,
    folded: String,
    truncated: bool,
    boost: i64,
}

#[derive(Debug)]
struct Program {
    path: String,
    title: String,
    folded_title: String,
    folded_stem: String,
    modified: u64,
}

/// Un archivo o carpeta que casa
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileHit {
    pub path: String,
    pub name: String,
    /// Dónde está, para leerlo: «Documentos › Trabajo», «D: › Fotos»
    pub folder: String,
    pub is_folder: bool,
    pub size: u64,
    pub modified: u64,
    pub score: u32,
}

/// Un programa que casa
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProgramHit {
    pub path: String,
    pub title: String,
    pub folder: String,
    pub modified: u64,
    pub score: u32,
}

/// Lo ya leído de cada .exe: (fecha del archivo, lo leído). Leerlo abre cada archivo, así que entre
/// una vuelta y otra solo se lee lo que cambió
pub type Descriptions = HashMap<String, (u64, ExeInfo)>;

/// ¿Es un programa con ventana (no de consola)? Lo dice la cabecera PE: el campo Subsystem
pub fn is_gui_exe(path: &Path) -> bool {
    use std::io::{Read, Seek, SeekFrom};
    let Ok(mut file) = fs::File::open(path) else { return false };
    let mut dos = [0u8; 64];
    if file.read_exact(&mut dos).is_err() || &dos[..2] != b"MZ" {
        return false;
    }
    let pe = u32::from_le_bytes([dos[60], dos[61], dos[62], dos[63]]);
    // Firma (4) + cabecera COFF (20) + hasta Subsystem en la opcional (68) + el campo (2)
    let mut head = [0u8; 94];
    if file.seek(SeekFrom::Start(u64::from(pe))).is_err() || file.read_exact(&mut head).is_err() || &head[..4] != b"PE\0\0" {
        return false;
    }
    u16::from_le_bytes([head[92], head[93]]) == 2 // IMAGE_SUBSYSTEM_WINDOWS_GUI
}

/// Un resultado antes de saber su ruta: (puntos para ordenar, árbol, entrada)
struct Hit {
    rank: i64,
    score: u32,
    modified: u64,
    tree: usize,
    entry: u32,
}

impl Tree {
    /// Recorre la raíz entera (sin recursión: una pila de carpetas pendientes)
    pub fn walk(root: Root, rules: &WalkRules, stop: &AtomicBool) -> Tree {
        let mut tree = Tree { root, entries: Vec::new(), names: String::new(), folded: String::new(), truncated: false, boost: rules.boost };
        let mut pending: Vec<(PathBuf, u32, u8)> = vec![(tree.root.path.clone(), NONE, 0)];
        while let Some((dir, parent, depth)) = pending.pop() {
            if stop.load(Ordering::Relaxed) {
                break;
            }
            let Ok(read) = fs::read_dir(&dir) else { continue };
            // Primero se lee todo: si la carpeta es una caché (CACHEDIR.TAG), no se guarda nada de ella
            let mut items = Vec::new();
            let mut cache = false;
            for item in read.flatten() {
                let name = item.file_name().to_string_lossy().into_owned();
                if name == "CACHEDIR.TAG" {
                    cache = true;
                    break;
                }
                let Ok(meta) = item.metadata() else { continue };
                let attributes = meta.file_attributes();
                if attributes & (HIDDEN | SYSTEM) != 0 || name.starts_with("~$") {
                    continue;
                }
                let folder = meta.is_dir();
                if folder && (attributes & REPARSE_POINT != 0 || skip_dir(&name.to_lowercase(), depth == 0, rules.drive)) {
                    continue;
                }
                let modified = meta.modified().map(millis).unwrap_or(0);
                items.push((name, folder, if folder { 0 } else { meta.len() }, modified));
            }
            if cache {
                continue;
            }
            for (name, folder, size, modified) in items {
                if tree.entries.len() >= rules.budget {
                    tree.truncated = true;
                    return tree;
                }
                let kind = if folder { Kind::Folder } else { Kind::File };
                let id = tree.add(&name, parent, depth, kind, size, modified);
                if folder && depth < MAX_DEPTH {
                    let path = dir.join(&name);
                    if rules.exclude.is_empty() || !rules.exclude.contains(&path.to_string_lossy().to_lowercase()) {
                        pending.push((path, id, depth + 1));
                    }
                }
            }
        }
        tree
    }

    pub fn count(&self) -> usize {
        self.entries.len()
    }

    /// No cupo todo (MAX_FILES)
    pub fn truncated(&self) -> bool {
        self.truncated
    }

    fn add(&mut self, name: &str, parent: u32, depth: u8, kind: Kind, size: u64, modified: u64) -> u32 {
        let span = |text: &mut String, s: &str| {
            let start = text.len() as u32;
            text.push_str(s);
            Span { start, len: s.len() as u32 }
        };
        let name_span = span(&mut self.names, name);
        let folded = fold(name);
        let folded_span = span(&mut self.folded, &folded);
        // Un separador que no hay en ningún nombre: lo que se busca no casa a caballo entre dos
        self.folded.push('\0');
        self.entries.push(Entry { name: name_span, folded: folded_span, parent, depth, kind, size, modified });
        (self.entries.len() - 1) as u32
    }

    fn text(source: &str, span: Span) -> &str {
        &source[span.start as usize..(span.start + span.len) as usize]
    }

    fn name(&self, i: u32) -> &str {
        Self::text(&self.names, self.entries[i as usize].name)
    }

    /// Ruta completa y carpeta para leer («Documentos › Trabajo»)
    fn location(&self, i: u32) -> (PathBuf, String) {
        let mut chain = Vec::new();
        let mut at = i;
        loop {
            chain.push(self.name(at));
            let parent = self.entries[at as usize].parent;
            if parent == NONE {
                break;
            }
            at = parent;
        }
        chain.reverse();
        let path = chain.iter().fold(self.root.path.clone(), |p, part| p.join(part));
        let folder = std::iter::once(self.root.name.as_str()).chain(chain[..chain.len() - 1].iter().copied()).collect::<Vec<_>>().join(" › ");
        (path, folder)
    }

    /// Las entradas que casan con `query` (plegada). `longest` busca su palabra más larga, que tiene
    /// que estar: se busca de una pasada en todos los nombres seguidos, mucho más rápido que uno a uno
    fn collect(&self, query: &str, longest: &Finder, now: u64, tree: usize, hits: &mut Vec<Hit>) {
        let mut last = usize::MAX;
        for at in longest.find_iter(self.folded.as_bytes()) {
            // La entrada donde cae: la última que empieza antes (van en orden)
            let i = self.entries.partition_point(|e| e.folded.start as usize <= at) - 1;
            if i == last {
                continue;
            }
            last = i;
            let e = &self.entries[i];
            let name = Self::text(&self.folded, e.folded);
            let stem = match (e.kind, name.rfind('.')) {
                (Kind::File, Some(dot)) if dot > 0 => &name[..dot],
                _ => name,
            };
            let s = score(name, stem, query);
            if s == 0 {
                continue;
            }
            let rank = i64::from(s) * 10 + recency(e.modified, now) - i64::from(e.depth.min(10)) * 3 + self.boost;
            hits.push(Hit { rank, score: s, modified: e.modified, tree, entry: i as u32 });
        }
    }

    fn hit(&self, i: u32, score: u32) -> FileHit {
        let e = &self.entries[i as usize];
        let (path, folder) = self.location(i);
        FileHit {
            path: path.to_string_lossy().into_owned(),
            name: self.name(i).to_string(),
            folder,
            is_folder: e.kind == Kind::Folder,
            size: e.size,
            modified: e.modified,
            score,
        }
    }
}

/// El nombre de un programa: la descripción del archivo si dice algo, o su nombre
fn program_title(stem: &str, description: Option<&str>) -> String {
    match description.map(str::trim) {
        Some(d) if !d.is_empty() && d.chars().count() <= 60 && !GENERIC_TITLES.contains(&d.to_lowercase().as_str()) => d.to_string(),
        _ => stem.to_string(),
    }
}

/// ¿Es la app o uno de sus ayudantes? Por el nombre del archivo
fn looks_like_app(stem: &str) -> bool {
    let stem = stem.to_lowercase();
    !NOT_APPS.iter().any(|bad| stem.contains(bad))
}

/// Y por su descripción (una que es solo el nombre del archivo, «overlay.exe», tampoco dice nada)
fn title_looks_like_app(title: &str) -> bool {
    let title = title.to_lowercase();
    !title.ends_with(".exe") && !title.ends_with(".dll") && !NOT_APP_TITLES.iter().any(|bad| title.contains(bad))
}

/// Los .exe de una carpeta de programas, hasta PROGRAM_DEPTH
fn walk_programs(root: &Path, out: &mut Vec<(PathBuf, u64)>, stop: &AtomicBool) {
    let mut pending = vec![(root.to_path_buf(), 0u8)];
    while let Some((dir, depth)) = pending.pop() {
        if stop.load(Ordering::Relaxed) || out.len() >= MAX_PROGRAMS * 4 {
            return;
        }
        let Ok(read) = fs::read_dir(&dir) else { continue };
        for item in read.flatten() {
            let Ok(meta) = item.metadata() else { continue };
            let attributes = meta.file_attributes();
            if attributes & (HIDDEN | SYSTEM) != 0 {
                continue;
            }
            let path = item.path();
            if meta.is_dir() {
                let name = item.file_name().to_string_lossy().to_lowercase();
                let skip = attributes & REPARSE_POINT != 0 || SKIP_DIRS.contains(&name.as_str()) || SKIP_PROGRAM_DIRS.contains(&name.as_str());
                if !skip && depth < PROGRAM_DEPTH {
                    pending.push((path, depth + 1));
                }
            } else if path.extension().is_some_and(|e| e.eq_ignore_ascii_case("exe"))
                && path.file_stem().and_then(|s| s.to_str()).is_some_and(looks_like_app)
            {
                out.push((path, meta.modified().map(millis).unwrap_or(0)));
            }
        }
    }
}

/// Los programas de Archivos de programa (y de AppData\Local\Programs)
#[derive(Debug, Default)]
pub struct Programs {
    list: Vec<Program>,
}

impl Programs {
    /// `inspect` lee lo que hace falta de un .exe (en las pruebas, nada)
    pub fn build(roots: &[PathBuf], descriptions: &mut Descriptions, inspect: impl Fn(&Path) -> ExeInfo, stop: &AtomicBool) -> Programs {
        let mut found = Vec::new();
        for root in roots {
            walk_programs(root, &mut found, stop);
        }
        let mut seen = HashSet::new();
        let mut list = Vec::new();
        let mut fresh: Descriptions = HashMap::new();
        for (path, modified) in found {
            if list.len() >= MAX_PROGRAMS || stop.load(Ordering::Relaxed) {
                break;
            }
            let text = path.to_string_lossy().into_owned();
            let info = match descriptions.remove(&text) {
                Some((at, info)) if at == modified => info,
                _ => inspect(&path),
            };
            fresh.insert(text.clone(), (modified, info.clone()));
            if !info.app {
                continue;
            }
            let stem = path.file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default();
            let title = program_title(&stem, info.description.as_deref());
            if !title_looks_like_app(&title) {
                continue;
            }
            // El mismo programa en dos sitios (x86 y x64): el primero
            let folded_title = fold(&title);
            if !seen.insert(folded_title.clone()) {
                continue;
            }
            list.push(Program { path: text, title, folded_title, folded_stem: fold(&stem), modified });
        }
        *descriptions = fresh;
        Programs { list }
    }

    pub fn count(&self) -> usize {
        self.list.len()
    }

    /// Los mejor puntuados para `query` (plegada)
    fn search(&self, query: &str, max: usize) -> Vec<ProgramHit> {
        let mut hits: Vec<(u32, &Program)> = self
            .list
            .iter()
            .filter_map(|p| {
                let s = score(&p.folded_title, &p.folded_title, query).max(score(&p.folded_stem, &p.folded_stem, query));
                (s > 0).then_some((s, p))
            })
            .collect();
        hits.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| a.1.title.len().cmp(&b.1.title.len())));
        hits.into_iter()
            .take(max)
            .map(|(score, p)| ProgramHit {
                path: p.path.clone(),
                title: p.title.clone(),
                folder: Path::new(&p.path).parent().map(|d| d.to_string_lossy().into_owned()).unwrap_or_default(),
                modified: p.modified,
                score,
            })
            .collect()
    }
}

/// Lo que se busca ahora: los árboles de cada carpeta y disco, y los programas. Se cambia entero
/// (son Arc) cuando termina de recorrerse uno
#[derive(Debug, Default)]
pub struct Index {
    pub trees: Vec<Arc<Tree>>,
    pub programs: Arc<Programs>,
    pub built_at: u64,
}

impl Index {
    pub fn file_count(&self) -> usize {
        self.trees.iter().map(|t| t.count()).sum()
    }

    pub fn program_count(&self) -> usize {
        self.programs.count()
    }

    pub fn truncated(&self) -> bool {
        self.trees.iter().any(|t| t.truncated)
    }

    /// Lo que casa con `query`: los archivos y los programas mejor puntuados
    pub fn query(&self, query: &str, max_files: usize, max_programs: usize) -> (Vec<FileHit>, Vec<ProgramHit>) {
        // Sin el separador de los nombres plegados (ver Tree::add)
        let q = fold(query).replace('\0', "").split_whitespace().collect::<Vec<_>>().join(" ");
        if q.is_empty() {
            return (Vec::new(), Vec::new());
        }
        let programs = self.programs.search(&q, max_programs);
        if q.chars().count() < MIN_FILE_QUERY {
            return (Vec::new(), programs);
        }
        let now = now_ms();
        let longest = Finder::new(q.split(' ').max_by_key(|w| w.len()).unwrap_or(&q));
        let mut hits = Vec::new();
        for (t, tree) in self.trees.iter().enumerate() {
            tree.collect(&q, &longest, now, t, &mut hits);
        }
        if hits.len() > max_files {
            hits.select_nth_unstable_by(max_files, |a, b| b.rank.cmp(&a.rank));
            hits.truncate(max_files);
        }
        hits.sort_by(|a, b| b.rank.cmp(&a.rank).then_with(|| b.modified.cmp(&a.modified)));
        let files = hits.into_iter().map(|h| self.trees[h.tree].hit(h.entry, h.score)).collect();
        (files, programs)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_the_pe_subsystem() {
        // Este mismo binario de pruebas es de consola; un archivo de texto no es un programa
        assert!(!is_gui_exe(&std::env::current_exe().unwrap()));
        let notepad = PathBuf::from(std::env::var_os("SystemRoot").unwrap()).join(r"System32\notepad.exe");
        if notepad.exists() {
            assert!(is_gui_exe(&notepad));
        }
        assert!(!is_gui_exe(Path::new(r"C:\no\existe.exe")));
    }

    #[test]
    fn folding_matches_the_ui() {
        assert_eq!(fold("Imágenes de Año Nuevo.PNG"), "imagenes de ano nuevo.png");
        assert_eq!(fold("ÇÜÉ"), "cue");
    }

    #[test]
    fn scores() {
        assert_eq!(score("reporte.xlsx", "reporte", "reporte"), 100);
        assert_eq!(score("reporte_cpk.xlsx", "reporte_cpk", "repo"), 85);
        assert_eq!(score("reporte_cpk.xlsx", "reporte_cpk", "cpk"), 70);
        assert_eq!(score("calculocpk.py", "calculocpk", "cpk"), 50);
        // Palabras en otro orden: todas tienen que estar
        assert_eq!(score("reporte cpk diciembre.xlsx", "reporte cpk diciembre", "diciembre cpk"), 52);
        assert_eq!(score("reporte cpk.xlsx", "reporte cpk", "cpk enero"), 0);
        assert_eq!(score("notas.md", "notas", "x"), 0);
        // La mejor de varias apariciones
        assert_eq!(score("xcpk cpk.txt", "xcpk cpk", "cpk"), 70);
    }

    #[test]
    fn program_names() {
        assert_eq!(program_title("Code", Some("Visual Studio Code")), "Visual Studio Code");
        assert_eq!(program_title("slack", Some("Electron")), "slack");
        assert_eq!(program_title("obs64", Some("  ")), "obs64");
        assert_eq!(program_title("obs64", None), "obs64");
        assert!(looks_like_app("obs64") && looks_like_app("Code"));
        assert!(title_looks_like_app("OBS Studio") && !title_looks_like_app("G_Key_Controller Setup"));
        assert!(!title_looks_like_app("Application Impact Telemetry Static Analyzer"));
        for helper in ["unins000", "Update", "crashpad_handler", "elevate", "notification_helper", "vc_redist.x64"] {
            assert!(!looks_like_app(helper), "{helper}");
        }
    }

    /// Una carpeta de prueba nueva (con `files` dentro) en la carpeta temporal
    fn sample(tag: &str, files: &[&str]) -> PathBuf {
        let root = std::env::temp_dir().join(format!("my-dock-search-{tag}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        for file in files {
            let path = root.join(file);
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            fs::write(path, "x").unwrap();
        }
        root
    }

    fn names(index: &Index, query: &str) -> Vec<String> {
        let mut names: Vec<String> = index.query(query, 50, 0).0.into_iter().map(|f| f.name).collect();
        names.sort();
        names
    }

    fn index_of(trees: Vec<Tree>) -> Index {
        Index { trees: trees.into_iter().map(Arc::new).collect(), ..Index::default() }
    }

    #[test]
    fn builds_and_finds() {
        let root = sample(
            "find",
            &[
                "Trabajo/SMT/Reporte_CPK_diciembre.xlsx",
                "Proyectos/programa-cpk/calculo_cpk.py",
                "Proyectos/programa-cpk/node_modules/paquete/cpk.js",
                "Proyectos/app/target/CACHEDIR.TAG",
                "Proyectos/app/target/debug/cpk.exe",
                "Trabajo/~$Reporte_CPK.xlsx",
                "Programas/Editor/bin/editor.exe",
                "Programas/Editor/unins000.exe",
                "Programas/Editor/editor-helper.exe",
            ],
        );
        let stop = AtomicBool::new(false);
        let tree = Tree::walk(Root { path: root.clone(), name: "Pruebas".into() }, &WalkRules::default(), &stop);
        let mut descriptions = Descriptions::new();
        let editor = |_: &Path| ExeInfo { app: true, description: Some("Mi Editor".into()) };
        let programs = Programs::build(&[root.join("Programas")], &mut descriptions, editor, &stop);
        let index = Index { trees: vec![Arc::new(tree)], programs: Arc::new(programs), built_at: 0 };

        let (files, programs) = index.query("cpk", 10, 10);
        let names: Vec<&str> = files.iter().map(|f| f.name.as_str()).collect();
        // Ni node_modules, ni la caché (target), ni los temporales de Office
        assert_eq!(names.len(), 3, "{names:?}");
        assert!(names.contains(&"Reporte_CPK_diciembre.xlsx") && names.contains(&"calculo_cpk.py") && names.contains(&"programa-cpk"));
        let report = files.iter().find(|f| f.name.starts_with("Reporte")).unwrap();
        assert_eq!(report.folder, "Pruebas › Trabajo › SMT");
        assert!(report.path.ends_with(r"Trabajo\SMT\Reporte_CPK_diciembre.xlsx"));
        assert!(files.iter().find(|f| f.name == "programa-cpk").unwrap().is_folder);

        // El programa se llama por su descripción; el desinstalador y el ayudante no están
        assert_eq!(programs.len(), 0);
        let (_, programs) = index.query("mi editor", 10, 10);
        assert_eq!(programs.len(), 1);
        assert!(programs[0].path.ends_with(r"bin\editor.exe"));
        assert_eq!(index.program_count(), 1);
        // Buscarlo por el nombre del archivo también vale
        assert_eq!(index.query("editor.", 10, 10).1.len(), 0);
        assert_eq!(index.query("editor", 10, 10).1.len(), 1);

        // Una letra no busca archivos (casaría con casi todo)
        assert!(index.query("c", 10, 10).0.is_empty());
        // Lo leído se recuerda: en la siguiente vuelta no se vuelve a abrir
        assert_eq!(descriptions.len(), 1);
        let again = Programs::build(&[root.join("Programas")], &mut descriptions, |_| panic!("ya estaba leído"), &stop);
        assert_eq!(again.count(), 1);
        // Un programa de consola (o sin icono) no es una app
        let console = Programs::build(&[root.join("Programas")], &mut Descriptions::new(), |_| ExeInfo { app: false, description: None }, &stop);
        assert_eq!(console.count(), 0);
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn whole_drives_skip_windows_programs_games_and_tool_data() {
        let root = sample(
            "drive",
            &[
                "Windows/System32/informe.dll",
                "Program Files/Editor/informe.exe",
                ".rustup/toolchains/informe.txt",
                "Juegos/steamapps/common/Juego/informe.pak",
                "Fotos/.miniaturas/informe.jpg",
                "Fotos/informe.jpg",
                "Proyectos/.gitignore",
                "Proyectos/Windows/informe.md",
            ],
        );
        let stop = AtomicBool::new(false);
        let at = |drive| index_of(vec![Tree::walk(Root { path: root.clone(), name: "D:".into() }, &WalkRules { drive, ..WalkRules::default() }, &stop)]);
        // Un disco entero: solo lo tuyo (Windows dentro de otra carpeta sí cuenta, y un archivo con punto también)
        let drive = at(true);
        assert_eq!(names(&drive, "informe"), ["informe.jpg", "informe.md"]);
        assert_eq!(names(&drive, "gitignore"), [".gitignore"]);
        assert_eq!(drive.query("informe.jpg", 5, 0).0[0].folder, "D: › Fotos");
        // Una carpeta elegida: todo menos las bibliotecas de juegos
        assert_eq!(names(&at(false), "informe").len(), 6);
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn other_roots_are_left_to_their_own_tree() {
        let root = sample("nested", &["Docs/nota.txt", "Otros/nota-vieja.txt"]);
        let stop = AtomicBool::new(false);
        let exclude = HashSet::from([root.join("Docs").to_string_lossy().to_lowercase()]);
        let outer = Tree::walk(Root { path: root.clone(), name: "C:".into() }, &WalkRules { exclude, ..WalkRules::default() }, &stop);
        let inner = Tree::walk(Root { path: root.join("Docs"), name: "Documentos".into() }, &WalkRules { boost: HOME_BOOST, ..WalkRules::default() }, &stop);
        let index = index_of(vec![outer, inner]);
        // La carpeta sale (se puede buscar), lo de dentro una sola vez y con el nombre de su raíz
        assert_eq!(names(&index, "docs"), ["Docs"]);
        let notes = index.query("nota", 10, 0).0;
        assert_eq!(notes.len(), 2);
        assert_eq!((notes[0].name.as_str(), notes[0].folder.as_str()), ("nota.txt", "Documentos"));
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn a_match_stays_inside_one_name() {
        // Seguidos en el índice: «ca» y «fe» no son «cafe», y «xa» no se come el principio de «xaab»
        let root = sample("span", &["ca", "fe", "xa", "xaab"]);
        let stop = AtomicBool::new(false);
        let index = index_of(vec![Tree::walk(Root { path: root.clone(), name: "E:".into() }, &WalkRules::default(), &stop)]);
        assert!(names(&index, "cafe").is_empty());
        assert_eq!(names(&index, "aa"), ["xaab"]);
        assert_eq!(names(&index, "xa"), ["xa", "xaab"]);
        // Ni con el separador en lo que se busca («xa» y «xaab» van seguidos)
        assert!(names(&index, "a\0x").is_empty());
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn a_full_index_says_so() {
        let root = sample("full", &["a.txt", "b.txt", "c.txt"]);
        let stop = AtomicBool::new(false);
        let tree = Tree::walk(Root { path: root.clone(), name: "E:".into() }, &WalkRules { budget: 2, ..WalkRules::default() }, &stop);
        assert!(tree.count() == 2 && tree.truncated());
        assert!(index_of(vec![tree]).truncated());
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn changes_that_matter() {
        let none: &[String] = &[];
        assert!(relevant_change(r"Fotos\viaje.jpg", false, none));
        assert!(relevant_change("", false, none));
        // Lo que el recorrido se salta
        for skipped in [r"node_modules\x.js", r"web\node_modules\x.js", r"Juegos\SteamApps\common\x.pak", r"Trabajo\~$Reporte.xlsx", "$Recycle.Bin"] {
            assert!(!relevant_change(skipped, false, none), "{skipped}");
        }
        // Descargas a medias y temporales: el nombre final sí cuenta
        assert!(!relevant_change(r"Descargas\video.mp4.crdownload", false, none) && !relevant_change(r"x\informe.tmp", false, none));
        assert!(relevant_change(r"Descargas\video.mp4", false, none));
        // En un disco entero, también Windows, lo de las apps y las carpetas con punto (no los archivos)
        for skipped in [r"Windows\Temp\x.log", r"Users\ana\AppData\Local\x", r".rustup\x", r"Users\ana\NTUSER.DAT{x}.TM.blf"] {
            assert!(!relevant_change(skipped, true, none), "{skipped}");
        }
        assert!(relevant_change(r"Windows\x.txt", false, none) && relevant_change(r".rustup\x", false, none));
        assert!(relevant_change(r"Proyectos\.gitignore", true, none));
        // Lo de otra raíz lo ve su vigilante (no lo que empieza igual)
        let docs = ["users\\ana\\documents".to_string()];
        assert!(!relevant_change(r"Users\Ana\Documents\x.txt", true, &docs) && !relevant_change(r"Users\Ana\Documents", true, &docs));
        assert!(relevant_change(r"Users\Ana\Documents2\x.txt", true, &docs));
    }
}
