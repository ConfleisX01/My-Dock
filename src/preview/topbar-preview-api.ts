// dockApi de mentira para la vista previa de la ventana del escritorio (topbar-preview.html): la
// barra superior, los widgets y la barra de tareas. El teclado, los escritorios, la red, el volumen,
// la música, el foco Hue, las apps y ventanas abiertas, la bandeja y la papelera son inventados
// (fake-icons.ts). Se importa lo primero, antes que los stores. Nada de lo que se pulsa hace nada de
// verdad. `?notopbar`: sin la barra superior (la barra de tareas lleva entonces su bandeja, su
// reloj y la configuración); `?emptybin`: con la papelera vacía. También el salvapantallas, los
// programas que trabajan y la API de la IA local (para ?saver y las páginas de Configuración), y el
// script de la IA (`?ai=`: abajo).
import type { DockMediaState, MediaVolume } from "@/types/media";
import type { HueSnapshot } from "@/types/hue";
import type { RunningInfo } from "@/types/apps";
import type { DeskLayout, DeskRect } from "@/types/desk";
import type { TaskbarState } from "@/types/taskbar";
import type { AudioDevices, RadiosState, TopBarStatus } from "@/types/topbar";
import type { AiApiInfo, AiScriptLine, AiScriptMode, AiScriptNotice, AiScriptRun, AiScriptState, BusyProgram, SaverState } from "@/types/ai";
import { FAKE_BIN_ICONS, FAKE_RUNNING, FAKE_TRAY, FAKE_WINDOWS } from "./fake-icons";
import { fakeWallpaperApi } from "./fake-wallpaper";

const PARAMS = new URLSearchParams(location.search);
const TOP_BAR = !PARAMS.has("notopbar");

const later = <T,>(value: T, ms = 30) => new Promise<T>((resolve) => setTimeout(() => resolve(value), ms));
const off = () => () => {};

const STATUS: TopBarStatus = {
    keyboard: {
        current: "0000080a",
        layouts: [
            { id: "0000080a", short: "ES", language: "Español (México)", layout: "Latinoamericano" },
            { id: "00000409", short: "EN", language: "Inglés (Estados Unidos)", layout: "EE. UU." },
        ],
    },
    desktops: { count: 3, current: 0, names: [null, null, null] },
    network: { kind: "ethernet", name: "Ethernet", internet: true },
};

const MEDIA: DockMediaState = { title: "Canción de ejemplo", artist: "Artista inventado", album: "Álbum", app: "Música", status: "playing", canPrevious: true, canNext: true };
const VOLUME: MediaVolume = { level: 45, muted: false };
const RADIOS: RadiosState = { wifi: null, bluetooth: true };
const AUDIO: AudioDevices = {
    output: [
        { id: "out-1", name: "Altavoces", default: true },
        { id: "out-2", name: "Audífonos", default: false },
    ],
    input: [{ id: "in-1", name: "Micrófono", default: true }],
    mic: { level: 70, muted: false },
};
const HUE: HueSnapshot = {
    status: "connected",
    message: "",
    state: {
        address: null, name: "Lámpara de escritorio", power: true, brightness: 80, mode: "temperature", kelvin: 3000, xy: null, color: "#ffd9a8",
        effect: null, animation: null, timerEndsAt: null, supportsEffects: false,
    },
    catalog: null,
};

// Dos monitores, como el escritorio de ejemplo: el principal apaisado y otro vertical a su derecha
const DISPLAYS = {
    settings: { displayId: null, displayLabel: null, fallback: "move", returnOnReconnect: true, respectTaskbar: true },
    currentId: 2,
    displays: [
        { id: 1, label: "Monitor 1", bounds: { x: 0, y: 0, width: 2560, height: 1440 }, scaleFactor: 1, width: 2560, height: 1440, primary: true },
        { id: 2, label: "Monitor 2", bounds: { x: 2560, y: 0, width: 1080, height: 1920 }, scaleFactor: 1, width: 1080, height: 1920, primary: false },
    ],
};

const TASKBAR: TaskbarState = {
    settings: {
        enabled: true, displayId: null, displayLabel: null, edge: "bottom", align: "center", hideWindows: true, reserve: true, allMonitors: false,
        dodge: "off", hotkeys: true,
    },
    currentId: 1,
    windowsHidden: true,
    covered: [],
};

// Como desk.rs con la página de lado a lado: la barra superior arriba (con sitio para sus menús),
// los widgets arriba a la derecha bajo ella (reserva su franja) y la barra de tareas abajo
const BAR = 32;
const TASKBAR_ROOM = 420;
export function fakeLayout(): DeskLayout {
    const w = window.innerWidth;
    const h = window.innerHeight;
    return {
        topbar: TOP_BAR ? { x: 0, y: 0, width: w, height: Math.min(680, h) } : null,
        widgets: { x: w - 400, y: TOP_BAR ? BAR : 0, width: 400, height: Math.max(0, Math.min(1080, h - BAR - 64)) },
        taskbar: { x: 0, y: h - TASKBAR_ROOM, width: w, height: TASKBAR_ROOM },
    };
}

/** `?covered`: una ventana de mentira encima de los widgets (la pinta la vista previa) */
export function fakeCovering(): DeskRect[] {
    if (!PARAMS.has("covered")) return [];
    return [{ x: window.innerWidth - 760, y: 140, width: 560, height: 380 }];
}

const SAVER: SaverState = {
    config: { enabled: true, idleMinutes: 120, monitors: "all", skipFullscreen: true, skipBusy: true, winL: false },
    showing: false,
    idleSeconds: 95,
    winLActive: false,
    winLError: null,
};

const BUSY: BusyProgram[] = [
    { name: "Compilador", exe: "compilador.exe", cpu: 42.5, memoryMb: 1830, processes: 6 },
    { name: "Editor de video", exe: "editor.exe", cpu: 17.8, memoryMb: 2410, processes: 2 },
];

const AI_INFO: AiApiInfo = {
    enabled: PARAMS.has("aion"),
    listening: PARAMS.has("aion"),
    error: null,
    port: 47210,
    url: "http://127.0.0.1:47210/api",
    token: "ejemplo-de-token-0000",
    publishedAt: Date.now() - 20_000,
    served: 14,
    lastRequestAt: Date.now() - 3 * 60_000,
};

// El script de la IA local (el botón de la barra superior): `?ai=` setup (sin script), nopython,
// running (pensando), error o answer (la respuesta, lo normal). Preguntar lo simula en unos segundos
const AI_CASE = PARAMS.get("ai") ?? "answer";
const AI_NOTICE: AiScriptNotice = {
    title: "Música+ te cobra pasado mañana $129",
    message: "Antes eran $99. Si ya no la usas tanto, cancélala hoy para que no se renueve.",
    category: "finanzas",
    priority: "normal",
    model: "qwen3.5:9b",
    confidence: 0.92,
    action: { label: "Ver mis gastos", open: "expenses" },
    shown: true,
    reason: null,
    at: Date.now() - 2 * 60_000,
};
const AI_OUTPUT: AiScriptLine[] = [
    { text: "Leyendo el dock…", error: false },
    { text: "Ollama listo: qwen3.5:9b", error: false },
    { text: "Pensando con qwen3.5:9b (Dinero)…", error: false },
    { text: "Por qué: Música+ cobra en 2 días $129 y antes eran $99.", error: false },
    { text: "Mandé el aviso: salió en la tarjeta", error: false },
];

function fakeAiRun(): AiScriptRun | null {
    const now = Date.now();
    const base = { id: 3, mode: "finanzas" as const, exitCode: 0, error: null };
    if (AI_CASE === "running") return { ...base, running: true, startedAt: now - 12_000, finishedAt: null, outcome: null, exitCode: null, output: AI_OUTPUT.slice(0, 3), notices: [] };
    if (AI_CASE === "error") {
        return {
            ...base, running: false, startedAt: now - 64_000, finishedAt: now - 60_000, outcome: "error", exitCode: 1, error: "Ollama no contesta en http://127.0.0.1:11434: ábrelo o revisa OLLAMA",
            output: [AI_OUTPUT[0], { text: "Ollama no contesta en http://127.0.0.1:11434: ábrelo o revisa OLLAMA", error: true }], notices: [],
        };
    }
    if (AI_CASE === "answer") return { ...base, running: false, startedAt: now - 2 * 60_000 - 21_000, finishedAt: now - 2 * 60_000, outcome: "ok", output: AI_OUTPUT, notices: [AI_NOTICE] };
    return null;
}

const AI_EXAMPLE_PATH = "C:\\Users\\Ana\\AppData\\Roaming\\My Dock\\ia\\sugerencia.py";
let aiState: AiScriptState = {
    script: AI_CASE === "setup" ? null : { path: AI_EXAMPLE_PATH, name: "sugerencia.py", exists: true, example: true },
    python: AI_CASE === "nopython" ? null : { path: "C:\\Users\\Ana\\AppData\\Local\\Python\\pythoncore-3.14-64\\python.exe", version: "3.14.2", chosen: false },
    pythonError: AI_CASE === "nopython" ? "No encontré Python 3: instálalo desde python.org o elige tu python.exe en Configuración › IA local" : null,
    timeoutMinutes: 5,
    mode: "finanzas",
    example: { path: AI_EXAMPLE_PATH, exists: AI_CASE !== "setup" },
    run: fakeAiRun(),
};
const aiListeners = new Set<(state: AiScriptState) => void>();
const setAi = (next: AiScriptState) => {
    aiState = next;
    aiListeners.forEach((listener) => listener(next));
    return later(next);
};
let aiTimers: ReturnType<typeof setTimeout>[] = [];

const fakeAiScript = {
    get: () => later(aiState, 300),
    run: (mode: AiScriptMode) => {
        if (aiState.run?.running) return later(aiState);
        const id = (aiState.run?.id ?? 0) + 1;
        const startedAt = Date.now();
        const run: AiScriptRun = { id, running: true, mode, startedAt, finishedAt: null, outcome: null, exitCode: null, error: null, output: [], notices: [] };
        const step = (ms: number, change: (r: AiScriptRun) => AiScriptRun) =>
            aiTimers.push(setTimeout(() => aiState.run?.id === id && void setAi({ ...aiState, run: change(aiState.run) }), ms));
        AI_OUTPUT.slice(0, 3).forEach((line, i) => step(400 + i * 900, (r) => ({ ...r, output: [...r.output, line] })));
        step(4200, (r) => ({ ...r, output: [...r.output, ...AI_OUTPUT.slice(3)], notices: [{ ...AI_NOTICE, at: Date.now() }] }));
        step(4600, (r) => ({ ...r, running: false, finishedAt: Date.now(), outcome: "ok", exitCode: 0 }));
        return setAi({ ...aiState, mode, run });
    },
    stop: () => {
        aiTimers.forEach(clearTimeout);
        aiTimers = [];
        const run = aiState.run;
        return setAi(run?.running ? { ...aiState, run: { ...run, running: false, finishedAt: Date.now(), outcome: "stopped", error: "Lo detuviste" } } : aiState);
    },
    set: (patch: { timeoutMinutes?: number; mode?: AiScriptMode }) =>
        setAi({ ...aiState, timeoutMinutes: patch.timeoutMinutes ?? aiState.timeoutMinutes, mode: patch.mode ?? aiState.mode }),
    pick: () => later(aiState),
    create: () => setAi({ ...aiState, script: { path: AI_EXAMPLE_PATH, name: "sugerencia.py", exists: true, example: true }, example: { path: AI_EXAMPLE_PATH, exists: true } }),
    open: () => later(true),
    onChange: (callback: (state: AiScriptState) => void) => {
        aiListeners.add(callback);
        return () => void aiListeners.delete(callback);
    },
};

// Los ajustes, en memoria: cada carga empieza con los de siempre
const MEMORY = new Map<string, string>();

const api = {
    storage: {
        getItem: (key: string) => MEMORY.get(key) ?? null,
        setItem: (key: string, value: string) => void MEMORY.set(key, value),
        removeItem: (key: string) => void MEMORY.delete(key),
        onChange: off,
    },
    getDisplay: () => later(DISPLAYS),
    getLoginItem: () => later({ openAtLogin: true, dev: false }),
    onDisplay: off,
    getMedia: () => later(MEDIA),
    onMedia: off,
    onMediaVolume: (callback: (volume: MediaVolume) => void) => {
        setTimeout(() => callback(VOLUME), 20);
        return () => {};
    },
    mediaCommand: () => {},
    onSystemStats: (callback: (stats: { cpu: number; gpu: null; ram: { used: number; total: number }; net: { down: number; up: number }; at: number }) => void) => {
        const tick = () => callback({ cpu: 12 + Math.random() * 8, gpu: null, ram: { used: 9.6e9, total: 32e9 }, net: { down: 1.2e6, up: 2.4e5 }, at: Date.now() });
        tick();
        const timer = setInterval(tick, 2000);
        return () => clearInterval(timer);
    },
    listWindows: () => later(FAKE_WINDOWS),
    // Configuración › Barra de apps (?settings=bar): sin apps instaladas que elegir
    listApps: () => later({ ok: true, apps: [] }),
    getAppIcon: () => later(null),
    onWindows: off,
    windowAction: () => later(true),
    watchApps: () => {},
    onAppsRunning: (callback: (running: Record<string, RunningInfo>) => void) => {
        const timer = setTimeout(() => callback(FAKE_RUNNING), 30);
        return () => clearTimeout(timer);
    },
    // El buscador (?search): sin archivos ni programas, solo para verlo en su sitio
    requestFocus: () => {},
    getGames: () => later([]),
    clipboard: { list: () => later([]) },
    search: {
        system: () => later(true),
        get: () => later({ winKey: true, programs: true, custom: false, folders: [], drives: [], status: { files: 0, programs: 0, truncated: false, scanning: false, updatedAt: Date.now() } }),
        query: () => later({ files: [], programs: [] }),
        refresh: () => {},
        onChange: off,
        icon: () => later(null),
        appInfo: () => later({ packaged: false, program: null }),
        open: () => later(true),
        appAction: () => later(true),
    },
    settings: { open: () => later(undefined) },
    desk: {
        onLayout: (callback: (layout: DeskLayout) => void) => {
            const send = () => callback(fakeLayout());
            const timer = setTimeout(send, 20);
            window.addEventListener("resize", send);
            return () => {
                clearTimeout(timer);
                window.removeEventListener("resize", send);
            };
        },
        onWindows: (callback: (windows: DeskRect[]) => void) => {
            const timer = setTimeout(() => callback(fakeCovering()), 40);
            return () => clearTimeout(timer);
        },
    },
    taskbar: {
        get: () => later(TASKBAR),
        set: () => later(TASKBAR),
        reserve: () => {},
        onChange: off,
        openPanel: () => {},
        press: () => {},
        peek: () => {},
        battery: () => later({ present: false }),
        thumbnails: () => later([]),
        trayIcons: () => later(FAKE_TRAY),
        trayClick: () => later(true),
        recycleBinFull: () => later(!PARAMS.has("emptybin")),
        recycleBinIcons: () => later(FAKE_BIN_ICONS),
        openFiles: () => later(true),
        pinFiles: () => later(0),
        onFileDrag: off,
        onPointer: off,
        onNumber: off,
        reorderPins: () => {},
        onReorderPins: off,
        onOpenPanel: off,
    },
    topbar: {
        get: () => later({ settings: { enabled: TOP_BAR, reserve: true }, currentId: TOP_BAR ? 1 : null }),
        set: () => later({ settings: { enabled: TOP_BAR, reserve: true }, currentId: TOP_BAR ? 1 : null }),
        reserve: () => {},
        onChange: off,
        onStatus: (callback: (status: TopBarStatus) => void) => {
            setTimeout(() => callback(STATUS), 20);
            return () => {};
        },
        action: () => later(true),
        onOutside: off,
        request: () => {},
        onRequest: off,
    },
    quick: {
        setKeyboard: () => later(true),
        radios: () => later(RADIOS),
        setRadio: () => later(true),
        audio: () => later(AUDIO),
        setDefaultDevice: () => later(true),
        setMicrophone: () => later(true),
        darkMode: () => later(true),
        setDarkMode: () => later(true),
    },
    hue: {
        get: () => later(HUE),
        command: () => later(true, 150),
        onStatus: off,
        onState: off,
        onCatalog: off,
        onError: off,
    },
    wallpaper: fakeWallpaperApi,
    saver: {
        get: () => later(SAVER),
        set: (patch: Partial<SaverState["config"]>) => later({ ...SAVER, config: { ...SAVER.config, ...patch } }),
        show: () => later(undefined),
        hide: () => later(undefined),
        info: () => later({ primary: !PARAMS.has("secondary"), reason: "idle", monitors: 2 }),
        onState: off,
    },
    processes: { top: () => later(BUSY) },
    aiScript: fakeAiScript,
    aiApi: {
        info: () => later(AI_INFO),
        setEnabled: (enabled: boolean) => later({ ...AI_INFO, enabled, listening: enabled }),
        regenerate: () => later(AI_INFO),
        publish: () => {},
        preview: () => later(null),
        onChange: off,
        onNotification: off,
        notifyResult: () => {},
    },
};

window.dockApi = api as unknown as NonNullable<Window["dockApi"]>;
// La etiqueta de la ventana del escritorio de verdad ("desk"): así la barra de tareas sabe que es la
// principal y que la barra superior está en su monitor. Solo la etiqueta: con window.dockApi ya
// puesto, el puente de Tauri no se instala (src/lib/tauri-bridge.ts)
(window as unknown as { __TAURI_INTERNALS__: unknown }).__TAURI_INTERNALS__ = { metadata: { currentWindow: { label: "desk" } } };
