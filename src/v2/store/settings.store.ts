import { create } from "zustand";
import { persist } from "zustand/middleware";
import type { LocationSource, TemperatureUnit, WeatherLocation, WindUnit } from "../lib/weather";

const MAX_SOUND_BYTES = 2 * 1024 * 1024; // el audio se guarda en localStorage como data URL

export interface NotificationSettings {
    toastEnabled: boolean;
    durationMs: number;
    soundEnabled: boolean;
    sound: string | null; // data URL de un audio propio; null = sonido por defecto
    soundName: string | null;
    volume: number; // 0-1
}

export interface WeatherSettings {
    location: WeatherLocation | null; // null = ubicación automática
    locationSource: LocationSource; // cómo se detecta la ubicación automática
    refreshMinutes: number;
    temperatureUnit: TemperatureUnit;
    windUnit: WindUnit;
    forecastDays: number; // incluye hoy
}

export const DEFAULT_WEATHER: WeatherSettings = {
    location: null,
    locationSource: "device",
    refreshMinutes: 15,
    temperatureUnit: "celsius",
    windUnit: "kmh",
    forecastDays: 7,
};

interface SettingsState {
    notifications: NotificationSettings;
    setNotifications: (patch: Partial<NotificationSettings>) => void;
    weather: WeatherSettings;
    setWeather: (patch: Partial<WeatherSettings>) => void;
    // Pasa null para volver al sonido por defecto
    setNotificationSound: (file: File | null) => Promise<void>;
};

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
            notifications: {
                toastEnabled: true,
                durationMs: 5000,
                soundEnabled: true,
                sound: null,
                soundName: null,
                volume: 0.6,
            },
            setNotifications: (patch) =>
                set((s) => ({ notifications: { ...s.notifications, ...patch } })),
            weather: DEFAULT_WEATHER,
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
            // Mezcla por sección para que las opciones nuevas tomen su valor por defecto
            merge: (persisted, current) => {
                const p = (persisted ?? {}) as Partial<SettingsState>;
                return {
                    ...current,
                    ...p,
                    notifications: { ...current.notifications, ...p.notifications },
                    weather: { ...current.weather, ...p.weather },
                };
            },
        }
    )
);
