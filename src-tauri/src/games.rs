//! Juegos instalados de Steam, Epic Games y GOG en una sola lista para el lanzador: port de
//! electron/games.cjs y electron/steam.cjs.
//!
//! La UI solo conoce ids ("steam:730", "epic:<AppName>", "gog:<id>"): para lanzar, el id se busca
//! en la lista leída aquí; nunca se acepta una ruta ni una URL de fuera.
//!
//! Las portadas de Steam se sirven en http://steam-cover.localhost/<appid> (protocolo propio, ver
//! lib.rs) y los iconos de Epic y GOG los saca el helper .NET (como la barra de apps).

use crate::apps::Apps;
use regex::Regex;
use serde::Serialize;
use serde_json::Value;
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::{Arc, LazyLock, Mutex};
use std::time::{Duration, Instant};
use winreg::RegKey;
use winreg::enums::{HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE};

const LIST_TTL: Duration = Duration::from_secs(30);
const EPIC_MANIFESTS: &str = r"C:\ProgramData\Epic\EpicGamesLauncher\Data\Manifests";
const GOG_GAMES_KEY: &str = r"SOFTWARE\WOW6432Node\GOG.com\Games";
const STEAM_IGNORED_APPIDS: [&str; 1] = ["228980"]; // Steamworks Common Redistributables
pub const COVER_SCHEME: &str = "steam-cover";

static SAFE_ID: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^[\w.-]{1,128}$").unwrap());
static STEAM_IGNORED_NAMES: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)^(Steamworks|Steam Linux Runtime|Proton|Steam Controller)").unwrap());
static DIGITS: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^\d+$").unwrap());

// --- KeyValues de Valve (VDF) --------------------------------------------------------------------

/// "clave" "valor" y "clave" { ... }
#[derive(Clone, Debug, PartialEq)]
pub enum Vdf {
    Str(String),
    Map(Vec<(String, Vdf)>),
}

impl Vdf {
    /// Primer hijo con esa clave (sin distinguir mayúsculas, como hace Steam)
    pub fn get(&self, key: &str) -> Option<&Vdf> {
        match self {
            Vdf::Map(items) => items.iter().find(|(k, _)| k.eq_ignore_ascii_case(key)).map(|(_, v)| v),
            Vdf::Str(_) => None,
        }
    }

    pub fn str(&self, key: &str) -> Option<&str> {
        match self.get(key)? {
            Vdf::Str(s) => Some(s),
            Vdf::Map(_) => None,
        }
    }

    fn items(&self) -> &[(String, Vdf)] {
        match self {
            Vdf::Map(items) => items,
            Vdf::Str(_) => &[],
        }
    }
}

enum Token {
    Str(String),
    Open,
    Close,
}

fn tokens(text: &str) -> Vec<Token> {
    let mut out = Vec::new();
    let mut chars = text.chars();
    while let Some(c) = chars.next() {
        match c {
            '{' => out.push(Token::Open),
            '}' => out.push(Token::Close),
            '"' => {
                let mut s = String::new();
                while let Some(c) = chars.next() {
                    match c {
                        '"' => break,
                        '\\' => match chars.next() {
                            Some('n') => s.push('\n'),
                            Some('t') => s.push('\t'),
                            Some(other @ ('\\' | '"')) => s.push(other),
                            Some(other) => {
                                s.push('\\');
                                s.push(other);
                            }
                            None => break,
                        },
                        _ => s.push(c),
                    }
                }
                out.push(Token::Str(s));
            }
            _ => {} // espacios, comentarios, lo que no esté entre comillas
        }
    }
    out
}

/// Tolerante como parseVdf de games.cjs: un archivo cortado da lo que se pudo leer
pub fn parse_vdf(text: &str) -> Vdf {
    let mut stack: Vec<(Option<String>, Vec<(String, Vdf)>)> = vec![(None, Vec::new())];
    let mut key: Option<String> = None;

    fn close(stack: &mut Vec<(Option<String>, Vec<(String, Vdf)>)>) {
        let (name, items) = stack.pop().unwrap();
        if let Some(name) = name {
            stack.last_mut().unwrap().1.push((name, Vdf::Map(items)));
        }
    }

    for token in tokens(text) {
        match token {
            Token::Open => stack.push((key.take(), Vec::new())),
            Token::Close => {
                if stack.len() > 1 {
                    close(&mut stack);
                }
                key = None;
            }
            Token::Str(s) => match key.take() {
                None => key = Some(s),
                Some(k) => stack.last_mut().unwrap().1.push((k, Vdf::Str(s))),
            },
        }
    }
    while stack.len() > 1 {
        close(&mut stack);
    }
    Vdf::Map(stack.pop().unwrap().1)
}

fn number(s: Option<&str>) -> u64 {
    s.and_then(|s| s.trim().parse::<f64>().ok()).filter(|n| n.is_finite() && *n > 0.0).map_or(0, |n| n as u64)
}

// --- Steam ---------------------------------------------------------------------------------------

#[derive(Clone, Copy, Debug, Default, PartialEq)]
struct SteamStats {
    last_played_ms: u64,
    playtime_min: u64,
}

/// Todos los bloques "apps" con entradas numéricas (appid -> { LastPlayed, Playtime })
fn collect_apps(node: &Vdf, out: &mut HashMap<String, SteamStats>) {
    for (key, value) in node.items() {
        if !matches!(value, Vdf::Map(_)) {
            continue;
        }
        if key.eq_ignore_ascii_case("apps") {
            for (appid, data) in value.items() {
                if !DIGITS.is_match(appid) || !matches!(data, Vdf::Map(_)) {
                    continue;
                }
                let entry = out.entry(appid.clone()).or_default();
                entry.last_played_ms = entry.last_played_ms.max(number(data.str("LastPlayed")) * 1000);
                entry.playtime_min = entry.playtime_min.max(number(data.str("Playtime")));
            }
        }
        collect_apps(value, out);
    }
}

/// Ruta de Steam desde el registro, con rutas por defecto como respaldo
fn steam_root() -> Option<PathBuf> {
    let from_registry = RegKey::predef(HKEY_CURRENT_USER)
        .open_subkey(r"Software\Valve\Steam")
        .and_then(|key| key.get_value::<String, _>("SteamPath"))
        .ok()
        .map(|p| PathBuf::from(p.replace('/', r"\")));
    from_registry
        .into_iter()
        .chain([PathBuf::from(r"C:\Program Files (x86)\Steam"), PathBuf::from(r"C:\Program Files\Steam")])
        .find(|p| p.join("steamapps").is_dir())
}

/// Cada "path" de libraryfolders.vdf (Steam puede tener juegos en varios discos)
fn collect_paths(node: &Vdf, out: &mut Vec<PathBuf>) {
    for (key, value) in node.items() {
        match value {
            Vdf::Str(path) if key.eq_ignore_ascii_case("path") => out.push(PathBuf::from(path)),
            Vdf::Map(_) => collect_paths(value, out),
            Vdf::Str(_) => {}
        }
    }
}

fn steam_libraries(root: &Path) -> Vec<PathBuf> {
    let mut libraries = vec![root.to_path_buf()];
    if let Ok(text) = fs::read_to_string(root.join("steamapps").join("libraryfolders.vdf")) {
        collect_paths(&parse_vdf(&text), &mut libraries);
    }
    let mut seen = Vec::new();
    libraries.retain(|p| {
        let key = p.to_string_lossy().to_lowercase();
        let new = !seen.contains(&key);
        seen.push(key);
        new
    });
    libraries
}

#[derive(Debug, PartialEq)]
struct SteamApp {
    id: String,
    name: String,
    last_played_s: u64,
    /// Carpeta dentro de steamapps/common
    install_dir: String,
}

/// appmanifest_<id>.acf -> juego, si está completamente instalado y no es una herramienta
fn steam_manifest(text: &str) -> Option<SteamApp> {
    let root = parse_vdf(text);
    let state = root.get("AppState").unwrap_or(&root);
    let id = state.str("appid")?.to_string();
    let name = state.str("name")?.to_string();
    // StateFlags & 4 = completamente instalado
    if !DIGITS.is_match(&id) || name.is_empty() || number(state.str("StateFlags")) & 4 == 0 {
        return None;
    }
    if STEAM_IGNORED_APPIDS.contains(&id.as_str()) || STEAM_IGNORED_NAMES.is_match(&name) {
        return None;
    }
    let install_dir = state.str("installdir").unwrap_or_default().to_string();
    Some(SteamApp { id, name, last_played_s: number(state.str("LastPlayed")), install_dir })
}

/// Juegos de una biblioteca, con su carpeta de instalación
fn steam_apps(library: &Path) -> Vec<(SteamApp, Option<PathBuf>)> {
    let dir = library.join("steamapps");
    let Ok(entries) = fs::read_dir(&dir) else { return Vec::new() };
    entries
        .flatten()
        .filter(|e| {
            let name = e.file_name().to_string_lossy().to_string();
            name.starts_with("appmanifest_") && name.ends_with(".acf")
        })
        .filter_map(|e| steam_manifest(&fs::read_to_string(e.path()).ok()?))
        .map(|app| {
            // Sin installdir (raro) no se puede reconocer al jugar: Path::join("") daría "common"
            let installed = Some(&app.install_dir).filter(|d| !d.is_empty()).map(|d| dir.join("common").join(d));
            (app, installed)
        })
        .collect()
}

/// Horas jugadas y última partida de todas las cuentas del equipo (userdata/<cuenta>/config/localconfig.vdf)
fn steam_stats(root: &Path) -> HashMap<String, SteamStats> {
    let mut stats = HashMap::new();
    let Ok(users) = fs::read_dir(root.join("userdata")) else { return stats };
    for user in users.flatten() {
        if !DIGITS.is_match(&user.file_name().to_string_lossy()) {
            continue;
        }
        if let Ok(text) = fs::read_to_string(user.path().join("config").join("localconfig.vdf")) {
            collect_apps(&parse_vdf(&text), &mut stats);
        }
    }
    stats
}

/// Portada en appcache/librarycache. Según la versión del cliente:
///  - antigua: librarycache/<appid>_library_600x900.jpg
///  - nueva:   librarycache/<appid>/<hash>/library_600x900.jpg (o library_capsule, header...)
pub fn find_cover(root: &Path, appid: &str) -> Option<PathBuf> {
    let base = root.join("appcache").join("librarycache");
    let flat = base.join(format!("{appid}_library_600x900.jpg"));
    if flat.is_file() {
        return Some(flat);
    }

    let folder = base.join(appid);
    let mut dirs = vec![folder.clone()];
    dirs.extend(fs::read_dir(&folder).ok()?.flatten().filter(|e| e.path().is_dir()).map(|e| e.path()));
    let files: Vec<(String, PathBuf)> = dirs
        .iter()
        .filter_map(|d| fs::read_dir(d).ok())
        .flat_map(|entries| entries.flatten())
        .filter(|e| e.path().is_file())
        .map(|e| (e.file_name().to_string_lossy().to_string(), e.path()))
        .collect();

    // Por preferencia: la vertical y, si no, las cabeceras horizontales
    let wanted = [
        r"^library_600x900\.jpg$",
        r"^library_capsule(_\w+)?\.jpg$",
        r"^header(_\w+)?\.jpg$",
        r"^library_header(_\w+)?\.jpg$",
    ];
    wanted.iter().find_map(|pattern| {
        let re = Regex::new(pattern).unwrap();
        files.iter().find(|(name, _)| re.is_match(name)).map(|(_, path)| path.clone())
    })
}

// --- Epic Games ----------------------------------------------------------------------------------

/// encodeURIComponent para los ids de Epic (ya validados con SAFE_ID: solo cambian los ":")
fn encode_component(s: &str) -> String {
    s.chars()
        .map(|c| if c.is_ascii_alphanumeric() || "-_.!~*'()".contains(c) { c.to_string() } else { format!("%{:02X}", c as u32) })
        .collect()
}

/// Un .item (JSON) por instalación -> juego, si es un juego completo y existe su ejecutable
fn epic_entry(m: &Value, exists: impl Fn(&Path) -> bool) -> Option<Found> {
    let is_game = m["AppCategories"].as_array().is_some_and(|c| c.iter().any(|v| v == "games"));
    let app_name = m["AppName"].as_str()?;
    let main_game = m["MainGameAppName"].as_str().filter(|s| !s.is_empty());
    // Fuera: instalaciones a medias, DLC (su juego principal es otro) y lo que no es un juego (Unreal Engine)
    if !is_game || m["bIsIncompleteInstall"] == true || main_game.is_some_and(|main| main != app_name) {
        return None;
    }
    let namespace = m["CatalogNamespace"].as_str()?;
    let item = m["CatalogItemId"].as_str()?;
    if ![app_name, namespace, item].iter().all(|v| SAFE_ID.is_match(v)) {
        return None;
    }

    let exe = match (m["InstallLocation"].as_str(), m["LaunchExecutable"].as_str()) {
        (Some(dir), Some(file)) if !dir.is_empty() && !file.is_empty() => Some(Path::new(dir).join(file)),
        _ => None,
    };
    if exe.as_ref().is_some_and(|e| !exists(e)) {
        return None; // carpeta borrada a mano
    }

    // Como el propio launcher: así se aplican actualizaciones, la nube y los logros
    let uri = format!(
        "com.epicgames.launcher://apps/{}?action=launch&silent=true",
        encode_component(&format!("{namespace}:{item}:{app_name}"))
    );
    let name = m["DisplayName"].as_str().filter(|s| !s.is_empty()).unwrap_or(app_name);
    Some(Found {
        game: Game::new(format!("epic:{app_name}"), "epic", name),
        launch: Launch::Url(uri),
        dir: m["InstallLocation"].as_str().filter(|d| !d.is_empty()).map(PathBuf::from),
        exe,
    })
}

fn epic_games() -> Vec<Found> {
    let Ok(entries) = fs::read_dir(EPIC_MANIFESTS) else { return Vec::new() }; // Epic no está instalado
    entries
        .flatten()
        .filter(|e| e.path().extension().is_some_and(|x| x == "item"))
        .filter_map(|e| {
            let manifest: Value = serde_json::from_str(&fs::read_to_string(e.path()).ok()?).ok()?;
            epic_entry(&manifest, Path::exists)
        })
        .collect()
}

// --- GOG -----------------------------------------------------------------------------------------

/// HKLM\SOFTWARE\WOW6432Node\GOG.com\Games\<id>
#[derive(Debug, Default)]
struct GogEntry {
    id: String,
    name: String,
    exe: String,
    path: String,
    depends_on: String,
}

fn gog_entry(e: &GogEntry, exists: impl Fn(&Path) -> bool) -> Option<Found> {
    // dependsOn: es un DLC de otro juego
    if !DIGITS.is_match(&e.id) || e.name.is_empty() || e.exe.is_empty() || !e.depends_on.trim().is_empty() {
        return None;
    }
    let exe = PathBuf::from(&e.exe);
    if !exists(&exe) {
        return None;
    }
    // Desde su carpeta: muchos juegos buscan sus archivos junto al ejecutable
    let cwd = Some(PathBuf::from(&e.path))
        .filter(|p| !e.path.is_empty() && exists(p))
        .or_else(|| exe.parent().map(Path::to_path_buf))?;
    Some(Found {
        game: Game::new(format!("gog:{}", e.id), "gog", &e.name),
        dir: Some(cwd.clone()),
        launch: Launch::Exe { exe: exe.clone(), cwd },
        exe: Some(exe),
    })
}

fn gog_games() -> Vec<Found> {
    let Ok(games) = RegKey::predef(HKEY_LOCAL_MACHINE).open_subkey(GOG_GAMES_KEY) else {
        return Vec::new(); // GOG no está instalado
    };
    games
        .enum_keys()
        .flatten()
        .filter_map(|id| {
            let key = games.open_subkey(&id).ok()?;
            let value = |name: &str| key.get_value::<String, _>(name).unwrap_or_default().trim().to_string();
            let entry = GogEntry {
                name: value("gameName"),
                exe: value("exe"),
                path: value("path"),
                depends_on: value("dependsOn"),
                id,
            };
            gog_entry(&entry, Path::exists)
        })
        .collect()
}

// --- Lista y lanzamiento -------------------------------------------------------------------------

/// Lo que ve la UI (src/types/games.ts)
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Game {
    id: String,
    store: &'static str,
    name: String,
    /// ms; 0 si nunca se jugó o la tienda no lo guarda (Epic, GOG)
    last_played: u64,
    playtime_min: Option<u64>,
    cover_url: Option<String>,
    icon_url: Option<String>,
}

impl Game {
    fn new(id: String, store: &'static str, name: &str) -> Self {
        Self { id, store, name: name.to_string(), last_played: 0, playtime_min: None, cover_url: None, icon_url: None }
    }
}

#[derive(Clone, Debug, PartialEq)]
enum Launch {
    /// steam://… o com.epicgames.launcher://…
    Url(String),
    Exe { exe: PathBuf, cwd: PathBuf },
}

struct Found {
    game: Game,
    launch: Launch,
    /// Para pedir su icono al helper (Epic, GOG)
    exe: Option<PathBuf>,
    /// Carpeta de instalación: un proceso que corre desde dentro es este juego (modo juego)
    dir: Option<PathBuf>,
}

fn steam_games(root: Option<&Path>) -> Vec<Found> {
    let Some(root) = root else { return Vec::new() };
    let stats = steam_stats(root);
    // Sin duplicados (el mismo juego en dos bibliotecas)
    let mut unique: HashMap<String, (SteamApp, Option<PathBuf>)> = HashMap::new();
    for (app, dir) in steam_libraries(root).iter().flat_map(|lib| steam_apps(lib)) {
        unique.insert(app.id.clone(), (app, dir));
    }
    unique
        .into_values()
        .map(|(app, dir)| {
            let s = stats.get(&app.id).copied().unwrap_or_default();
            let mut game = Game::new(format!("steam:{}", app.id), "steam", &app.name);
            game.last_played = (app.last_played_s * 1000).max(s.last_played_ms);
            game.playtime_min = Some(s.playtime_min).filter(|&m| m > 0);
            game.cover_url = find_cover(root, &app.id).map(|_| format!("http://{COVER_SCHEME}.localhost/{}", app.id));
            Found { game, launch: Launch::Url(format!("steam://rungameid/{}", app.id)), exe: None, dir }
        })
        .collect()
}

#[derive(Default)]
struct Cache {
    at: Option<Instant>,
    games: Vec<Game>,
    launchers: HashMap<String, Launch>,
    /// Carpeta de instalación (en minúsculas y con "\" al final) e índice en `games`
    dirs: Vec<(String, usize)>,
}

/// "C:\Juegos\X" -> "c:\juegos\x\": para comparar prefijos sin que "x" case con "x2"
fn dir_key(dir: &Path) -> String {
    let mut key = dir.to_string_lossy().replace('/', r"\").to_lowercase();
    if !key.ends_with('\\') {
        key.push('\\');
    }
    key
}

/// El juego cuya carpeta contiene `exe` (la más concreta, por si una está dentro de otra)
fn game_for_exe(dirs: &[(String, usize)], exe: &Path) -> Option<usize> {
    let exe = exe.to_string_lossy().replace('/', r"\").to_lowercase();
    dirs.iter().filter(|(dir, _)| exe.starts_with(dir.as_str())).max_by_key(|(dir, _)| dir.len()).map(|&(_, i)| i)
}

pub struct Games {
    apps: Arc<Apps>,
    cache: tokio::sync::Mutex<Cache>,
    /// Icono de cada ejecutable (no cambia: no hace falta pedirlo cada 30 s)
    icons: Mutex<HashMap<PathBuf, Option<String>>>,
    /// Portada de cada appid, para el protocolo steam-cover
    covers: Mutex<HashMap<String, Option<PathBuf>>>,
}

pub fn start(apps: Arc<Apps>) -> Arc<Games> {
    Arc::new(Games { apps, cache: tokio::sync::Mutex::default(), icons: Mutex::default(), covers: Mutex::default() })
}

impl Games {
    /// Jugados más recientemente primero; el resto, por nombre (el puente reordena con el
    /// localeCompare("es") del navegador)
    pub async fn list(&self) -> Vec<Game> {
        let mut cache = self.cache.lock().await;
        if cache.at.is_some_and(|at| at.elapsed() < LIST_TTL) {
            return cache.games.clone();
        }

        let found = tauri::async_runtime::spawn_blocking(|| {
            let root = steam_root();
            let mut all = steam_games(root.as_deref());
            all.extend(epic_games());
            all.extend(gog_games());
            all
        })
        .await
        .unwrap_or_default();

        let mut games = Vec::with_capacity(found.len());
        let mut launchers = HashMap::new();
        let mut game_dirs = HashMap::new();
        for Found { mut game, launch, exe, dir } in found {
            if let Some(exe) = exe {
                game.icon_url = self.exe_icon(&exe).await;
            }
            launchers.insert(game.id.clone(), launch);
            if let Some(dir) = dir {
                game_dirs.insert(game.id.clone(), dir_key(&dir));
            }
            games.push(game);
        }
        games.sort_by(|a, b| b.last_played.cmp(&a.last_played).then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase())));
        let dirs = games.iter().enumerate().filter_map(|(i, g)| Some((game_dirs.remove(&g.id)?, i))).collect();

        *cache = Cache { at: Some(Instant::now()), games: games.clone(), launchers, dirs };
        games
    }

    /// El juego instalado al que pertenece este ejecutable, si lo hay (modo juego)
    pub async fn find_by_exe(&self, exe: &Path) -> Option<Game> {
        self.list().await; // al día (la lista dura LIST_TTL)
        let cache = self.cache.lock().await;
        game_for_exe(&cache.dirs, exe).map(|i| cache.games[i].clone())
    }

    /// Icono de un ejecutable (data URL), de caché si ya se pidió
    pub async fn exe_icon(&self, exe: &Path) -> Option<String> {
        if let Some(icon) = self.icons.lock().unwrap().get(exe) {
            return icon.clone();
        }
        let icon = self.apps.file_icon(&exe.to_string_lossy()).await.as_str().map(String::from);
        self.icons.lock().unwrap().insert(exe.to_path_buf(), icon.clone());
        icon
    }

    pub async fn launch(&self, id: &str) -> Result<(), String> {
        let known = self.cache.lock().await.launchers.get(id).cloned();
        let launch = match known {
            Some(launch) => launch,
            None => {
                self.cache.lock().await.at = None; // juego nuevo: se vuelve a leer la lista
                self.list().await;
                self.cache.lock().await.launchers.get(id).cloned().ok_or("No se encontró el juego")?
            }
        };
        match launch {
            Launch::Url(url) => tauri_plugin_opener::open_url(url, None::<&str>).map_err(|e| e.to_string()),
            Launch::Exe { exe, cwd } => Command::new(exe)
                .current_dir(cwd)
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .spawn()
                .map(drop)
                .map_err(|e| e.to_string()),
        }
    }

    /// Portada para el protocolo steam-cover (solo appids numéricos)
    pub fn cover(&self, appid: &str) -> Option<PathBuf> {
        if !DIGITS.is_match(appid) {
            return None;
        }
        if let Some(found) = self.covers.lock().unwrap().get(appid) {
            return found.clone();
        }
        let found = steam_root().and_then(|root| find_cover(&root, appid));
        self.covers.lock().unwrap().insert(appid.to_string(), found.clone());
        found
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn vdf() {
        let text = r#"
            "UserLocalConfigStore"
            {
                "Software" { "Valve" { "Steam" {
                    "apps" {
                        "730" { "LastPlayed" "1700000000" "Playtime" "125" }
                        "570" { "lastplayed" "1600000000" }
                        "nope" { "Playtime" "9" }
                    }
                } } }
                "other" { "Apps" { "730" { "Playtime" "200" } } }
                "path" "D:\\Juegos\\Steam"
                "quote" "dice \"hola\""
            }
        "#;
        let root = parse_vdf(text);
        let store = root.get("userlocalconfigstore").unwrap();
        assert_eq!(store.str("path"), Some(r"D:\Juegos\Steam"));
        assert_eq!(store.str("quote"), Some(r#"dice "hola""#));

        let mut stats = HashMap::new();
        collect_apps(&root, &mut stats);
        // De dos bloques "apps", el mayor de cada dato
        assert_eq!(stats["730"], SteamStats { last_played_ms: 1_700_000_000_000, playtime_min: 200 });
        assert_eq!(stats["570"], SteamStats { last_played_ms: 1_600_000_000_000, playtime_min: 0 });
        assert!(!stats.contains_key("nope"));

        let mut paths = Vec::new();
        collect_paths(&root, &mut paths);
        assert_eq!(paths, [PathBuf::from(r"D:\Juegos\Steam")]);

        // Cortado a medias: lo que se pudo leer
        assert_eq!(parse_vdf(r#""a" { "b" "1""#).get("a").unwrap().str("b"), Some("1"));
    }

    #[test]
    fn manifests() {
        let acf = |flags: u32, name: &str, id: &str| {
            format!(r#""AppState" {{ "appid" "{id}" "name" "{name}" "StateFlags" "{flags}" "installdir" "Counter-Strike Global Offensive" "LastPlayed" "1700000000" "UserConfig" {{ "name" "otro" }} }}"#)
        };
        assert_eq!(
            steam_manifest(&acf(4, "Counter-Strike 2", "730")),
            Some(SteamApp {
                id: "730".into(),
                name: "Counter-Strike 2".into(),
                last_played_s: 1_700_000_000,
                install_dir: "Counter-Strike Global Offensive".into(),
            })
        );
        assert!(steam_manifest(&acf(1026, "Descargando", "1")).is_none()); // sin el bit 4
        assert!(steam_manifest(&acf(6, "Steamworks Common Redistributables", "228980")).is_none());
        assert!(steam_manifest(&acf(4, "Proton 9.0", "2805730")).is_none());
        assert!(steam_manifest(&acf(4, "Raro", "12a")).is_none());
    }

    #[test]
    fn epic() {
        let base = json!({
            "AppName": "Fortnite", "DisplayName": "Fortnite", "CatalogNamespace": "fn", "CatalogItemId": "4fe75bbc",
            "AppCategories": ["public", "games", "applications"], "InstallLocation": r"C:\Juegos\Fortnite",
            "LaunchExecutable": r"FortniteGame\Binaries\Win64\FortniteLauncher.exe", "MainGameAppName": "Fortnite",
        });
        let found = epic_entry(&base, |_| true).unwrap();
        assert_eq!(found.game.id, "epic:Fortnite");
        assert_eq!(found.launch, Launch::Url("com.epicgames.launcher://apps/fn%3A4fe75bbc%3AFortnite?action=launch&silent=true".into()));
        assert!(found.exe.unwrap().ends_with("FortniteLauncher.exe"));
        assert_eq!(found.dir, Some(PathBuf::from(r"C:\Juegos\Fortnite")));

        let with = |patch: Value| {
            let mut m = base.clone();
            m.as_object_mut().unwrap().extend(patch.as_object().unwrap().clone());
            m
        };
        assert!(epic_entry(&base, |_| false).is_none()); // ejecutable borrado
        assert!(epic_entry(&with(json!({ "AppCategories": ["engines"] })), |_| true).is_none());
        assert!(epic_entry(&with(json!({ "bIsIncompleteInstall": true })), |_| true).is_none());
        assert!(epic_entry(&with(json!({ "MainGameAppName": "OtroJuego" })), |_| true).is_none()); // DLC
        assert!(epic_entry(&with(json!({ "CatalogItemId": "a/../b" })), |_| true).is_none());
    }

    #[test]
    fn gog() {
        let entry = GogEntry {
            id: "1207658924".into(),
            name: "The Witcher".into(),
            exe: r"C:\GOG\Witcher\witcher.exe".into(),
            path: r"C:\GOG\Witcher".into(),
            ..Default::default()
        };
        let found = gog_entry(&entry, |_| true).unwrap();
        assert_eq!(found.game.id, "gog:1207658924");
        assert_eq!(found.launch, Launch::Exe { exe: entry.exe.clone().into(), cwd: PathBuf::from(r"C:\GOG\Witcher") });
        // Sin "path" válido: desde la carpeta del ejecutable
        let no_path = GogEntry { path: String::new(), ..entry };
        assert!(matches!(gog_entry(&no_path, |_| true).unwrap().launch, Launch::Exe { cwd, .. } if cwd == Path::new(r"C:\GOG\Witcher")));
        let dlc = GogEntry { depends_on: "1207658924".into(), id: "1".into(), ..no_path };
        assert!(gog_entry(&dlc, |_| true).is_none());
    }

    #[test]
    fn exe_to_game() {
        let dirs = vec![
            (dir_key(Path::new(r"D:\SteamLibrary\steamapps\common\Elden Ring")), 0),
            (dir_key(Path::new(r"C:\Juegos\X")), 1),
            (dir_key(Path::new(r"C:\Juegos\X\Mods\Y")), 2),
        ];
        assert_eq!(game_for_exe(&dirs, Path::new(r"d:\steamlibrary\steamapps\common\ELDEN RING\Game\eldenring.exe")), Some(0));
        assert_eq!(game_for_exe(&dirs, Path::new(r"C:\Juegos\X\x.exe")), Some(1));
        assert_eq!(game_for_exe(&dirs, Path::new(r"C:\Juegos\X\Mods\Y\y.exe")), Some(2)); // la más concreta
        assert_eq!(game_for_exe(&dirs, Path::new(r"C:\Juegos\X2\x.exe")), None); // no es "X"
        assert_eq!(game_for_exe(&dirs, Path::new(r"C:\Windows\explorer.exe")), None);
    }

    #[test]
    fn covers() {
        let root = std::env::temp_dir().join(format!("mydock-covers-{}", std::process::id()));
        let cache = root.join("appcache").join("librarycache");
        fs::create_dir_all(cache.join("730").join("abc123")).unwrap();
        fs::write(cache.join("730").join("abc123").join("header.jpg"), b"h").unwrap();
        fs::write(cache.join("730").join("library_capsule_latam.jpg"), b"c").unwrap();
        fs::write(cache.join("570_library_600x900.jpg"), b"v").unwrap();

        assert!(find_cover(&root, "730").unwrap().ends_with("library_capsule_latam.jpg")); // la vertical antes que la cabecera
        assert!(find_cover(&root, "570").unwrap().ends_with("570_library_600x900.jpg"));
        assert!(find_cover(&root, "999").is_none());
        fs::remove_dir_all(&root).unwrap();
    }

    /// Lee los juegos reales (sin helper: sin iconos):  cargo test --lib games -- --ignored --nocapture
    #[test]
    #[ignore = "lee los juegos instalados"]
    fn system_games() {
        let root = steam_root();
        let steam = steam_games(root.as_deref());
        let covers = steam.iter().filter(|f| f.game.cover_url.is_some()).count();
        println!("Steam en {root:?}: {} juegos ({covers} con portada)", steam.len());
        let epic = epic_games();
        let gog = gog_games();
        println!("Epic: {} juegos", epic.len());
        println!("GOG: {} juegos", gog.len());

        // Modo juego: cada juego necesita su carpeta (y que exista) para reconocerlo al jugar
        let all: Vec<&Found> = steam.iter().chain(&epic).chain(&gog).collect();
        let missing: Vec<&str> = all.iter().filter(|f| !f.dir.as_ref().is_some_and(|d| d.is_dir())).map(|f| f.game.name.as_str()).collect();
        println!("Con carpeta: {}/{}; sin ella: {missing:?}", all.len() - missing.len(), all.len());
    }
}
