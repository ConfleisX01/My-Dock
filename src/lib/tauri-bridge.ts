import { invoke } from "@tauri-apps/api/core";
import { emitTo, listen } from "@tauri-apps/api/event";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { ISLAND_OBSERVER_OPTIONS, movesIslands } from "@/lib/observe";
import type { FileDragEvent } from "@/types/taskbar";
import type { OpenWindow } from "@/types/apps";
import type { MapEvent } from "@/types/mercadolibre";

/**
 * Implementa `window.dockApi` sobre los comandos y eventos de Tauri.
 *
 * Se importa antes que App en main.tsx para que `window.dockApi` exista cuando los stores se
 * hidratan. En un navegador no hay Tauri y no hace nada.
 *
 * Funcionan: almacén de ajustes, click-through, foco, multimedia (volumen, salida de audio,
 * privacidad y monitor del sistema), notificaciones (Windows, red local e identidad del helper),
 * la barra de apps (instaladas, iconos, fijar archivos, lanzar y apps abiertas), el historial
 * del portapapeles, el color de acento, los calendarios .ics, la búsqueda web, el inicio con
 * Windows, los atajos globales, el monitor del dock, su capa (detrás de las ventanas que lo tapan),
 * el lanzador de juegos y la luz Hue.
 */

type DockApi = NonNullable<Window["dockApi"]>;
type AppList = Awaited<ReturnType<DockApi["listApps"]>>;
type Game = Awaited<ReturnType<DockApi["getGames"]>>[number];

const isTauri = "__TAURI_INTERNALS__" in window;

/** Lo que guarda solo el dock aunque se vea en Configuración (src/lib/settings-link.ts) */
const DOCK_OWNED_KEYS = new Set(["my-dock:cloud", "my-dock:app-inbox", "my-dock:game-mode"]);

/**
 * Qué ventana es esta: el dock, la del escritorio (src-tauri/src/desk.rs: la barra superior, los
 * widgets y la barra de tareas principal), una barra de tareas en su ventana
 * (src-tauri/src/taskbar.rs), la tarjeta del centro de la pantalla (src-tauri/src/alert.rs) o la
 * Configuración. Todas cargan la misma página; main.tsx monta una cosa u otra.
 */
export function currentView(): "dock" | "desk" | "taskbar" | "alert" | "settings" | "saver" {
    const label = currentLabel();
    if (label.startsWith("alert-")) return "alert";
    if (label.startsWith("saver-")) return "saver";
    if (label === "desk") return "desk";
    if (label === "settings") return "settings";
    return label === "taskbar" || label.startsWith("taskbar-") ? "taskbar" : "dock";
}

/**
 * Etiqueta de esta ventana: "dock", "desk" (la del escritorio), "taskbar" (la barra principal
 * en su ventana, si no va en el monitor principal), "taskbar-<monitor>", "alert-<n>" o "settings"
 */
export function currentLabel(): string {
    if (!isTauri) return "dock";
    const internals = (window as unknown as { __TAURI_INTERNALS__?: { metadata?: { currentWindow?: { label?: string } } } }).__TAURI_INTERNALS__;
    return internals?.metadata?.currentWindow?.label ?? "dock";
}

// ---------------------------------------------------------------------------
// Ajustes: lectura síncrona antes del primer render (sustituye a ipcRenderer.sendSync)
// ---------------------------------------------------------------------------

function loadStore(): Map<string, string> | null {
    try {
        const xhr = new XMLHttpRequest();
        xhr.open("GET", "http://dockstore.localhost/", false); // síncrono a propósito
        xhr.send();
        if (xhr.status === 200) return new Map(Object.entries(JSON.parse(xhr.responseText) as Record<string, string>));
        console.error("[tauri-bridge] el store respondió", xhr.status);
    } catch (err) {
        console.error("[tauri-bridge] no se pudo leer el store", err);
    }
    return null;
}

// ---------------------------------------------------------------------------
// Click-through: la UI informa de las zonas interactivas y Rust consulta el cursor
// ---------------------------------------------------------------------------

// Lo que recibe clics: lo interactivo y los popovers de HeroUI/React Aria (van en un portal)
const HIT_SELECTOR = "[data-interactive], [data-trigger]";

function reportHitRegions() {
    let frame = 0;
    let last = "";

    const report = () => {
        const rects = Array.from(document.querySelectorAll(HIT_SELECTOR))
            // Lo inerte no recibe clics (los widgets mientras una ventana los tapa)
            .filter((el) => !el.closest("[inert]"))
            .map((el) => el.getBoundingClientRect())
            .filter((r) => r.width > 0 && r.height > 0)
            .map((r) => ({
                x: Math.floor(r.x),
                y: Math.floor(r.y),
                width: Math.ceil(r.width),
                height: Math.ceil(r.height),
            }));

        const key = JSON.stringify(rects);
        if (key === last) return;
        last = key;
        void invoke("set_hit_regions", { rects });
    };

    const schedule = () => {
        cancelAnimationFrame(frame);
        frame = requestAnimationFrame(report);
    };

    new MutationObserver((records) => movesIslands(records) && schedule()).observe(document.body, ISLAND_OBSERVER_OPTIONS);
    document.addEventListener("transitionend", schedule, true);
    document.addEventListener("animationend", schedule, true);
    document.addEventListener("scroll", schedule, true);
    window.addEventListener("resize", schedule);
    schedule();
}

// ---------------------------------------------------------------------------

/**
 * Suscripción a un evento de Rust con la forma de `window.dockApi` (cancelar de forma síncrona).
 * `listen` es asíncrono: si se cancela antes de que termine, se deshace al terminar.
 * `current` entrega el estado actual nada más suscribirse, para no depender de que el evento
 * llegue después de registrar el listener. `here`: solo lo que va a esta ventana (`subscribeHere`).
 */
function subscribe<T>(event: string, callback: (payload: T) => void, current?: () => Promise<T>, here = false) {
    let cancelled = false;
    let off: (() => void) | null = null;
    const options = here ? { target: { kind: "WebviewWindow" as const, label: currentLabel() } } : undefined;

    void listen<T>(event, (e) => callback(e.payload), options).then((unlisten) => {
        if (cancelled) return unlisten();
        off = unlisten;
        void current?.().then((value) => !cancelled && callback(value));
    });

    return () => {
        cancelled = true;
        off?.();
    };
}

/**
 * Solo lo que Rust manda a esta ventana (`emit_to`) o a todas (`emit`). Un `listen` sin destino lo
 * recibe todo, también lo que va a otra ventana (Tauri 2): el atajo del buscador iba a la ventana
 * del escritorio y se abría también en el dock
 */
function subscribeHere<T>(event: string, callback: (payload: T) => void) {
    return subscribe(event, callback, undefined, true);
}

// Ventanas abiertas (barra de tareas): Rust manda la lista sin iconos y cada icono una sola vez
// (src-tauri/src/apps.rs); aquí se vuelven a juntar
type BareWindow = Omit<OpenWindow, "iconUrl">;
const windowIcons = new Map<string, string>();
let lastWindows: BareWindow[] = [];
const withIcons = (list: BareWindow[]): OpenWindow[] => list.map((w) => ({ ...w, iconUrl: windowIcons.get(w.group) ?? null }));

function install() {
    const stored = loadStore();
    const data = stored ?? new Map<string, string>();
    // Si no se pudo leer, no se escribe: los valores por defecto pisarían los ajustes guardados.
    // La barra de tareas tampoco: solo refleja lo que guarda el dock (si escribiera, una copia
    // suya a destiempo podría pisar un cambio recién hecho en el dock, como una app fijada)
    // La ventana de Configuración también guarda (es donde cambias los ajustes), salvo lo que lleva
    // el dock en vivo (la nube, las apps por probar, el modo juego): eso lo cambia el dock y ella lo
    // refleja (src/lib/settings-link.ts)
    const view = currentView();
    const writable = stored !== null && (view === "dock" || view === "settings");
    const dockOwned = (key: string) => view === "settings" && DOCK_OWNED_KEYS.has(key);

    const api: DockApi = {
        storage: {
            getItem: (key) => data.get(String(key)) ?? null,
            setItem: (key, value) => {
                const k = String(key);
                const v = String(value);
                // zustand guarda el store entero en cada cambio de estado, también de lo que no se
                // guarda (p. ej. qué apps están abiertas): sin esto cada uno viajaba a Rust, se
                // volvía a escribir en disco y la barra de tareas recargaba el store y se repintaba
                if (data.get(k) === v) return;
                data.set(k, v);
                if (writable && !dockOwned(k)) void invoke("store_set", { key: k, value: v });
            },
            removeItem: (key) => {
                if (!data.has(String(key))) return;
                data.delete(String(key));
                if (writable && !dockOwned(String(key))) void invoke("store_remove", { key: String(key) });
            },
            // La otra ventana guardó algo: se actualiza la copia local antes de avisar
            onChange: (callback) =>
                subscribe<{ key: string; value: string | null }>("store:changed", ({ key, value }) => {
                    if (value === null) data.delete(key);
                    else data.set(key, value);
                    callback(key, value);
                }),
        },

        // Rust decide el click-through (ver src-tauri/src/click_through.rs)
        setIgnoreMouseEvents: () => {},
        requestFocus: (focus) => void invoke("request_focus", { focus: Boolean(focus) }),
        // Capa de la ventana (src-tauri/src/window_layer.rs): detrás de lo que tape las islas
        setIslands: (rects) => void invoke("set_islands", { rects }),

        // Multimedia (src-tauri/src/media.rs). Rust valida la orden antes de mandarla al helper
        onMedia: (callback) => subscribe("dock:media", callback),
        mediaCommand: (command) => void invoke("media_command", { command }),
        getMedia: () => invoke("media_get"),
        onMediaTimeline: (callback) => subscribe("dock:media-timeline", callback),
        getMediaTimeline: () => invoke("media_timeline_get"),
        onMediaVolume: (callback) => subscribe("dock:media-volume", callback),
        onAudioDevice: (callback) => subscribe("dock:audio-device", callback),
        onPrivacy: (callback) => subscribe("dock:privacy", callback, () => invoke("media_privacy_get")),
        onSystemStats: (callback) => subscribe("dock:stats", callback),
        // Mezclador: la lista llega al pedirla con mediaCommand("sessions-get") (y otra vez con los iconos)
        onAudioSessions: (callback) => subscribe("dock:audio-sessions", callback),

        // Notificaciones (src-tauri/src/notifications.rs y remote.rs)
        onNotification: (callback) => subscribe("dock:notification", callback),
        getNotificationsInfo: () => invoke("notifications_info"),
        removeWindowsNotifications: (ids) => void invoke("notifications_remove", { ids }),
        // Conexión con el teléfono (src-tauri/src/remote.rs)
        remote: {
            info: () => invoke("remote_info"),
            regenerateToken: () => invoke("remote_regenerate_token"),
            allowFirewall: () => invoke("remote_allow_firewall"),
        },
        // Archivos, textos y enlaces con el teléfono (src-tauri/src/share.rs)
        share: {
            get: () => invoke("share_get"),
            set: (patch) => invoke("share_set", { patch }),
            pickFolder: (target) => invoke("share_pick_folder", { target }),
            addFiles: () => invoke("share_add_files"),
            addClipboard: (label) => invoke("share_add_clipboard", { label }),
            remove: (id) => invoke("share_remove", { id }),
            open: (id, reveal = false, target = "images") => void invoke("share_open", { id, reveal, target }),
            onChange: (callback) => subscribe("dock:share", callback),
        },
        alert: {
            show: (alert) => invoke("alert_show", { alert }),
            next: () => invoke("alert_next"),
            setHitRegions: (rects) => void invoke("set_hit_regions", { rects }),
            action: (action) => invoke("alert_action", { action }),
            onAction: (callback) => subscribe("dock:alert-action", callback),
            alive: () => invoke("alert_alive"),
            retire: (id) => invoke("alert_retire", { id: String(id) }),
            onRetire: (callback) => subscribe<{ id: string }>("alert:retire", (p) => callback(p.id)),
        },
        camera: {
            config: () => invoke("camera_config"),
            save: (config) => invoke("camera_save", { config }),
            clear: () => invoke("camera_clear"),
            snapshot: () => invoke("camera_snapshot"),
        },
        mercadolibre: {
            session: () => invoke("ml_session"),
            onSession: (callback) => subscribe("dock:ml-session", callback),
            login: () => invoke("ml_login"),
            logout: () => invoke("ml_logout"),
            purchases: () => invoke("ml_purchases"),
            onLinked: (callback) => subscribe("dock:ml-linked", callback),
            remember: (id, url) => invoke("ml_remember", { id, url }),
            openMap: (input) => invoke("ml_map_open", { input }),
            moveMap: (rect) => invoke("ml_map_move", { rect }),
            closeMap: () => invoke("ml_map_close"),
            // Rust lo manda a la ventana de la tarjeta, pero listen lo recibe de cualquiera: se filtra
            onMap: (callback) => subscribe("dock:ml-map", (e: MapEvent) => e.label === currentLabel() && callback(e)),
        },

        // Botones del teléfono (src-tauri/src/deck.rs)
        deck: {
            get: () => invoke("deck_get"),
            set: (patch) => invoke("deck_set", { patch }),
            save: (button) => invoke("deck_save", { button }),
            remove: (id) => invoke("deck_remove", { id }),
            move: (id, index) => invoke("deck_move", { id, index }),
            try: (id) => invoke("deck_try", { id }),
            pick: (folder) => invoke("deck_pick", { folder }),
            onAction: (callback) => subscribe("dock:deck", callback),
        },
        onNotificationRemoved: (callback) => subscribe("dock:notification-removed", callback),
        // Actualizaciones automáticas (src-tauri/src/updater.rs)
        updater: {
            get: () => invoke("updater_get"),
            check: () => invoke("updater_check"),
            install: () => invoke("updater_install"),
            onStatus: (callback) => subscribe("updater:status", callback, () => invoke("updater_get")),
        },
        onNotificationIds: (callback) => subscribe("dock:notification-ids", callback),
        onAppIcon: (callback) => subscribe("dock:app-icon", callback),
        onNotificationsStatus: (callback) => subscribe("dock:notifications-status", callback),
        openApp: (appId) => void invoke("open_app", { appId }),
        openSettings: (page) => void invoke("open_settings", { page }),
        registerHelperIdentity: () => invoke("register_helper_identity"),

        // Barra de apps (src-tauri/src/apps.rs)
        listApps: async (refresh) => {
            const result = await invoke<AppList>("apps_list", { refresh: Boolean(refresh) });
            // Por nombre aquí: Rust no trae localeCompare("es") sin ICU
            return { ...result, apps: [...result.apps].sort((a, b) => a.name.localeCompare(b.name, "es")) };
        },
        getAppIcon: (id) => invoke("apps_icon", { id }),
        pickAppFile: () => invoke("apps_pick_file"),
        launchApp: (item) => invoke("apps_launch", { item }),
        watchApps: (targets) => void invoke("apps_watch", { targets }),
        activateApp: (item) => invoke("apps_activate", { item }),
        onAppsRunning: (callback) => subscribe("apps:running", callback),
        // Barra de tareas propia: ventanas abiertas (src-tauri/src/apps.rs)
        listWindows: async (on) => {
            const { windows, icons } = await invoke<{ windows: BareWindow[]; icons: Record<string, string> }>("apps_windows", { on });
            for (const [group, icon] of Object.entries(icons ?? {})) windowIcons.set(group, icon);
            lastWindows = windows ?? [];
            return withIcons(lastWindows);
        },
        onWindows: (callback) => {
            const offList = subscribe("apps:windows", (list: BareWindow[]) => {
                lastWindows = list;
                callback(withIcons(list));
            });
            const offIcon = subscribe("apps:window-icon", ({ group, icon }: { group: string; icon: string }) => {
                windowIcons.set(group, icon);
                if (lastWindows.some((w) => w.group === group)) callback(withIcons(lastWindows));
            });
            return () => {
                offList();
                offIcon();
            };
        },
        windowAction: (action, hwnd) => invoke("apps_window", { action, hwnd }),
        pinWindow: (hwnd) => invoke("apps_pin_window", { hwnd }),
        onPinRequest: (callback) => subscribe("dock:pin", callback),
        getWindowsPins: () => invoke("apps_windows_pins"),

        // Historial del portapapeles (src-tauri/src/clipboard.rs), solo en memoria
        clipboard: {
            list: () => invoke("clipboard_list"),
            setEnabled: (enabled) => void invoke("clipboard_enable", { enabled: Boolean(enabled) }),
            copy: (id) => invoke("clipboard_copy", { id }),
            paste: (id, delayMs) => invoke("clipboard_paste", { id, delayMs }),
            pin: (id, pinned) => void invoke("clipboard_pin", { id, pinned: Boolean(pinned) }),
            remove: (id) => void invoke("clipboard_remove", { id }),
            clear: () => void invoke("clipboard_clear"),
            onChange: (callback) => subscribe("clipboard:changed", callback),
        },

        // Sistema (src-tauri/src/accent.rs, calendar.rs y lib.rs)
        getSystemAccent: () => invoke("accent_get"),
        onSystemAccent: (callback) => subscribe("dock:accent", callback),
        fetchCalendar: (url) => invoke("calendar_fetch", { url: String(url) }),
        webSearch: (query) => void invoke("web_search", { query: String(query) }),
        // Buscador del dock (src-tauri/src/search.rs): Rust valida cada ruta y cada comando
        search: {
            get: () => invoke("search_get"),
            set: (patch) => invoke("search_set", { patch }),
            pickFolder: () => invoke("search_pick_folder"),
            query: (text) => invoke("search_query", { query: String(text) }),
            refresh: (force) => void invoke("search_refresh", { force: Boolean(force) }),
            open: (path, how) => invoke("search_open", { path: String(path), how }),
            appInfo: (id) => invoke("search_app", { id: String(id), how: "info" }),
            appAction: (id, how) => invoke("search_app", { id: String(id), how }),
            system: (action) => invoke("search_system", { action: String(action) }),
            icon: (path) => invoke("search_icon", { path: String(path) }),
            onChange: (callback) => subscribe("dock:search", callback),
        },
        openLink: (url) => invoke("open_link", { url: String(url) }),
        // Tus gastos en CSV (src-tauri/src/expenses.rs)
        expenses: {
            saveCsv: (name, csv) => invoke("expenses_save_csv", { name: String(name), csv: String(csv) }),
        },
        // Inicio con Windows: solo con la app compilada (en desarrollo, `unavailable` dice por qué)
        getLoginItem: () => invoke("login_get"),
        setLoginItem: (openAtLogin) => invoke("login_set", { openAtLogin: Boolean(openAtLogin) }),

        // Atajos globales (src-tauri/src/shortcuts.rs): devuelven el estado de cada acción
        setShortcuts: (map) => invoke("shortcuts_set", { map }),
        suspendShortcuts: (value) => invoke("shortcuts_suspend", { value: Boolean(value) }),
        // Rust lo manda solo a la ventana que abre el buscador (el dock o la del escritorio)
        onShortcut: (callback) => subscribeHere("dock:shortcut", callback),
        // Bandeja del sistema (src-tauri/src/tray.rs): lo demás lo resuelve Rust
        onTrayAction: (callback) => subscribe("dock:tray", callback),

        // Monitor del dock (src-tauri/src/display.rs)
        getDisplay: () => invoke("display_get"),
        setDisplay: (patch) => invoke("display_set", { patch }),
        onDisplay: (callback) => subscribe("dock:display", callback),

        // Lanzador de juegos (src-tauri/src/games.rs): Steam, Epic y GOG
        getGames: async () => {
            const games = await invoke<Game[]>("games_list");
            // Jugados más recientemente primero; el resto, por nombre en español
            return [...games].sort((a, b) => b.lastPlayed - a.lastPlayed || a.name.localeCompare(b.name, "es"));
        },
        launchGame: (id) => invoke("games_launch", { id: String(id) }),
        // Modo juego (src-tauri/src/game_mode.rs). Sin `current`: el estado inicial lo pide
        // useGameMode, que lo distingue de un evento (una partida que termina)
        // La ventana del escritorio (src-tauri/src/desk.rs)
        desk: {
            onLayout: (callback) => subscribe("desk:layout", callback, () => invoke("desk_layout")),
            onWindows: (callback) => subscribe("desk:windows", callback, () => invoke("desk_windows")),
        },

        // Barra de tareas propia (src-tauri/src/taskbar.rs)
        taskbar: {
            get: () => invoke("taskbar_get"),
            set: (patch) => invoke("taskbar_set", { patch }),
            reserve: (thickness) => void invoke("taskbar_reserve", { thickness }),
            onChange: (callback) => subscribe("dock:taskbar", callback),
            openPanel: (section) => void invoke("dock_open_panel", { section: section ?? null }),
            press: (action) => void invoke("taskbar_press", { action }),
            peek: (what) => void invoke("taskbar_peek", { what }),
            battery: () => invoke("system_battery"),
            thumbnails: (slots) => invoke("thumbnails_set", { slots }),
            trayIcons: () => invoke("tray_icons_list"),
            trayClick: (key, click) => invoke("tray_icons_click", { key, click }),
            recycleBinFull: () => invoke("recycle_bin_full"),
            recycleBinIcons: () => invoke("recycle_bin_icons"),
            openFiles: (target, files) => invoke("apps_open_files", { target, files }),
            pinFiles: (files) => invoke("apps_pin_files", { files }),
            onFileDrag: (callback) => {
                // Tauri da la posición en píxeles físicos de la ventana
                let off: (() => void) | null = null;
                let cancelled = false;
                void getCurrentWebview()
                    .onDragDropEvent(({ payload }) => {
                        const ratio = window.devicePixelRatio || 1;
                        const at = "position" in payload ? payload.position : { x: -1, y: -1 };
                        const paths = "paths" in payload ? payload.paths : [];
                        callback({ type: payload.type, x: at.x / ratio, y: at.y / ratio, paths } as FileDragEvent);
                    })
                    .then((unlisten) => (cancelled ? unlisten() : (off = unlisten)));
                return () => {
                    cancelled = true;
                    off?.();
                };
            },
            // Rust manda el aviso a esta ventana, pero listen lo recibe de cualquiera: se filtra
            onPointer: (callback) =>
                subscribe("click-through:pointer", (p: { label: string; inside: boolean }) => p.label === currentLabel() && callback(p.inside)),
            onNumber: (callback) => subscribe("taskbar:number", (p: { index: number; shift: boolean }) => callback(p.index, p.shift)),
            // Directo de ventana a ventana: el orden no pasa por Rust
            reorderPins: (ids) => void emitTo("dock", "dock:pins-order", ids),
            onReorderPins: (callback) => subscribe("dock:pins-order", callback),
            onOpenPanel: (callback) => subscribe("dock:open-panel", callback),
        },

        // Barra superior (src-tauri/src/topbar.rs)
        topbar: {
            get: () => invoke("topbar_get"),
            set: (patch) => invoke("topbar_set", { patch }),
            reserve: (thickness) => void invoke("topbar_reserve", { thickness }),
            onChange: (callback) => subscribe("dock:topbar", callback),
            onStatus: (callback) => subscribe("topbar:status", callback, () => invoke("topbar_status")),
            action: (action, index) => invoke("topbar_action", { action, index: index ?? null }),
            // Rust manda el aviso a esta ventana, pero listen lo recibe de cualquiera: se filtra
            onOutside: (callback) => subscribe("click-through:outside", (p: { label: string }) => p.label === currentLabel() && callback()),
            // Directo de ventana a ventana: no pasa por Rust
            request: (request) => void emitTo("dock", "dock:topbar-request", request),
            onRequest: (callback) => subscribe("dock:topbar-request", callback),
        },
        // Ajustes rápidos de Windows (src-tauri/src/quick.rs): Rust comprueba cada id
        quick: {
            setKeyboard: (id) => invoke("quick_keyboard_set", { id: String(id) }),
            radios: () => invoke("quick_radios"),
            setRadio: (kind, on) => invoke("quick_radio_set", { kind, on: Boolean(on) }),
            audio: () => invoke("quick_audio"),
            setDefaultDevice: (id) => invoke("quick_audio_default", { id: String(id) }),
            setMicrophone: ({ level, muted }) => invoke("quick_mic", { level: level ?? null, muted: muted ?? null }),
            darkMode: () => invoke("quick_dark_get"),
            setDarkMode: (dark) => invoke("quick_dark_set", { on: Boolean(dark) }),
        },
        // El fondo de pantalla para el tema Vidrio Esmerilado (src-tauri/src/wallpaper.rs)
        // IA local (src-tauri/src/ai_api.rs): solo lectura, en 127.0.0.1 y con token
        aiApi: {
            info: () => invoke("ai_api_info"),
            setEnabled: (enabled) => invoke("ai_api_set", { enabled: Boolean(enabled) }),
            regenerate: () => invoke("ai_api_regenerate"),
            publish: (snapshot) => void invoke("ai_api_publish", { snapshot }).catch(() => undefined),
            preview: () => invoke("ai_api_preview"),
            onChange: (callback) => subscribe("ai-api:changed", callback),
            onNotification: (callback) => subscribe("dock:ai-notification", callback),
            notifyResult: (request, result) => void invoke("ai_notify_result", { request, result }),
        },
        // El script de la IA (src-tauri/src/ai_script.rs): las rutas solo las elige el diálogo de Rust
        aiScript: {
            get: () => invoke("ai_script_get"),
            run: (mode) => invoke("ai_script_run", { mode: String(mode) }),
            stop: () => invoke("ai_script_stop"),
            set: (patch) => invoke("ai_script_set", { patch }),
            pick: (what) => invoke("ai_script_pick", { what: what === "python" ? "python" : "script" }),
            create: () => invoke("ai_script_create"),
            open: (how) => invoke("ai_script_open", { how: how === "edit" ? "edit" : "reveal" }),
            onChange: (callback) => subscribe("ai-script:state", callback),
        },
        processes: {
            top: (limit, minCpu) => invoke("processes_top", { limit: limit ?? null, minCpu: minCpu ?? null }),
        },
        // Salvapantallas (src-tauri/src/screensaver.rs)
        saver: {
            get: () => invoke("saver_get"),
            set: (patch) => invoke("saver_set", { patch }),
            show: () => invoke("saver_show"),
            hide: () => invoke("saver_hide"),
            info: () => invoke("saver_info"),
            onState: (callback) => subscribe("saver:state", callback),
        },
        wallpaper: {
            get: (fresh) => invoke("wallpaper_get", { fresh: Boolean(fresh) }),
            release: () => void invoke("wallpaper_release"),
            onChange: (callback) => subscribe("dock:wallpaper", callback),
            // Dónde está esta ventana en la pantalla (píxeles físicos y su escala): ahora y al moverla
            onPlacement: (callback) => {
                const win = getCurrentWindow();
                let alive = true;
                let turn = 0;
                const read = () => {
                    const mine = ++turn;
                    void Promise.all([win.innerPosition(), win.scaleFactor()]).then(
                        ([at, scale]) => alive && mine === turn && callback({ x: at.x, y: at.y, scale }),
                        () => undefined
                    );
                };
                read();
                const offs = [win.onMoved(read), win.onResized(read), win.onScaleChanged(read)];
                return () => {
                    alive = false;
                    for (const off of offs) void off.then((unlisten) => unlisten(), () => undefined);
                };
            },
        },

        // La ventana de Configuración (src-tauri/src/settings_window.rs) y el enlace con el dock
        settings: {
            open: (section) => invoke("settings_open", { section: section ?? null }),
            close: () => invoke("settings_close"),
            ready: (dark) => invoke<string | null>("settings_ready", { dark: Boolean(dark) }),
            onSection: (callback) => subscribe<string>("settings:section", callback),
            send: (to, message) => void emitTo(to, "dock:link", message),
            onMessage: (callback) => subscribe("dock:link", callback),
            // Sin marco: sus propios botones (capabilities/settings.json)
            minimize: () => getCurrentWindow().minimize(),
            toggleMaximize: () => getCurrentWindow().toggleMaximize(),
            onMaximized: (callback) => {
                const win = getCurrentWindow();
                let alive = true;
                const check = () => void win.isMaximized().then((maximized) => alive && callback(maximized), () => undefined);
                check();
                const off = win.onResized(check);
                return () => {
                    alive = false;
                    void off.then((unlisten) => unlisten(), () => undefined);
                };
            },
        },

        // Widgets del escritorio (src-tauri/src/desktop_widgets.rs): los enciende el dock y van en la
        // ventana del escritorio
        desktopWidgets: {
            set: (enabled, corner) => invoke("widgets_set", { enabled: Boolean(enabled), corner: corner === "left" ? "left" : "right" }),
        },

        gameMode: {
            get: () => invoke("game_mode_get"),
            configure: (config) => invoke("game_mode_set", { config }),
            onChange: (callback) => subscribe("dock:game-mode", callback),
        },

        // Luz Philips Hue por Bluetooth (src-tauri/src/hue.rs): Rust valida cada comando
        hue: {
            setEnabled: (enabled) => void invoke("hue_enable", { enabled: Boolean(enabled) }),
            setAddress: (address) => invoke("hue_set_address", { address: address ?? null }),
            scan: () => invoke("hue_scan"),
            get: () => invoke("hue_get"),
            command: (command) => invoke("hue_command", { command }),
            onStatus: (callback) => subscribe("hue:status", callback),
            onState: (callback) => subscribe("hue:state", callback),
            onCatalog: (callback) => subscribe("hue:catalog", callback),
            onError: (callback) => subscribe("hue:error", callback),
        },
    };

    window.dockApi = api;

    // La tarjeta del centro informa ella misma de sus botones (alert.setHitRegions), cuando se quedan quietos.
    // La Configuración y el salvapantallas son ventanas normales: todo en ellas recibe el ratón
    if (currentView() === "alert" || currentView() === "settings" || currentView() === "saver") return;
    if (document.body) reportHitRegions();
    else document.addEventListener("DOMContentLoaded", reportHitRegions, { once: true });
}

if (isTauri && !window.dockApi) install();
