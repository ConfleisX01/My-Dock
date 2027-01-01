import { useCallback, useEffect, useRef, useState } from "react";
import {
    fetchWeather, resolveLocation, type WeatherData, type WeatherLocation,
} from "@/lib/weather";
import { useSettingsStore } from "@/stores/settings.store";
import { useWeatherStore } from "@/stores/weather.store";

const RETRY_MS = 60 * 1000; // reintento más rápido si la petición falla

interface WeatherState {
    data: WeatherData | null;
    location: WeatherLocation | null;
    error: string | null;
    updatedAt: Date | null;
}

// Toda la configuración (ubicación, unidades, intervalo) sale de Configuración → Clima
export function useWeather() {
    const [state, setState] = useState<WeatherState>({
        data: null, location: null, error: null, updatedAt: null,
    });
    const [refreshing, setRefreshing] = useState(false);

    const {
        location: manualLocation, locationSource, refreshMinutes, temperatureUnit, windUnit, forecastDays,
    } = useSettingsStore((s) => s.weather);
    // Ubicación detectada, recordada por método para no volver a pedirla en cada ciclo
    const autoLocation = useRef<{ source: string; location: WeatherLocation } | null>(null);
    const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
    const controller = useRef<AbortController | null>(null);

    const load = useCallback(async () => {
        if (timer.current) clearTimeout(timer.current);
        controller.current?.abort();
        const ac = new AbortController();
        controller.current = ac;

        let nextIn = refreshMinutes * 60 * 1000;
        try {
            let location = manualLocation;
            if (!location) {
                if (autoLocation.current?.source !== locationSource) {
                    autoLocation.current = { source: locationSource, location: await resolveLocation(locationSource, ac.signal) };
                }
                location = autoLocation.current.location;
            }
            const data = await fetchWeather(location, { temperatureUnit, windUnit, forecastDays }, ac.signal);
            setState({ data, location, error: null, updatedAt: new Date() });
            useWeatherStore.getState().save(data, location);
        } catch (err) {
            if (ac.signal.aborted) return;
            // Conserva los últimos datos válidos y solo muestra el error
            setState((s) => ({ ...s, error: err instanceof Error ? err.message : "Error al obtener el clima" }));
            nextIn = RETRY_MS;
        } finally {
            if (controller.current === ac) setRefreshing(false);
        }

        timer.current = setTimeout(load, nextIn);
    }, [manualLocation, locationSource, refreshMinutes, temperatureUnit, windUnit, forecastDays]);

    const refresh = useCallback(() => {
        setRefreshing(true);
        void load();
    }, [load]);

    useEffect(() => {
        void load();
        // Al recuperar la conexión se actualiza de inmediato en lugar de esperar al siguiente ciclo
        window.addEventListener("online", load);

        return () => {
            window.removeEventListener("online", load);
            if (timer.current) clearTimeout(timer.current);
            controller.current?.abort();
        };
    }, [load]);

    return {
        ...state,
        loading: !state.data && !state.error,
        refreshing,
        refresh,
    };
}
