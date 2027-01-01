import { create } from "zustand";
import type { WeatherData, WeatherLocation } from "@/lib/weather";

/**
 * El último clima que trajo el dock (la píldora del clima, o la API de la IA cuando la píldora no
 * está): en memoria, para quien lo quiera leer sin pedirlo otra vez
 */
interface WeatherStoreState {
    data: WeatherData | null;
    location: WeatherLocation | null;
    updatedAt: number | null;
    save: (data: WeatherData, location: WeatherLocation) => void;
}

export const useWeatherStore = create<WeatherStoreState>((set) => ({
    data: null,
    location: null,
    updatedAt: null,
    save: (data, location) => set({ data, location, updatedAt: Date.now() }),
}));
