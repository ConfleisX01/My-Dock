import { create } from "zustand";
import { persist } from "zustand/middleware";
import { dockStorage } from "@/lib/storage";
import type { AppRuleLevel } from "@/types/notification";
import type { LocationSource, TemperatureUnit, WeatherLocation, WindUnit } from "@/lib/weather";
import { DEFAULT_SHORTCUTS, type ShortcutAction, type ShortcutMap } from "@/lib/shortcuts";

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
    systemMonitor: boolean; // píldora del monitor del sistema (CPU, memoria, GPU, red)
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
    systemMonitor: true,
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

interface SettingsState {
    timer: TimerSettings;
    setTimer: (patch: Partial<TimerSettings>) => void;
    activities: ActivitySettings;
    setActivities: (patch: Partial<ActivitySettings>) => void;
    shortcuts: ShortcutMap;
    setShortcut: (action: ShortcutAction, accelerator: string | null) => void;
    resetShortcuts: () => void;
    pills: PillSettings;
    setPills: (patch: Partial<PillSettings>) => void;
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
            setTimer: (patch) => set((s) => ({ timer: { ...s.timer, ...patch } })),
            setActivities: (patch) => set((s) => ({ activities: { ...s.activities, ...patch } })),
            setShortcut: (action, accelerator) =>
                set((s) => ({ shortcuts: { ...s.shortcuts, [action]: accelerator } })),
            resetShortcuts: () => set({ shortcuts: DEFAULT_SHORTCUTS }),
            setPills: (patch) => set((s) => ({ pills: { ...s.pills, ...patch } })),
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
                return {
                    ...current,
                    ...p,
                    notifications: { ...current.notifications, ...p.notifications },
                    weather: { ...current.weather, ...p.weather },
                    pills: { ...current.pills, ...p.pills },
                    shortcuts: { ...current.shortcuts, ...p.shortcuts },
                    activities: { ...current.activities, ...p.activities },
                    timer: { ...current.timer, ...p.timer },
                };
            },
        }
    )
);
