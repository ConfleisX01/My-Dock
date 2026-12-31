// Resultados del buscador: de dónde sale cada uno (apps, ventanas abiertas, archivos, Windows, el
// dock, cuentas, gastos que apuntar y la web) y qué se puede hacer con él. La primera acción es la de Enter.

import {
    AppWindow, ArrowLeftRight, Calculator, CirclePlay, File, FileArchive, FileAudio, FileCode, FileImage, FileSpreadsheet, FileText,
    FileVideo, Folder, Gamepad2, Globe, Lightbulb, LightbulbOff, Presentation, type LucideIcon,
} from "lucide-react";
import { addQuickExpense } from "@/hooks/useExpenses";
import { pinInstalledApp } from "@/lib/apps";
import { categoryOf, guessCategory, money, parseQuick, ruleFor, type QuickEntry } from "@/lib/expenses";
import { sendHue } from "@/lib/hue";
import { calculate, formatResult } from "@/lib/palette/calc";
import { KIND_LABEL, type PaletteCommand } from "@/lib/palette/commands";
import { fold } from "@/lib/text";
import { useAppsStore } from "@/stores/apps.store";
import { useExpensesStore } from "@/stores/expenses.store";
import { useScreenPanelStore } from "@/stores/screen-panel.store";
import type { InstalledApp, OpenWindow, PinnedApp } from "@/types/apps";
import { STORE_LABEL, type Game } from "@/types/games";
import type { HueStatus } from "@/types/hue";
import type { FileHit, FileOpen, ProgramHit } from "@/types/search";
import { convert, plainNumber } from "./convert";
import { WINDOWS_COMMANDS, WINDOWS_PAGES } from "./windows";

export type ResultKind = "app" | "window" | "file" | "sys" | "dock" | "web" | "calc";

/** Teclas de una acción (Enter siempre es la primera) */
export type ActionKeys = "enter" | "ctrl+enter" | "alt+enter" | "ctrl+p" | "ctrl+c";

export const KEYS_TEXT: Record<ActionKeys, string[]> = {
    enter: ["↵"],
    "ctrl+enter": ["Ctrl", "↵"],
    "alt+enter": ["Alt", "↵"],
    "ctrl+p": ["Ctrl", "P"],
    "ctrl+c": ["Ctrl", "C"],
};

export interface ResultAction {
    id: string;
    label: string;
    keys: ActionKeys;
    /** Hay que pulsarla dos veces (apagar, reiniciar): esto se lee entre una y otra */
    confirm?: string;
    danger?: boolean;
    /** El aviso si sale mal (por defecto, «No se pudo <acción> «<título>»») */
    failure?: string;
    run: () => unknown;
}

export interface SearchResult {
    id: string; // estable: con él se recuerda lo usado
    kind: ResultKind;
    title: string;
    subtitle?: string;
    keywords?: string[];
    /** Qué es, en la fila: «App», «Juego», «Archivo», «Ajuste»… */
    label: string;
    /** Qué es, en la vista previa: «XLSX», «AJUSTE», «DOCK»… */
    tag: string;
    icon: LucideIcon;
    image?: string; // icono real (apps y juegos)
    iconPath?: string; // para pedirle a Windows el icono (archivos y programas)
    /** Color del icono dibujado: ámbar los comandos de Windows, verde azulado lo del dock */
    tint?: "warning" | "dock";
    big?: string; // el resultado de una cuenta
    meta: { k: string; v: string }[];
    actions: () => ResultAction[];
    /** Puntuación que trae (archivos y programas, del índice) */
    score?: number;
    /** App de AppsFolder: la vista previa pregunta dónde está su programa */
    appId?: string;
    /** Abrirla como administrador o mostrarla en su carpeta se puede (no las de la Store) */
    desktop?: boolean;
}

const api = () => window.dockApi;
const copy = (text: string) => navigator.clipboard.writeText(text);
const openPath = (path: string, how: FileOpen) => api()?.search?.open(path, how);

// ---------------------------------------------------------------------------
// Formatos
// ---------------------------------------------------------------------------

const timeFormat = new Intl.DateTimeFormat("es-MX", { hour: "numeric", minute: "2-digit" });
const dayFormat = new Intl.DateTimeFormat("es-MX", { day: "numeric", month: "short" });
const yearFormat = new Intl.DateTimeFormat("es-MX", { day: "numeric", month: "short", year: "numeric" });

const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();

/** «hoy, 10:42», «ayer», «hace 3 días», «20 dic» */
export function whenText(ms: number, now = Date.now()): string {
    if (!ms) return "";
    const date = new Date(ms);
    const days = Math.round((startOfDay(new Date(now)) - startOfDay(date)) / 86_400_000);
    if (days <= 0) return `hoy, ${timeFormat.format(date)}`;
    if (days === 1) return `ayer, ${timeFormat.format(date)}`;
    if (days < 7) return `hace ${days} días`;
    return (date.getFullYear() === new Date(now).getFullYear() ? dayFormat : yearFormat).format(date);
}

/** «284 KB», «1.2 MB» */
export function sizeText(bytes: number): string {
    if (bytes < 1024) return `${bytes} B`;
    const units = ["KB", "MB", "GB", "TB"];
    let value = bytes / 1024;
    let unit = 0;
    while (value >= 1024 && unit < units.length - 1) {
        value /= 1024;
        unit++;
    }
    return `${value >= 10 ? Math.round(value) : Math.round(value * 10) / 10} ${units[unit]}`;
}

/** Extensión en minúsculas ("" si no tiene) */
export const extensionOf = (name: string) => {
    const dot = name.lastIndexOf(".");
    return dot > 0 ? name.slice(dot + 1).toLowerCase() : "";
};

const FILE_ICONS: [string[], LucideIcon][] = [
    [["xlsx", "xls", "xlsm", "csv", "ods", "numbers"], FileSpreadsheet],
    [["pptx", "ppt", "odp", "key"], Presentation],
    [["png", "jpg", "jpeg", "gif", "webp", "bmp", "svg", "ico", "heic", "psd", "tif", "tiff"], FileImage],
    [["mp4", "mkv", "mov", "avi", "webm", "wmv", "m4v"], FileVideo],
    [["mp3", "wav", "flac", "ogg", "m4a", "aac", "wma", "opus"], FileAudio],
    [["zip", "rar", "7z", "tar", "gz", "bz2", "xz", "iso"], FileArchive],
    [["py", "js", "ts", "tsx", "jsx", "rs", "cs", "java", "c", "cpp", "h", "go", "json", "xml", "yml", "yaml", "toml", "html", "css", "sql", "sh", "ps1", "bat", "cmd", "kt"], FileCode],
    [["txt", "md", "pdf", "doc", "docx", "odt", "rtf", "log"], FileText],
];

export function fileIcon(name: string, isFolder: boolean): LucideIcon {
    if (isFolder) return Folder;
    const ext = extensionOf(name);
    return FILE_ICONS.find(([exts]) => exts.includes(ext))?.[1] ?? File;
}

const PROGRAM_EXTENSIONS = ["exe", "lnk", "appref-ms", "bat", "cmd"];
const isProgramFile = (name: string) => PROGRAM_EXTENSIONS.includes(extensionOf(name));

// ---------------------------------------------------------------------------
// Apps instaladas, fijadas, juegos y programas del índice
// ---------------------------------------------------------------------------

const CALCULATOR = "Microsoft.WindowsCalculator_8wekyb3d8bbwe!App";

function pinAction(pinned: PinnedApp | undefined, pin: () => unknown): ResultAction {
    return pinned
        ? { id: "unpin", label: "Quitar del Dock", keys: "ctrl+p", run: () => useAppsStore.getState().unpin(pinned.id) }
        : { id: "pin", label: "Fijar en el Dock", keys: "ctrl+p", run: pin };
}

function installedResult(app: InstalledApp, pinned: PinnedApp | undefined): SearchResult {
    const packaged = app.id.includes("!");
    return {
        id: `app:${app.id}`,
        kind: "app",
        title: app.name,
        subtitle: pinned ? "App · en el Dock" : packaged ? "App de la Microsoft Store" : "App",
        label: "App",
        tag: "APP",
        icon: AppWindow,
        image: pinned?.icon ?? app.icon ?? undefined,
        appId: app.id,
        desktop: !packaged,
        meta: [
            { k: "Tipo", v: packaged ? "App de la Microsoft Store" : "App de escritorio" },
            { k: "En el Dock", v: pinned ? "Sí" : "No" },
        ],
        actions: () => [
            { id: "open", label: "Abrir", keys: "enter", run: () => api()?.launchApp({ kind: "app", target: app.id }) },
            ...(packaged
                ? []
                : [
                      { id: "admin", label: "Abrir como administrador", keys: "ctrl+enter", run: () => api()?.search?.appAction(app.id, "admin") } as ResultAction,
                      { id: "reveal", label: "Abrir la ubicación", keys: "alt+enter", run: () => api()?.search?.appAction(app.id, "reveal") } as ResultAction,
                  ]),
            pinAction(pinned, () => pinInstalledApp(app)),
        ],
    };
}

/** Un ejecutable o acceso directo fijado a mano (no está en la lista de instaladas) */
function pinnedFileResult(item: PinnedApp): SearchResult {
    return {
        id: `app:${item.target}`,
        kind: "app",
        title: item.name,
        subtitle: "App · en el Dock",
        label: "App",
        tag: "APP",
        icon: AppWindow,
        image: item.icon ?? undefined,
        desktop: true,
        meta: [
            { k: "Ubicación", v: item.target },
            { k: "En el Dock", v: "Sí" },
        ],
        actions: () => [
            { id: "open", label: "Abrir", keys: "enter", run: () => api()?.launchApp({ kind: "file", target: item.target }) },
            { id: "admin", label: "Abrir como administrador", keys: "ctrl+enter", run: () => openPath(item.target, "admin") },
            { id: "reveal", label: "Abrir la ubicación", keys: "alt+enter", run: () => openPath(item.target, "reveal") },
            pinAction(item, () => {}),
        ],
    };
}

/** Las fijadas primero (pueden ser archivos que no están en la lista de instaladas) */
export function appResults(installed: InstalledApp[], pinned: PinnedApp[]): SearchResult[] {
    const byTarget = new Map(pinned.map((p) => [p.target.toLowerCase(), p]));
    const out: SearchResult[] = [];
    const seen = new Set<string>();
    for (const app of installed) {
        seen.add(app.id.toLowerCase());
        out.push(installedResult(app, byTarget.get(app.id.toLowerCase())));
    }
    for (const item of pinned) {
        if (seen.has(item.target.toLowerCase())) continue;
        if (item.kind === "file") out.push(pinnedFileResult(item));
        else out.push(installedResult({ id: item.target, name: item.name, icon: item.icon }, item));
    }
    return out;
}

export function gameResults(games: Game[]): SearchResult[] {
    return games.map((game) => {
        const hours = game.playtimeMin ? `${Math.round(game.playtimeMin / 60)} h jugadas` : null;
        return {
            id: `game:${game.id}`,
            kind: "app",
            title: game.name,
            subtitle: [STORE_LABEL[game.store], hours].filter(Boolean).join(" · "),
            keywords: ["jugar", STORE_LABEL[game.store]],
            label: "Juego",
            tag: "JUEGO",
            icon: Gamepad2,
            image: game.iconUrl ?? undefined,
            meta: [
                { k: "Tienda", v: STORE_LABEL[game.store] },
                ...(hours ? [{ k: "Jugado", v: hours }] : []),
                ...(game.lastPlayed ? [{ k: "Última vez", v: whenText(game.lastPlayed) }] : []),
            ],
            actions: () => [{ id: "play", label: "Jugar", keys: "enter", run: () => api()?.launchGame(game.id) }],
        };
    });
}

// ---------------------------------------------------------------------------
// Ventanas abiertas
// ---------------------------------------------------------------------------

// Al elegir una, el buscador se cierra y devuelve el foco a la app de antes: se cambia justo después,
// para que esa devolución no tape la ventana elegida
const SWITCH_DELAY_MS = 150;
const afterClose = <T>(run: () => Promise<T> | undefined) => new Promise<T | undefined>((resolve) => setTimeout(() => resolve(run()), SWITCH_DELAY_MS));

/** Las ventanas abiertas (las de la barra de tareas): cambiar a una es como Alt+Tab, pero buscando */
export function windowResults(windows: OpenWindow[], pinned: PinnedApp[]): SearchResult[] {
    return windows
        .filter((w) => w.title.trim())
        .map((w) => {
            const pin = w.pinned ? pinned.find((p) => p.target.toLowerCase() === w.pinned!.toLowerCase()) : undefined;
            return {
                id: `window:${w.hwnd}`,
                kind: "window",
                title: w.title,
                subtitle: `${w.name} · ${w.minimized ? "minimizada" : "abierta"}`,
                keywords: [w.name, "ventana"],
                label: "Ventana",
                tag: "VENTANA",
                icon: AppWindow,
                image: w.iconUrl ?? undefined,
                meta: [
                    { k: "App", v: w.name },
                    { k: "Estado", v: w.minimized ? "Minimizada" : "Abierta" },
                ],
                actions: () => [
                    { id: "switch", label: "Cambiar a la ventana", keys: "enter", run: () => afterClose(() => api()?.windowAction?.("activate", w.hwnd)) },
                    { id: "close", label: "Cerrar la ventana", keys: "alt+enter", confirm: "Pulsa Alt+↵ otra vez para cerrarla", danger: true, run: () => api()?.windowAction?.("close", w.hwnd) },
                    pinAction(pin, () => api()?.pinWindow?.(w.hwnd)),
                    { id: "copy", label: "Copiar el título", keys: "ctrl+c", run: () => copy(w.title) },
                ],
            };
        });
}

/** Nombres (plegados) y rutas (en minúsculas) de las apps: lo que ya está no se repite */
export function knownApps(installed: InstalledApp[], pinned: PinnedApp[]): Set<string> {
    const known = new Set<string>();
    for (const app of installed) {
        known.add(fold(app.name));
        known.add(app.id.toLowerCase());
    }
    for (const item of pinned) {
        known.add(fold(item.name));
        known.add(item.target.toLowerCase());
    }
    return known;
}

/** Programas del índice que no están ya como app (por su nombre o su ruta) */
export function programResults(hits: ProgramHit[], known: Set<string>): SearchResult[] {
    return hits
        .filter((p) => !known.has(fold(p.title)) && !known.has(p.path.toLowerCase()))
        .map((p) => ({
            id: `program:${p.path}`,
            kind: "app" as const,
            title: p.title,
            subtitle: "Programa · no está en el menú Inicio",
            label: "Programa",
            tag: "EXE",
            icon: AppWindow,
            iconPath: p.path,
            score: p.score,
            desktop: true,
            meta: [{ k: "Ubicación", v: p.path }],
            actions: () => [
                { id: "open", label: "Abrir", keys: "enter", run: () => openPath(p.path, "open") },
                { id: "admin", label: "Abrir como administrador", keys: "ctrl+enter", run: () => openPath(p.path, "admin") },
                { id: "reveal", label: "Abrir la ubicación", keys: "alt+enter", run: () => openPath(p.path, "reveal") },
                { id: "pin", label: "Fijar en el Dock", keys: "ctrl+p", run: () => api()?.taskbar?.pinFiles([p.path]) },
            ],
        }));
}

// ---------------------------------------------------------------------------
// Archivos y carpetas
// ---------------------------------------------------------------------------

export function fileResult(hit: FileHit): SearchResult {
    const ext = extensionOf(hit.name);
    const program = !hit.isFolder && isProgramFile(hit.name);
    return {
        id: `file:${hit.path}`,
        kind: "file",
        title: hit.name,
        subtitle: hit.folder,
        label: hit.isFolder ? "Carpeta" : program ? "Programa" : "Archivo",
        tag: hit.isFolder ? "CARPETA" : ext ? ext.toUpperCase() : "ARCHIVO",
        icon: fileIcon(hit.name, hit.isFolder),
        iconPath: hit.path,
        score: hit.score,
        meta: [
            { k: "Carpeta", v: hit.folder },
            ...(hit.isFolder || !hit.size ? [] : [{ k: "Tamaño", v: sizeText(hit.size) }]),
            ...(hit.modified ? [{ k: "Modificado", v: whenText(hit.modified) }] : []),
        ],
        actions: () => [
            { id: "open", label: "Abrir", keys: "enter", run: () => openPath(hit.path, "open") },
            hit.isFolder
                ? { id: "reveal-parent", label: "Mostrarla en su carpeta", keys: "alt+enter", run: () => openPath(hit.path, "reveal") }
                : program
                  ? { id: "admin", label: "Abrir como administrador", keys: "ctrl+enter", run: () => openPath(hit.path, "admin") }
                  : { id: "openwith", label: "Abrir con…", keys: "ctrl+enter", run: () => openPath(hit.path, "openwith") },
            ...(hit.isFolder ? [] : [{ id: "reveal", label: "Mostrar en la carpeta", keys: "alt+enter", run: () => openPath(hit.path, "reveal") } as ResultAction]),
            { id: "copy", label: "Copiar la ruta", keys: "ctrl+c", run: () => copy(hit.path) },
        ],
    };
}

/** Archivos del índice, sin los accesos directos de apps que ya salen como app (los del escritorio) */
export function fileResults(hits: FileHit[], known: Set<string>): SearchResult[] {
    return hits
        .filter((hit) => !(extensionOf(hit.name) === "lnk" && known.has(fold(hit.name.slice(0, -4)))))
        .map(fileResult);
}

/** Un programa usado hace poco que no es una app (solo se recuerda su ruta) */
export function programFromPath(path: string): SearchResult {
    const name = path.slice(path.lastIndexOf("\\") + 1).replace(/\.exe$/i, "");
    return programResults([{ path, title: name, folder: "", modified: 0, score: 0 }], new Set())[0];
}

/** «Documentos › Trabajo» si está en una de las carpetas del buscador (como las da el índice); si no, la ruta */
export function readableFolder(folder: string, roots: { path: string; name: string }[]): string {
    const lower = folder.toLowerCase();
    for (const root of roots) {
        const base = root.path.toLowerCase().replace(/\\+$/, "");
        if (lower === base) return root.name;
        if (lower.startsWith(`${base}\\`)) return [root.name, ...folder.slice(base.length + 1).split("\\")].join(" › ");
    }
    return folder;
}

/** Un archivo usado hace poco (solo se recuerda su ruta) */
export function fileFromPath(path: string, roots: { path: string; name: string }[] = []): SearchResult {
    const cut = path.lastIndexOf("\\");
    const name = cut >= 0 ? path.slice(cut + 1) : path;
    const folder = cut > 0 ? readableFolder(path.slice(0, cut), roots) : "";
    return fileResult({ path, name, folder, isFolder: !extensionOf(name), size: 0, modified: 0, score: 0 });
}

// ---------------------------------------------------------------------------
// Windows: páginas de Configuración y comandos
// ---------------------------------------------------------------------------

export function windowsResults(): SearchResult[] {
    const pages = WINDOWS_PAGES.map(
        (p): SearchResult => ({
            id: `sys:${p.id}`,
            kind: "sys",
            title: p.title,
            subtitle: `Configuración › ${p.section}`,
            keywords: [...p.keywords, "configuracion", "ajustes de windows"],
            label: "Ajuste",
            tag: "AJUSTE",
            icon: p.icon,
            meta: [{ k: "Abre", v: `ms-settings:${p.id}` }],
            actions: () => [
                { id: "open", label: "Abrir en Configuración", keys: "enter", run: () => api()?.search?.system(`ms-settings:${p.id}`) },
                { id: "copy", label: "Copiar el enlace", keys: "ctrl+c", run: () => copy(`ms-settings:${p.id}`) },
            ],
        })
    );
    const commands = WINDOWS_COMMANDS.map(
        (c): SearchResult => ({
            id: `cmd:${c.id}`,
            kind: "sys",
            title: c.title,
            subtitle: "Comando de Windows",
            keywords: c.keywords,
            label: "Comando",
            tag: "COMANDO",
            icon: c.icon,
            tint: c.plain ? undefined : "warning",
            meta: [{ k: "Qué hace", v: c.what }],
            actions: () => [{ id: "run", label: c.title, keys: "enter", confirm: c.confirm, danger: !!c.confirm, run: () => api()?.search?.system(c.id) }],
        })
    );
    return [...pages, ...commands];
}

// ---------------------------------------------------------------------------
// El dock (acciones, píldoras, notas, eventos, portapapeles)
// ---------------------------------------------------------------------------

const DOCK_PLACE: Partial<Record<PaletteCommand["kind"], string>> = {
    pill: "Píldora del Dock",
    setting: "Configuración del Dock",
    note: "Nota de Productividad",
    event: "Calendario del Dock",
    clip: "Portapapeles del Dock",
    action: "Acción del Dock",
};

export function dockResult(c: PaletteCommand): SearchResult {
    const place = DOCK_PLACE[c.kind] ?? "Dock";
    return {
        id: c.id,
        kind: "dock",
        title: c.title,
        subtitle: c.subtitle ?? place,
        keywords: c.keywords,
        label: KIND_LABEL[c.kind],
        tag: "DOCK",
        icon: c.icon ?? AppWindow,
        image: c.image,
        tint: "dock",
        meta: [{ k: "Dónde", v: place }],
        actions: () => [{ id: "run", label: c.kind === "clip" ? "Pegar" : c.kind === "pill" || c.kind === "note" ? "Abrir" : "Ejecutar", keys: "enter", run: c.run }],
    };
}

// ---------------------------------------------------------------------------
// Acciones rápidas: el foco Hue
// ---------------------------------------------------------------------------

/** Lo que se sabe ahora del foco (del dock: src/hooks/useHue.ts) */
export interface HueNow {
    status: HueStatus;
    power: boolean | null;
    brightness: number | null;
    name: string | null;
}

const HUE_WORDS = ["luz", "foco", "lampara", "bombilla", "hue", "philips"];

/**
 * Encender y apagar el foco Hue, con el servicio en marcha (su píldora o la barra superior lo
 * tienen a la vista). Primero la que cambia algo: con el foco encendido, apagarlo.
 */
export function quickResults(hue: HueNow | null): SearchResult[] {
    if (!hue || hue.status === "off" || hue.status === "unavailable") return [];
    const connected = hue.status === "connected";
    const now = !connected
        ? "Buscando el foco…"
        : hue.power
          ? `Encendido${hue.brightness !== null ? ` · ${hue.brightness} %` : ""}`
          : hue.power === false
            ? "Apagado"
            : "Conectado";
    const make = (on: boolean): SearchResult => ({
        id: on ? "quick:hue-on" : "quick:hue-off",
        kind: "dock",
        title: on ? "Encender el foco Hue" : "Apagar el foco Hue",
        subtitle: !connected ? now : hue.power === on ? (on ? "Ya está encendido" : "Ya está apagado") : `Ahora: ${now.toLowerCase()}`,
        keywords: [...(on ? ["encender", "prender", "activar", "on"] : ["apagar", "desactivar", "off"]), ...HUE_WORDS],
        label: "Acción rápida",
        tag: "ACCIÓN RÁPIDA",
        icon: on ? Lightbulb : LightbulbOff,
        tint: "dock",
        meta: [
            { k: "Foco", v: hue.name ?? "Hue" },
            { k: "Ahora", v: now },
        ],
        actions: () => [
            {
                id: on ? "on" : "off",
                label: on ? "Encender" : "Apagar",
                keys: "enter",
                failure: on ? "No se pudo encender el foco Hue" : "No se pudo apagar el foco Hue",
                run: () => sendHue({ cmd: "power", on }) ?? false,
            },
            { id: "open", label: "Abrir el foco en Configuración", keys: "ctrl+enter", run: () => useScreenPanelStore.getState().open("hue") },
        ],
    });
    return hue.power ? [make(false), make(true)] : [make(true), make(false)];
}

// ---------------------------------------------------------------------------
// Cuentas, conversiones y la web
// ---------------------------------------------------------------------------

/** «gasto 120 tacos»: apuntarlo en efectivo, con la categoría que le toca (src/lib/expenses.ts) */
function expenseResult(quick: QuickEntry): SearchResult {
    const category = ruleFor(useExpensesStore.getState().rules, quick.note) ?? guessCategory(null, quick.flow, quick.note);
    const { name, icon } = categoryOf(category);
    const spending = quick.flow === "out";
    return {
        id: "expense:quick",
        kind: "calc",
        title: spending ? `Apuntar un gasto de ${money(quick.amount)}` : `Apuntar un ingreso de ${money(quick.amount)}`,
        subtitle: [quick.note, name, "en efectivo"].filter(Boolean).join(" · "),
        label: spending ? "Gasto" : "Ingreso",
        tag: spending ? "GASTO" : "INGRESO",
        icon,
        big: `${spending ? "−" : "+"}${money(quick.amount)}`,
        meta: [
            { k: "Qué fue", v: quick.note ?? "—" },
            { k: "Categoría", v: name },
            { k: "Cuenta", v: "Efectivo" },
        ],
        actions: () => [
            { id: "add", label: spending ? "Apuntar el gasto" : "Apuntar el ingreso", keys: "enter", run: () => addQuickExpense(quick, category) },
            { id: "open", label: "Abrir tus gastos", keys: "ctrl+enter", run: () => useScreenPanelStore.getState().open("expenses") },
        ],
    };
}

/** La cuenta, la conversión o el gasto que es el texto, o nada */
export function specialResults(query: string): SearchResult[] {
    const text = query.trim();
    const value = calculate(text);
    if (value !== null) {
        const result = formatResult(value);
        return [
            {
                id: "calc",
                kind: "calc",
                title: `= ${result}`,
                subtitle: text,
                label: "Cálculo",
                tag: "CÁLCULO",
                icon: Calculator,
                big: result,
                meta: [{ k: "Operación", v: text }],
                actions: () => [
                    { id: "copy", label: "Copiar el resultado", keys: "enter", run: () => copy(plainNumber(value)) },
                    { id: "calculator", label: "Abrir la Calculadora", keys: "ctrl+enter", run: () => api()?.launchApp({ kind: "app", target: CALCULATOR }) },
                ],
            },
        ];
    }
    const conversion = convert(text);
    if (conversion) {
        return [
            {
                id: "convert",
                kind: "calc",
                title: `= ${conversion.text}`,
                subtitle: conversion.from,
                label: "Conversión",
                tag: "CONVERSIÓN",
                icon: ArrowLeftRight,
                big: conversion.text,
                meta: [{ k: "De", v: conversion.from }],
                actions: () => [{ id: "copy", label: "Copiar el resultado", keys: "enter", run: () => copy(plainNumber(conversion.value)) }],
            },
        ];
    }
    const quick = parseQuick(text);
    if (quick) return [expenseResult(quick)];
    return [];
}

export function webResults(query: string): SearchResult[] {
    const text = query.trim();
    if (!text) return [];
    const youtube = `https://www.youtube.com/results?search_query=${encodeURIComponent(text)}`;
    return [
        {
            id: "web:google",
            kind: "web",
            title: `Buscar «${text}» en Google`,
            subtitle: "Se abre en tu navegador",
            label: "Web",
            tag: "WEB",
            icon: Globe,
            meta: [{ k: "Busca", v: text }],
            actions: () => [
                { id: "search", label: "Buscar", keys: "enter", run: () => api()?.webSearch?.(text) },
                { id: "copy", label: "Copiar el texto", keys: "ctrl+c", run: () => copy(text) },
            ],
        },
        {
            id: "web:youtube",
            kind: "web",
            title: `Buscar «${text}» en YouTube`,
            subtitle: "youtube.com",
            label: "Web",
            tag: "WEB",
            icon: CirclePlay,
            meta: [{ k: "Busca", v: text }],
            actions: () => [
                { id: "search", label: "Buscar", keys: "enter", run: () => api()?.openLink?.(youtube) },
                { id: "copy", label: "Copiar el texto", keys: "ctrl+c", run: () => copy(text) },
            ],
        },
    ];
}
