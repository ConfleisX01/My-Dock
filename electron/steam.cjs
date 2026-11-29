// steam.cjs
const { execFile } = require("child_process");
const { shell } = require("electron");
const fs = require("fs/promises");
const path = require("path");

const IGNORED_APPIDS = new Set(["228980"]); // Steamworks Common Redistributables
const IGNORED_NAMES = /^(Steamworks|Steam Linux Runtime|Proton|Steam Controller)/i;
const LIST_TTL_MS = 30_000;

let steamPath = null;
let gamesCache = { at: 0, data: [] };
const coverCache = new Map(); // appid -> ruta | null

const exists = (p) => fs.access(p).then(() => true, () => false);

/** Ruta de Steam desde el registro, con rutas por defecto como respaldo */
function getSteamPath() {
    if (steamPath) return Promise.resolve(steamPath);

    return new Promise((resolve) => {
        execFile(
            "reg",
            ["query", "HKCU\\Software\\Valve\\Steam", "/v", "SteamPath"],
            { windowsHide: true },
            async (_err, stdout) => {
                const fromReg = stdout?.match(/SteamPath\s+REG_SZ\s+(.+)/i)?.[1]?.trim();
                const candidates = [
                    fromReg && path.normalize(fromReg),
                    "C:\\Program Files (x86)\\Steam",
                    "C:\\Program Files\\Steam",
                ].filter(Boolean);

                for (const c of candidates) {
                    if (await exists(path.join(c, "steamapps"))) {
                        steamPath = c;
                        return resolve(c);
                    }
                }
                resolve(null);
            },
        );
    });
}

/** Steam puede tener juegos en varios discos; libraryfolders.vdf los lista */
async function getLibraries(root) {
    const libs = new Set([root]);
    try {
        const vdf = await fs.readFile(path.join(root, "steamapps", "libraryfolders.vdf"), "utf8");
        for (const m of vdf.matchAll(/"path"\s+"([^"]+)"/g)) {
            libs.add(path.normalize(m[1].replace(/\\\\/g, "\\")));
        }
    } catch {
        /* sin libraryfolders: solo la biblioteca principal */
    }
    return [...libs];
}

const field = (text, key) => text.match(new RegExp(`"${key}"\\s+"([^"]*)"`, "i"))?.[1];

async function readManifests(library) {
    const dir = path.join(library, "steamapps");
    let files;
    try {
        files = await fs.readdir(dir);
    } catch {
        return [];
    }

    const games = await Promise.all(
        files
            .filter((f) => /^appmanifest_\d+\.acf$/.test(f))
            .map(async (f) => {
                try {
                    const text = await fs.readFile(path.join(dir, f), "utf8");
                    const id = field(text, "appid");
                    const name = field(text, "name");
                    const state = Number(field(text, "StateFlags") ?? 0);

                    // StateFlags & 4 = completamente instalado
                    if (!id || !name || !(state & 4)) return null;
                    if (IGNORED_APPIDS.has(id) || IGNORED_NAMES.test(name)) return null;

                    return { id, name, lastPlayed: Number(field(text, "LastPlayed") ?? 0) };
                } catch {
                    return null;
                }
            }),
    );

    return games.filter(Boolean);
}

/**
 * Las portadas están en appcache/librarycache. Dependiendo de la versión del cliente:
 *  - antigua: librarycache/<appid>_library_600x900.jpg
 *  - nueva:   librarycache/<appid>/<hash>/library_600x900.jpg
 */
async function findCover(appid) {
    if (coverCache.has(appid)) return coverCache.get(appid);

    const root = await getSteamPath();
    let found = null;

    if (root) {
        const base = path.join(root, "appcache", "librarycache");
        // Por preferencia: la vertical (600x900; en clientes nuevos "library_capsule", a veces con el
        // idioma: "_latam", "_spanish"...) y, si no, las cabeceras horizontales
        const wanted = [/^library_600x900\.jpg$/, /^library_capsule(_\w+)?\.jpg$/, /^header(_\w+)?\.jpg$/, /^library_header(_\w+)?\.jpg$/];

        const flat = path.join(base, `${appid}_library_600x900.jpg`);
        if (await exists(flat)) {
            found = flat;
        } else {
            const folder = path.join(base, String(appid));
            try {
                const entries = await fs.readdir(folder, { withFileTypes: true });
                const dirs = [folder, ...entries.filter((e) => e.isDirectory()).map((e) => path.join(folder, e.name))];

                const files = [];
                for (const d of dirs) {
                    const names = await fs.readdir(d).catch(() => []);
                    for (const name of names) files.push({ name, file: path.join(d, name) });
                }
                for (const pattern of wanted) {
                    const match = files.find((f) => pattern.test(f.name));
                    if (match) {
                        found = match.file;
                        break;
                    }
                }
            } catch {
                /* sin carpeta de portada */
            }
        }
    }

    coverCache.set(appid, found);
    return found;
}

async function getGames() {
    if (Date.now() - gamesCache.at < LIST_TTL_MS) return gamesCache.data;

    const root = await getSteamPath();
    if (!root) return [];

    const libraries = await getLibraries(root);
    const all = (await Promise.all(libraries.map(readManifests))).flat();

    // Sin duplicados, los jugados más recientemente primero
    const unique = [...new Map(all.map((g) => [g.id, g])).values()].sort(
        (a, b) => b.lastPlayed - a.lastPlayed || a.name.localeCompare(b.name),
    );

    const data = await Promise.all(
        unique.map(async (g) => ({
            ...g,
            coverUrl: (await findCover(g.id)) ? `steam-cover://app/${g.id}` : null,
        })),
    );

    gamesCache = { at: Date.now(), data };
    return data;
}

function launch(appid) {
    // Solo dígitos: evita inyectar otras URLs en openExternal
    if (!/^\d+$/.test(String(appid))) return Promise.reject(new Error("appid inválido"));
    return shell.openExternal(`steam://rungameid/${appid}`);
}

module.exports = { getGames, findCover, launch, getSteamPath };