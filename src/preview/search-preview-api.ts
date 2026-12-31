// dockApi de mentira para la vista previa del buscador (search-preview.html): apps, archivos y
// juegos inventados. Se importa lo primero, antes que los stores. Ninguna acción hace nada de
// verdad: abrir, apagar o copiar solo responden que sí.
import { fold } from "@/lib/text";
import { fakeWallpaperApi } from "./fake-wallpaper";
import type { InstalledApp, OpenWindow, PinnedApp } from "@/types/apps";
import type { Game } from "@/types/games";
import type { FileHit, ProgramHit, SearchDrive, SearchPatch, SearchState } from "@/types/search";

const svg = (body: string) =>
    `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96" viewBox="0 0 96 96">${body}</svg>`)}`;

const appIcon = (letters: string, color: string) =>
    svg(`<rect x="6" y="6" width="84" height="84" rx="22" fill="${color}"/><text x="48" y="61" font-family="Segoe UI, Arial, sans-serif" font-size="32" font-weight="700" fill="#fff" text-anchor="middle">${letters}</text>`);

const docIcon = (color: string, label: string) =>
    svg(`<path d="M24 8h34l20 20v56a6 6 0 0 1-6 6H24a6 6 0 0 1-6-6V14a6 6 0 0 1 6-6z" fill="#f4f4f5"/><path d="M58 8v20h20" fill="#d4d4d8"/><rect x="10" y="50" width="58" height="26" rx="5" fill="${color}"/><text x="39" y="69" font-family="Segoe UI, Arial, sans-serif" font-size="15" font-weight="700" fill="#fff" text-anchor="middle">${label}</text>`);

const FOLDER_ICON = svg(`<path d="M8 26a8 8 0 0 1 8-8h22l8 8h34a8 8 0 0 1 8 8v40a8 8 0 0 1-8 8H16a8 8 0 0 1-8-8z" fill="#d99f22"/><path d="M8 38h80v36a8 8 0 0 1-8 8H16a8 8 0 0 1-8-8z" fill="#f5c84c"/>`);

const EXT_ICONS: Record<string, string> = {
    xlsx: docIcon("#1d7a45", "XLS"),
    docx: docIcon("#1d4ed8", "DOC"),
    pdf: docIcon("#c4302b", "PDF"),
    md: docIcon("#52525b", "MD"),
    json: docIcon("#a16207", "{ }"),
    png: docIcon("#7c3aed", "PNG"),
    mp4: docIcon("#db2777", "MP4"),
    exe: appIcon("⚙", "#2563eb"),
};

export const APPS: InstalledApp[] = [
    { id: "Ejemplo.CodeStudio", name: "Code Studio", icon: appIcon("CS", "#2b7bd6") },
    { id: "Ejemplo.TiendaJuegos", name: "Tienda de juegos", icon: appIcon("TJ", "#334155") },
    { id: "Ejemplo.ChatVoz", name: "Chat de voz", icon: appIcon("CV", "#5865f2") },
    { id: "Ejemplo.Musica_abc123!App", name: "Música", icon: appIcon("♪", "#16a34a") },
    { id: "Ejemplo.Navegador", name: "Navegador", icon: appIcon("N", "#e8453c") },
    { id: "Ejemplo.Terminal_abc123!App", name: "Terminal", icon: appIcon(">_", "#2d2d33") },
    { id: "Microsoft.Windows.Explorer", name: "Explorador de archivos", icon: appIcon("Ex", "#d9a21b") },
    { id: "Microsoft.WindowsCalculator_8wekyb3d8bbwe!App", name: "Calculadora", icon: appIcon("=", "#4a4a55") },
    { id: "Ejemplo.Grabador", name: "Grabador de pantalla", icon: appIcon("GR", "#3f3f46") },
    { id: "Ejemplo.BlocNotas_abc123!App", name: "Bloc de notas", icon: appIcon("Bn", "#3b82c4") },
    { id: "Ejemplo.Tareas", name: "Administrador de tareas", icon: appIcon("AT", "#3a6ea5") },
    { id: "Ejemplo.Fotos_abc123!App", name: "Fotos", icon: appIcon("F", "#0ea5e9") },
];

export const PINNED: PinnedApp[] = APPS.slice(0, 6).map((app, i) => ({ id: `pin-${i}`, kind: "app", target: app.id, name: app.name, icon: app.icon }));

const GAMES: Game[] = [
    { id: "steam:1", store: "steam", name: "Aventura espacial", lastPlayed: Date.now() - 86_400_000, playtimeMin: 640, coverUrl: null, iconUrl: appIcon("AE", "#7c3aed") },
];

// Ventanas abiertas (como las de la barra de tareas)
const win = (hwnd: string, title: string, app: InstalledApp, minimized = false): OpenWindow => ({
    hwnd, title, name: app.name, group: app.id, pinned: PINNED.some((p) => p.target === app.id) ? app.id : null, active: false, minimized, iconUrl: app.icon ?? null,
});
const WINDOWS: OpenWindow[] = [
    win("0x1a01", "presupuesto-2026.xlsx - Code Studio", APPS[0]),
    win("0x1a02", "Recetas de cocina - Navegador", APPS[4]),
    win("0x1a03", "Descargas", APPS[6]),
    win("0x1a04", "Notas de la reunión.txt - Bloc de notas", APPS[9], true),
];

const HOME = "C:\\Users\\Ana";
const now = Date.now();
const DAY = 86_400_000;
const at = (daysAgo: number, hour = 10, minute = 42) => {
    const d = new Date(now - daysAgo * DAY);
    d.setHours(hour, minute, 0, 0);
    return d.getTime();
};

// [ruta bajo la carpeta del usuario, carpeta para leer, tamaño, modificado]
const FILES: [string, string, number, number][] = [
    ["Documents\\Trabajo\\Reporte_ventas_diciembre.xlsx", "Documentos › Trabajo", 290_816, at(0)],
    ["Documents\\Trabajo\\Presupuesto 2027.xlsx", "Documentos › Trabajo", 98_304, at(1, 17, 5)],
    ["Documents\\Trabajo\\reporte-semanal.docx", "Documentos › Trabajo", 41_000, at(2, 9, 30)],
    ["Documents\\Trabajo\\Contrato de ejemplo.pdf", "Documentos › Trabajo", 1_153_434, at(3)],
    ["Documents\\notas-rust.md", "Documentos", 9_216, at(17)],
    ["Documents\\Proyectos\\tienda-web", "Documentos › Proyectos", 0, at(1, 20, 10)],
    ["Documents\\Proyectos\\tienda-web\\README.md", "Documentos › Proyectos › tienda-web", 21_504, at(2)],
    ["Documents\\Proyectos\\tienda-web\\package.json", "Documentos › Proyectos › tienda-web", 3_072, at(3)],
    ["Pictures\\Capturas de pantalla\\Captura 2026-12-20 213045.png", "Imágenes › Capturas de pantalla", 1_258_291, at(5, 21, 30)],
    ["Downloads\\manual-usuario.pdf", "Descargas", 2_400_000, at(6)],
    ["Downloads\\instalador-ejemplo.exe", "Descargas", 58_000_000, at(9)],
    ["Videos\\vacaciones-playa.mp4", "Vídeos", 412_000_000, at(40)],
    ["Desktop\\Reportes", "Escritorio", 0, at(4)],
];

const HITS: FileHit[] = FILES.map(([rel, folder, size, modified]) => {
    const name = rel.slice(rel.lastIndexOf("\\") + 1);
    return { path: `${HOME}\\${rel}`, name, folder, isFolder: size === 0, size, modified, score: 0 };
});

const PROGRAMS: ProgramHit[] = [
    { path: "C:\\Program Files\\Editor 3D\\editor3d.exe", title: "Editor 3D", folder: "C:\\Program Files\\Editor 3D", modified: at(30), score: 0 },
    { path: "C:\\Program Files\\Red Ejemplo\\monitor-red.exe", title: "Monitor de red", folder: "C:\\Program Files\\Red Ejemplo", modified: at(60), score: 0 },
];

export const RECENT = [`file:${HITS[0].path}`, "app:Ejemplo.CodeStudio", "sys:display", "timer:pomodoro"];

// Como el índice de verdad (src-tauri/src/search_index.rs): exacto, empieza por, empieza palabra, contiene
function score(text: string, q: string) {
    const t = fold(text);
    const stem = t.replace(/\.[^.]+$/, "");
    if (t === q || stem === q) return 100;
    if (t.startsWith(q)) return 85;
    const at = t.indexOf(q);
    if (at >= 0) return /[\s\-_.(]/.test(t[at - 1] ?? "") ? 70 : 50;
    const words = q.split(" ");
    return words.length > 1 && words.every((w) => t.includes(w)) ? 46 : 0;
}

let state: SearchState = {
    winKey: true,
    programs: true,
    custom: false,
    folders: ["Desktop:Escritorio", "Documents:Documentos", "Downloads:Descargas", "Pictures:Imágenes", "Videos:Vídeos", "Music:Música"].map((s) => {
        const [dir, name] = s.split(":");
        return { path: `${HOME}\\${dir}`, name, missing: false };
    }),
    // Discos de ejemplo: el de Windows, dos internos, un USB recorriéndose y una unidad de red
    drives: [
        { letter: "C", label: "", kind: "system", size: 512e9, on: true, files: 38_412, scanning: false, truncated: false },
        { letter: "D", label: "Datos", kind: "fixed", size: 1.92e12, on: true, files: 96_204, scanning: false, truncated: false },
        { letter: "G", label: "Juegos", kind: "fixed", size: 960e9, on: true, files: 24_918, scanning: false, truncated: false },
        { letter: "H", label: "", kind: "removable", size: 64e9, on: true, files: null, scanning: true, truncated: false },
        { letter: "Z", label: "", kind: "network", size: null, on: false, files: null, scanning: false, truncated: false },
    ] satisfies SearchDrive[],
    status: { files: 48_213, programs: 111, truncated: false, scanning: false, updatedAt: now - 4 * 60_000 },
};
const listeners = new Set<(s: SearchState) => void>();
const publish = (next: SearchState) => {
    state = next;
    listeners.forEach((l) => l(state));
    return state;
};
const later = <T,>(value: T, ms = 30) => new Promise<T>((resolve) => setTimeout(() => resolve(value), ms));

const api = {
    requestFocus: () => {},
    mediaCommand: () => {},
    listApps: () => later({ ok: true, apps: APPS }, 80),
    getAppIcon: () => Promise.resolve(null),
    getGames: () => later(GAMES, 80),
    launchApp: () => Promise.resolve({ ok: true }),
    launchGame: () => Promise.resolve(),
    webSearch: () => {},
    openLink: () => Promise.resolve(true),
    taskbar: { pinFiles: (files: string[]) => Promise.resolve(files.length) },
    // El foco Hue (las acciones rápidas): siempre responde que sí
    hue: { command: () => later(true, 150) },
    // El fondo de pantalla del tema Vidrio Esmerilado (src/preview/fake-wallpaper.ts)
    wallpaper: fakeWallpaperApi,
    listWindows: () => later(WINDOWS, 60),
    onWindows: () => () => {},
    windowAction: () => Promise.resolve({ ok: true, result: "focused" }),
    pinWindow: () => Promise.resolve(true),
    search: {
        get: () => later(state),
        set: (patch: SearchPatch) => {
            const { folders, drives, ...rest } = patch;
            const next: SearchState = { ...state, ...rest };
            // null vuelve a lo de siempre: todos menos la red
            if (drives) next.drives = state.drives.map((d) => (d.letter in drives ? { ...d, on: drives[d.letter] ?? d.kind !== "network" } : d));
            if (folders === null) next.custom = false;
            else if (folders) next.custom = true;
            if (folders) next.folders = state.folders.filter((f) => folders.includes(f.path));
            return later(publish(next));
        },
        pickFolder: () =>
            later(publish({ ...state, custom: true, folders: [...state.folders, { path: "D:\\Proyectos", name: "Proyectos", missing: false }] }), 200),
        query: (text: string) => {
            const q = fold(text).trim().split(/\s+/).join(" ");
            const files = q.length < 2 ? [] : HITS.map((f) => ({ ...f, score: score(f.name, q) })).filter((f) => f.score > 0).sort((a, b) => b.score - a.score || b.modified - a.modified);
            const programs = state.programs ? PROGRAMS.map((p) => ({ ...p, score: score(p.title, q) })).filter((p) => p.score > 0) : [];
            return later({ files: files.slice(0, 40), programs }, 25);
        },
        refresh: (force?: boolean) => {
            if (!force) return;
            publish({ ...state, status: { ...state.status, scanning: true } });
            setTimeout(() => publish({ ...state, status: { ...state.status, scanning: false, updatedAt: Date.now() } }), 1500);
        },
        open: () => Promise.resolve(true),
        appInfo: (id: string) => later(id.includes("!") ? { packaged: true, program: null } : { packaged: false, program: `C:\\Program Files\\${id.split(".").pop()}\\app.exe` }),
        appAction: () => Promise.resolve(true),
        system: () => Promise.resolve(true),
        icon: (path: string) => {
            const name = path.slice(path.lastIndexOf("\\") + 1);
            const dot = name.lastIndexOf(".");
            const icon = dot > 0 ? EXT_ICONS[name.slice(dot + 1).toLowerCase()] ?? null : FOLDER_ICON;
            return later(icon, 150);
        },
        onChange: (callback: (s: SearchState) => void) => {
            listeners.add(callback);
            return () => listeners.delete(callback);
        },
    },
};

window.dockApi = api as unknown as NonNullable<Window["dockApi"]>;

// Para las fotos sin ventana: escribir y pulsar teclas en el campo del buscador
const field = () => document.querySelector<HTMLInputElement>('[role="dialog"] input');
Object.assign(window, {
    __type(text: string) {
        const input = field();
        if (!input) return false;
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, text);
        input.dispatchEvent(new Event("input", { bubbles: true }));
        return true;
    },
    __key(key: string, mods: KeyboardEventInit = {}) {
        field()?.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...mods }));
    },
});
