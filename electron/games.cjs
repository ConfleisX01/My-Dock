const { app, shell } = require("electron");
const { execFile, spawn } = require("child_process");
const fs = require("fs/promises");
const path = require("path");
const steam = require("./steam.cjs");

// Juegos instalados de Steam, Epic Games y GOG en una sola lista para el lanzador.
// La UI solo conoce ids ("steam:730", "epic:<AppName>", "gog:<id>"): para lanzar, el id se busca
// en la lista leída aquí; nunca se acepta una ruta ni una URL de fuera.

const LIST_TTL_MS = 30_000;
const EPIC_MANIFESTS = "C:\\ProgramData\\Epic\\EpicGamesLauncher\\Data\\Manifests";
const SAFE_ID = /^[\w.-]{1,128}$/;

let cache = { at: 0, games: [], launchers: new Map() }; // id -> () => Promise

const exists = (p) => fs.access(p).then(() => true, () => false);

// ---------------------------------------------------------------------------
// Steam: horas jugadas y última partida (userdata/<cuenta>/config/localconfig.vdf)
// ---------------------------------------------------------------------------

/** KeyValues de Valve en texto: "clave" "valor" y "clave" { ... } */
function parseVdf(text) {
    const root = {};
    const stack = [root];
    const re = /"((?:\\.|[^"\\])*)"|([{}])/g;
    let key = null;
    for (let m = re.exec(text); m; m = re.exec(text)) {
        const top = stack[stack.length - 1];
        if (m[2] === "{") {
            const child = {};
            if (key !== null) top[key] = child;
            stack.push(child);
            key = null;
        } else if (m[2] === "}") {
            if (stack.length > 1) stack.pop();
            key = null;
        } else if (key === null) {
            key = m[1];
        } else {
            top[key] = m[1];
            key = null;
        }
    }
    return root;
}

// Todos los bloques "apps" con entradas numéricas (appid -> { LastPlayed, Playtime })
function collectApps(node, out) {
    for (const [k, v] of Object.entries(node)) {
        if (!v || typeof v !== "object") continue;
        if (k.toLowerCase() === "apps") {
            for (const [appid, data] of Object.entries(v)) {
                if (!/^\d+$/.test(appid) || !data || typeof data !== "object") continue;
                const lastPlayed = Number(data.LastPlayed ?? data.lastplayed ?? 0) * 1000;
                const playtime = Number(data.Playtime ?? data.playtime ?? 0);
                const prev = out.get(appid);
                out.set(appid, {
                    lastPlayed: Math.max(prev?.lastPlayed ?? 0, lastPlayed || 0),
                    playtime: Math.max(prev?.playtime ?? 0, playtime || 0),
                });
            }
        }
        collectApps(v, out);
    }
}

async function steamStats() {
    const stats = new Map();
    const root = await steam.getSteamPath();
    if (!root) return stats;
    let users = [];
    try {
        users = await fs.readdir(path.join(root, "userdata"));
    } catch {
        return stats;
    }
    // Todas las cuentas del equipo: se queda el dato más reciente / mayor de cada juego
    for (const user of users.filter((u) => /^\d+$/.test(u))) {
        try {
            const text = await fs.readFile(path.join(root, "userdata", user, "config", "localconfig.vdf"), "utf8");
            collectApps(parseVdf(text), stats);
        } catch {
            /* cuenta sin configuración local */
        }
    }
    return stats;
}

async function steamGames(launchers) {
    const [games, stats] = await Promise.all([steam.getGames(), steamStats()]);
    return games.map((g) => {
        const s = stats.get(g.id);
        const id = `steam:${g.id}`;
        launchers.set(id, () => steam.launch(g.id));
        return {
            id,
            store: "steam",
            name: g.name,
            lastPlayed: Math.max((g.lastPlayed || 0) * 1000, s?.lastPlayed ?? 0),
            playtimeMin: s?.playtime || null,
            coverUrl: g.coverUrl,
            iconUrl: null,
        };
    });
}

// ---------------------------------------------------------------------------
// Epic Games: un .item (JSON) por instalación
// ---------------------------------------------------------------------------

async function exeIcon(file) {
    try {
        const icon = await app.getFileIcon(file, { size: "large" });
        return icon.isEmpty() ? null : icon.toDataURL();
    } catch {
        return null;
    }
}

async function epicGames(launchers) {
    let files = [];
    try {
        files = (await fs.readdir(EPIC_MANIFESTS)).filter((f) => f.endsWith(".item"));
    } catch {
        return []; // Epic no está instalado
    }
    const games = await Promise.all(
        files.map(async (f) => {
            try {
                const m = JSON.parse(await fs.readFile(path.join(EPIC_MANIFESTS, f), "utf8"));
                const isGame = Array.isArray(m.AppCategories) && m.AppCategories.includes("games");
                // Fuera: instalaciones a medias, DLC (su juego principal es otro) y lo que no es un juego (Unreal Engine)
                if (!isGame || m.bIsIncompleteInstall || (m.MainGameAppName && m.MainGameAppName !== m.AppName)) return null;
                if (![m.AppName, m.CatalogNamespace, m.CatalogItemId].every((v) => typeof v === "string" && SAFE_ID.test(v))) return null;
                const exe = m.InstallLocation && m.LaunchExecutable ? path.join(m.InstallLocation, m.LaunchExecutable) : null;
                if (exe && !(await exists(exe))) return null; // carpeta borrada a mano

                const id = `epic:${m.AppName}`;
                // Como el propio launcher: así se aplican actualizaciones, la nube y los logros
                const uri = `com.epicgames.launcher://apps/${encodeURIComponent(`${m.CatalogNamespace}:${m.CatalogItemId}:${m.AppName}`)}?action=launch&silent=true`;
                launchers.set(id, () => shell.openExternal(uri));
                return {
                    id,
                    store: "epic",
                    name: String(m.DisplayName || m.AppName),
                    lastPlayed: 0, // Epic no lo guarda en local
                    playtimeMin: null,
                    coverUrl: null,
                    iconUrl: exe ? await exeIcon(exe) : null,
                };
            } catch {
                return null;
            }
        })
    );
    return games.filter(Boolean);
}

// ---------------------------------------------------------------------------
// GOG: HKLM\SOFTWARE\WOW6432Node\GOG.com\Games\<id> (gameName, exe, path, dependsOn)
// ---------------------------------------------------------------------------

function gogGames(launchers) {
    return new Promise((resolve) => {
        execFile("reg", ["query", "HKLM\\SOFTWARE\\WOW6432Node\\GOG.com\\Games", "/s"], { windowsHide: true, maxBuffer: 4 * 1024 * 1024 }, async (err, stdout) => {
            if (err || !stdout) return resolve([]); // GOG no está instalado
            const entries = [];
            let current = null;
            for (const line of stdout.split(/\r?\n/)) {
                const key = /\\GOG\.com\\Games\\(\d+)\s*$/i.exec(line);
                if (key) {
                    current = { gameId: key[1] };
                    entries.push(current);
                    continue;
                }
                const value = /^\s+(\w+)\s+REG_\w+\s+(.*)$/.exec(line);
                if (value && current) current[value[1].toLowerCase()] = value[2].trim();
            }

            const games = [];
            for (const e of entries) {
                // dependsOn: es un DLC de otro juego
                if (!e.gamename || !e.exe || e.dependson || !(await exists(e.exe))) continue;
                const id = `gog:${e.gameId}`;
                const cwd = e.path && (await exists(e.path)) ? e.path : path.dirname(e.exe);
                // Desde su carpeta: muchos juegos buscan sus archivos junto al ejecutable
                launchers.set(id, async () => spawn(e.exe, [], { cwd, detached: true, stdio: "ignore" }).unref());
                games.push({ id, store: "gog", name: e.gamename, lastPlayed: 0, playtimeMin: null, coverUrl: null, iconUrl: await exeIcon(e.exe) });
            }
            resolve(games);
        });
    });
}

// ---------------------------------------------------------------------------

async function getGames() {
    if (Date.now() - cache.at < LIST_TTL_MS) return cache.games;
    const launchers = new Map();
    const lists = await Promise.all([steamGames(launchers), epicGames(launchers), gogGames(launchers)].map((p) => p.catch(() => [])));
    // Jugados más recientemente primero; el resto, por nombre
    const games = lists.flat().sort((a, b) => b.lastPlayed - a.lastPlayed || a.name.localeCompare(b.name, "es"));
    cache = { at: Date.now(), games, launchers };
    return games;
}

async function launch(id) {
    if (typeof id !== "string") throw new Error("Juego no válido");
    if (!cache.launchers.has(id)) await getGames().catch(() => {});
    const run = cache.launchers.get(id);
    if (!run) throw new Error("No se encontró el juego");
    await run();
}

module.exports = { getGames, launch, parseVdf };
