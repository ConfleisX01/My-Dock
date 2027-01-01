import { create } from "zustand";
import { persist } from "zustand/middleware";
import { dockStorage } from "@/lib/storage";
import type { AppRuleLevel } from "@/types/notification";
import type { AiCategory, AiPriority } from "@/types/ai";
import type { LocationSource, TemperatureUnit, WeatherLocation, WindUnit } from "@/lib/weather";
import { DEFAULT_SHORTCUTS, type ShortcutAction, type ShortcutMap } from "@/lib/shortcuts";
import {
    DEFAULT_PILL_LAYOUT, LOCKED_PILLS, movePillInLayout, normalizePillLayout, placePillInLayout, setPillZone,
    type PillLayoutItem, type PillZone,
} from "@/widgets/pill-layout";

const MAX_SOUND_BYTES = 2 * 1024 * 1024; // el audio se guarda como data URL junto al resto de ajustes

export interface NotificationSettings {
    toastEnabled: boolean;
    durationMs: number;
    soundEnabled: boolean;
    sound: string | null; // data URL de un audio propio; null = sonido por defecto
    soundName: string | null;
    volume: number; // 0-1
    effect: NotificationEffect; // cuánto llama la atención el aviso al llegar
    syncWithWindows: boolean; // descartar aquí lo quita del centro de Windows y viceversa
    rules: Record<string, AppRuleLevel>; // por appKey(); sin regla = "normal"
    dndAllowPriority: boolean; // con No molestar, las apps de prioridad siguen avisando
    dndSummary: boolean; // al terminar No molestar, aviso con lo que llegó mientras tanto
    groupByApp: boolean; // la lista de la píldora agrupa los avisos de cada app
    // Movimientos del banco (src/lib/bank-movements.ts): tarjeta en el centro de la pantalla
    bankCard: boolean;
    bankCardMs: number;
    bankCardInDnd: boolean; // también con No molestar (el modo juego lo activa al jugar)
}

export type NotificationEffect = "subtle" | "pulse" | "aurora";

export interface WeatherSettings {
    location: WeatherLocation | null; // null = ubicación automática
    locationSource: LocationSource; // cómo se detecta la ubicación automática
    refreshMinutes: number;
    temperatureUnit: TemperatureUnit;
    windUnit: WindUnit;
    forecastDays: number; // incluye hoy
}

export const DEFAULT_NOTIFICATIONS: NotificationSettings = {
    toastEnabled: true,
    durationMs: 5000,
    soundEnabled: true,
    sound: null,
    soundName: null,
    volume: 0.6,
    effect: "aurora",
    syncWithWindows: true,
    rules: {},
    dndAllowPriority: true,
    dndSummary: true,
    groupByApp: true,
    bankCard: true,
    bankCardMs: 10000,
    bankCardInDnd: true,
};

export const DEFAULT_WEATHER: WeatherSettings = {
    location: null,
    locationSource: "device",
    refreshMinutes: 15,
    temperatureUnit: "celsius",
    windUnit: "kmh",
    forecastDays: 7,
};

// Comportamiento común de todas las píldoras de la barra
export interface PillSettings {
    autoClose: boolean; // contraerse solas al dejar de usarlas
    closeAfterMs: number; // tiempo sin puntero encima ni escritura antes de contraerse
    coverTint: boolean; // la píldora de música toma el color de la portada
    compactOthers: boolean; // al abrir una píldora, las demás se reducen a su icono
    othersEffect: OthersEffect; // cómo se apartan visualmente las demás mientras una está abierta
    clipboard: boolean; // historial del portapapeles (sin él no se guarda nada)
    hoverPreview: boolean; // vista previa al dejar el puntero sobre una píldora
}

/** recede: más pequeñas, atenuadas y algo desenfocadas · dim: solo atenuadas · none: sin cambios */
export type OthersEffect = "recede" | "dim" | "none";

export const DEFAULT_PILLS: PillSettings = {
    autoClose: true,
    closeAfterMs: 5000,
    coverTint: true,
    compactOthers: true,
    othersEffect: "recede",
    clipboard: true,
    hoverPreview: true,
};

// Actividades en vivo: avisos breves del sistema en la isla central (ver ActivityIsland)
export interface ActivitySettings {
    song: boolean; // cambio de canción
    volume: boolean; // volumen cambiado fuera del dock (teclas, Windows)
    audioDevice: boolean; // nueva salida de audio (p. ej. auriculares conectados)
    power: boolean; // cargador conectado o desconectado, batería baja
    timer: boolean; // temporizador en marcha: isla fija con el tiempo restante
    privacy: boolean; // una app empieza a usar el micrófono o la cámara
}

export const DEFAULT_ACTIVITIES: ActivitySettings = {
    song: true,
    volume: true,
    audioDevice: true,
    power: true,
    timer: true,
    privacy: true,
};

// Temporizador y pomodoro (ver lib/timer.ts)
export interface TimerSettings {
    focusMin: number;
    shortBreakMin: number;
    longBreakMin: number;
    longEvery: number; // descanso largo tras tantas sesiones de concentración
    autoStart: boolean; // la siguiente fase del pomodoro empieza sola
    dndDuringFocus: boolean; // No molestar mientras dura la concentración
    sound: boolean; // sonido al terminar
}

export const DEFAULT_TIMER: TimerSettings = {
    focusMin: 25,
    shortBreakMin: 5,
    longBreakMin: 15,
    longEvery: 4,
    autoStart: true,
    dndDuringFocus: true,
    sound: true,
};

// Modo juego (ver lib/game-mode.ts; la detección la hace la versión con Tauri)
export interface GameModeSettings {
    enabled: boolean;
    fullscreen: boolean; // además de los juegos instalados, cualquier app en pantalla completa
    dnd: boolean; // No molestar mientras juegas
    hueScene: string | null; // escena de la luz al empezar (clave de su catálogo); null = no tocarla
    summary: boolean; // al terminar, cuánto jugaste y qué avisos llegaron
    excluded: { id: string; name: string }[]; // "no es un juego"
    boost: boolean; // más prioridad para el dock durante la partida (src-tauri/src/priority.rs)
}

export const DEFAULT_GAME_MODE: GameModeSettings = {
    enabled: true,
    fullscreen: false,
    dnd: true,
    hueScene: null,
    summary: true,
    excluded: [],
    boost: true,
};

// Luz Philips Hue (ver hooks/useHue.ts)
export interface HueSettings {
    address: string | null; // foco elegido ("AA:BB:CC:DD:EE:FF"); null = el de MY_DOCK_HUE_ADDRESS
    name: string | null; // su nombre al elegirlo, para mostrarlo sin conectar
}

export const DEFAULT_HUE: HueSettings = { address: null, name: null };

// Actualizaciones automáticas (ver hooks/useUpdater.ts)
export interface UpdateSettings {
    auto: boolean; // comprobar y descargar solo al arrancar y cada 6 horas
}

export const DEFAULT_UPDATES: UpdateSettings = { auto: true };

// Widgets del escritorio: paquetes y finanzas en el monitor principal (src/desktop/, la ventana en
// src-tauri/src/desktop_widgets.rs)
export interface DesktopWidgetSettings {
    enabled: boolean;
    corner: DesktopCorner;
    /** Lo oscuro del cristal (0.2–0.85): sin desenfoque detrás (una ventana no puede desenfocar el fondo de pantalla), más oscuro se lee mejor */
    glass: number;
    packages: boolean;
    finances: boolean;
    /** Sin las píldoras de Paquetes y Gastos en el dock mientras su widget está en el escritorio */
    replacePills: boolean;
}

export type DesktopCorner = "right" | "left";

export const DEFAULT_DESKTOP_WIDGETS: DesktopWidgetSettings = {
    enabled: false,
    corner: "right",
    glass: 0.6,
    packages: true,
    finances: true,
    replacePills: true,
};

// Barra superior (src/topbar/ y src-tauri/src/topbar.rs; va en la ventana del escritorio): lo que se
// ve en ella. Si está activada y si reserva su franja lo guarda Rust (dock-topbar.json)
export interface TopBarSettings {
    size: TopBarSize;
    /** Los escritorios virtuales, a la izquierda */
    workspaces: boolean;
    /** La fecha junto a la hora */
    date: boolean;
    seconds: boolean;
    /** CPU, memoria y red en vivo */
    stats: boolean;
    keyboard: boolean;
    packages: boolean;
    expenses: boolean;
    /** El foco Hue (con él a la vista, el dock mantiene la conexión aunque su píldora esté oculta) */
    hue: boolean;
    /** La cámara de la entrada (si está configurada) */
    camera: boolean;
    /** Los iconos en segundo plano (la bandeja de Windows): un botón que despliega la lista de todos */
    tray: boolean;
    /** Además, los que Windows tiene a la vista, sueltos en la barra (como en la de Windows) */
    trayInline: boolean;
    /** El botón de la IA local: ejecuta tu script (Configuración › IA local) y su menú enseña la respuesta */
    ai: boolean;
}

export type TopBarSize = "compact" | "normal" | "large";

export const DEFAULT_TOP_BAR: TopBarSettings = {
    size: "normal",
    workspaces: true,
    date: true,
    seconds: false,
    stats: true,
    keyboard: true,
    packages: true,
    expenses: true,
    hue: true,
    camera: true,
    tray: true,
    trayInline: false,
    ai: true,
};

// Salvapantallas (src/saver/ y src-tauri/src/screensaver.rs): cómo se ve. Cuándo sale (y Win+L) lo
// guarda Rust (screensaver.json): también funciona con la Configuración cerrada
export interface ScreensaverSettings {
    /** 24 h (como la barra superior) o 12 h */
    clock: "24" | "12";
    seconds: boolean;
    date: boolean;
    /** Desenfoque del fondo de pantalla (px) */
    blur: number;
    /** Lo oscuro encima del fondo (0–0.8) */
    dim: number;
    /** El reloj se mueve muy despacio por la pantalla (para que no se marque) */
    drift: boolean;
    /** Los programas que más trabajan (los que merecen verse) */
    processes: boolean;
    /** Lo que suena */
    media: boolean;
    /** Lo próximo: un evento, el temporizador, un paquete que llega hoy */
    agenda: boolean;
    /** Las notificaciones que llegan mientras se ve */
    notifications: boolean;
    /** Con su texto (si no, solo de qué app y cuántas) */
    notificationText: boolean;
    /** En los otros monitores: un reloj pequeño o solo el fondo */
    secondary: "clock" | "blank";
}

export const DEFAULT_SCREENSAVER: ScreensaverSettings = {
    clock: "24",
    seconds: false,
    date: true,
    blur: 48,
    dim: 0.35,
    drift: true,
    processes: true,
    media: true,
    agenda: true,
    notifications: true,
    notificationText: false,
    secondary: "clock",
};

// La API para la IA local (src-tauri/src/ai_api.rs; encenderla y el token los guarda Rust): qué
// secciones comparte /api/state. Nunca van tokens, contraseñas, direcciones ni enlaces
export interface AiShareSettings {
    weather: boolean;
    packages: boolean;
    finances: boolean;
    /** Los movimientos recientes, con el comercio (si no, solo los totales y presupuestos) */
    financeMoves: boolean;
    /** Foco Hue, No molestar, Pomodoro y Modo juego */
    focus: boolean;
    /** Calendario, recordatorios, tareas y títulos de las notas */
    agenda: boolean;
    notifications: boolean;
    /** El texto de las notificaciones (si no, la app, el título y cuándo) */
    notificationText: boolean;
    media: boolean;
    /** CPU, memoria, batería y los programas que más trabajan */
    system: boolean;
    /** Los ajustes del dock (sin datos privados) */
    settings: boolean;
}

export const DEFAULT_AI_SHARE: AiShareSettings = {
    weather: true,
    packages: true,
    finances: true,
    financeMoves: true,
    focus: true,
    agenda: true,
    notifications: true,
    notificationText: false,
    media: true,
    system: true,
    settings: true,
};

// Avisos de la IA local (POST /api/notify): cuáles salen en la tarjeta del monitor del dock
export interface AiNotificationSettings {
    enabled: boolean;
    durationMs: number;
    /** Los de menos prioridad no salen */
    minPriority: AiPriority;
    /** Lo seguro que debe estar el modelo (0–1; los que no lo dicen, pasan) */
    minConfidence: number;
    /** Categorías que no salen */
    muted: AiCategory[];
    /** Horas de silencio: solo los de prioridad alta */
    quietHours: boolean;
    quietFrom: string;
    quietTo: string;
    /** Como mucho, tantos por hora (los de prioridad alta también cuentan) */
    maxPerHour: number;
    /** Con No molestar, solo los de prioridad alta */
    respectDnd: boolean;
    sound: boolean;
    /** También a la lista de notificaciones del dock */
    history: boolean;
}

export const DEFAULT_AI_NOTIFICATIONS: AiNotificationSettings = {
    enabled: true,
    durationMs: 12_000,
    minPriority: "baja",
    minConfidence: 0,
    muted: [],
    quietHours: true,
    quietFrom: "23:00",
    quietTo: "08:00",
    maxPerHour: 6,
    respectDnd: true,
    sound: false,
    history: true,
};

/**
 * El widget de esa píldora está en el escritorio y la sustituye: el dock no la pone en su barra (ni
 * la abre con un atajo). Solo con Tauri, que es donde existe la ventana de los widgets
 */
export function pillOnDesktop(w: DesktopWidgetSettings, id: string): boolean {
    if (!w.enabled || !w.replacePills || !window.dockApi?.desktopWidgets) return false;
    return (id === "packages" && w.packages) || (id === "expenses" && w.finances);
}

interface SettingsState {
    topBar: TopBarSettings;
    setTopBar: (patch: Partial<TopBarSettings>) => void;
    screensaver: ScreensaverSettings;
    setScreensaver: (patch: Partial<ScreensaverSettings>) => void;
    aiShare: AiShareSettings;
    setAiShare: (patch: Partial<AiShareSettings>) => void;
    aiNotifications: AiNotificationSettings;
    setAiNotifications: (patch: Partial<AiNotificationSettings>) => void;
    hue: HueSettings;
    setHue: (patch: Partial<HueSettings>) => void;
    updates: UpdateSettings;
    setUpdates: (patch: Partial<UpdateSettings>) => void;
    desktopWidgets: DesktopWidgetSettings;
    setDesktopWidgets: (patch: Partial<DesktopWidgetSettings>) => void;
    gameMode: GameModeSettings;
    setGameMode: (patch: Partial<GameModeSettings>) => void;
    timer: TimerSettings;
    setTimer: (patch: Partial<TimerSettings>) => void;
    activities: ActivitySettings;
    setActivities: (patch: Partial<ActivitySettings>) => void;
    shortcuts: ShortcutMap;
    setShortcut: (action: ShortcutAction, accelerator: string | null) => void;
    resetShortcuts: () => void;
    pills: PillSettings;
    setPills: (patch: Partial<PillSettings>) => void;
    // Orden, zona y visibilidad de las píldoras (ver widgets/pill-layout.ts)
    pillLayout: PillLayoutItem[];
    movePill: (id: string, dir: -1 | 1) => void;
    setPillZone: (id: string, zone: PillZone) => void;
    // Junto a otra píldora (antes o después); sin `targetId`, al final de `zone`
    placePill: (id: string, zone: PillZone, targetId: string | null, position?: "before" | "after") => void;
    setPillVisible: (id: string, visible: boolean) => void;
    resetPillLayout: () => void;
    notifications: NotificationSettings;
    setNotifications: (patch: Partial<NotificationSettings>) => void;
    weather: WeatherSettings;
    setWeather: (patch: Partial<WeatherSettings>) => void;
    // Pasa null para volver al sonido por defecto
    setNotificationSound: (file: File | null) => Promise<void>;
}

const readAsDataUrl = (file: File) =>
    new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result as string);
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(file);
    });

export const useSettingsStore = create<SettingsState>()(
    persist(
        (set) => ({
            notifications: DEFAULT_NOTIFICATIONS,
            setNotifications: (patch) =>
                set((s) => ({ notifications: { ...s.notifications, ...patch } })),
            weather: DEFAULT_WEATHER,
            pills: DEFAULT_PILLS,
            shortcuts: DEFAULT_SHORTCUTS,
            activities: DEFAULT_ACTIVITIES,
            timer: DEFAULT_TIMER,
            hue: DEFAULT_HUE,
            setHue: (patch) => set((s) => ({ hue: { ...s.hue, ...patch } })),
            topBar: DEFAULT_TOP_BAR,
            setTopBar: (patch) => set((s) => ({ topBar: { ...s.topBar, ...patch } })),
            screensaver: DEFAULT_SCREENSAVER,
            setScreensaver: (patch) => set((s) => ({ screensaver: { ...s.screensaver, ...patch } })),
            aiShare: DEFAULT_AI_SHARE,
            setAiShare: (patch) => set((s) => ({ aiShare: { ...s.aiShare, ...patch } })),
            aiNotifications: DEFAULT_AI_NOTIFICATIONS,
            setAiNotifications: (patch) => set((s) => ({ aiNotifications: { ...s.aiNotifications, ...patch } })),
            updates: DEFAULT_UPDATES,
            setUpdates: (patch) => set((s) => ({ updates: { ...s.updates, ...patch } })),
            desktopWidgets: DEFAULT_DESKTOP_WIDGETS,
            setDesktopWidgets: (patch) => set((s) => ({ desktopWidgets: { ...s.desktopWidgets, ...patch } })),
            gameMode: DEFAULT_GAME_MODE,
            setGameMode: (patch) => set((s) => ({ gameMode: { ...s.gameMode, ...patch } })),
            setTimer: (patch) => set((s) => ({ timer: { ...s.timer, ...patch } })),
            setActivities: (patch) => set((s) => ({ activities: { ...s.activities, ...patch } })),
            setShortcut: (action, accelerator) =>
                set((s) => ({ shortcuts: { ...s.shortcuts, [action]: accelerator } })),
            resetShortcuts: () => set({ shortcuts: DEFAULT_SHORTCUTS }),
            setPills: (patch) => set((s) => ({ pills: { ...s.pills, ...patch } })),
            pillLayout: normalizePillLayout(DEFAULT_PILL_LAYOUT),
            movePill: (id, dir) => set((s) => ({ pillLayout: movePillInLayout(s.pillLayout, id, dir) })),
            setPillZone: (id, zone) => set((s) => ({ pillLayout: setPillZone(s.pillLayout, id, zone) })),
            placePill: (id, zone, targetId, position) =>
                set((s) => ({ pillLayout: placePillInLayout(s.pillLayout, id, zone, targetId, position) })),
            setPillVisible: (id, visible) =>
                set((s) => ({
                    pillLayout: s.pillLayout.map((p) => (p.id === id ? { ...p, visible: visible || LOCKED_PILLS.has(id) } : p)),
                })),
            resetPillLayout: () => set({ pillLayout: normalizePillLayout(DEFAULT_PILL_LAYOUT) }),
            setWeather: (patch) => set((s) => ({ weather: { ...s.weather, ...patch } })),
            setNotificationSound: async (file) => {
                if (!file) {
                    set((s) => ({ notifications: { ...s.notifications, sound: null, soundName: null } }));
                    return;
                }
                if (!file.type.startsWith("audio/")) throw new Error("El archivo no es de audio");
                if (file.size > MAX_SOUND_BYTES) throw new Error("El audio supera los 2 MB");

                const sound = await readAsDataUrl(file);
                set((s) => ({ notifications: { ...s.notifications, sound, soundName: file.name } }));
            },
        }),
        {
            name: "my-dock:settings",
            storage: dockStorage,
            // Mezcla por sección para que las opciones nuevas tomen su valor por defecto
            merge: (persisted, current) => {
                const p = (persisted ?? {}) as Partial<SettingsState>;
                // Antes el monitor del sistema tenía su propio interruptor: apagado = píldora oculta
                const { systemMonitor, ...pills } = (p.pills ?? {}) as Partial<PillSettings> & { systemMonitor?: boolean };
                let pillLayout = normalizePillLayout(p.pillLayout);
                if (!p.pillLayout && systemMonitor === false)
                    pillLayout = pillLayout.map((i) => (i.id === "system" ? { ...i, visible: false } : i));
                return {
                    ...current,
                    ...p,
                    pillLayout,
                    notifications: { ...current.notifications, ...p.notifications },
                    weather: { ...current.weather, ...p.weather },
                    pills: { ...current.pills, ...pills },
                    shortcuts: { ...current.shortcuts, ...p.shortcuts },
                    activities: { ...current.activities, ...p.activities },
                    timer: { ...current.timer, ...p.timer },
                    gameMode: { ...current.gameMode, ...p.gameMode },
                    hue: { ...current.hue, ...p.hue },
                    updates: { ...current.updates, ...p.updates },
                    desktopWidgets: { ...current.desktopWidgets, ...p.desktopWidgets },
                    topBar: { ...current.topBar, ...p.topBar },
                    screensaver: { ...current.screensaver, ...p.screensaver },
                    aiShare: { ...current.aiShare, ...p.aiShare },
                    aiNotifications: { ...current.aiNotifications, ...p.aiNotifications },
                };
            },
        }
    )
);
