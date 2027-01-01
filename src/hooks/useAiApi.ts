import { useEffect } from "react";
import { buildAiSnapshot } from "@/lib/ai-snapshot";
import { fetchWeather, resolveLocation } from "@/lib/weather";
import { useCalendarStore } from "@/stores/calendar.store";
import { useDndStore } from "@/stores/dnd.store";
import { useExpensesStore } from "@/stores/expenses.store";
import { useGameModeStore } from "@/stores/game-mode.store";
import { useHueStore } from "@/stores/hue.store";
import { useMediaStore } from "@/stores/media.store";
import { useNotesStore } from "@/stores/notes.store";
import { useNotificationStore } from "@/stores/notification.store";
import { usePackagesStore } from "@/stores/packages.store";
import { useRemindersStore } from "@/stores/reminders.store";
import { useSettingsStore } from "@/stores/settings.store";
import { useSubscriptionsStore } from "@/stores/subscriptions.store";
import { useTimerStore } from "@/stores/timer.store";
import { useTodoStore } from "@/stores/todo.store";
import { useWeatherStore } from "@/stores/weather.store";
import type { SystemStats } from "@/types/media";

/** Tras un cambio, cuánto se espera para mandarlo (junta los seguidos) */
const DEBOUNCE_MS = 3000;
/** Aunque nada cambie: la hora, el temporizador y lo que caduca */
const EVERY_MS = 60_000;
/** El clima, si la píldora no lo trae: como mucho cada tanto */
const WEATHER_MS = 30 * 60_000;

const STORES = [
    useSettingsStore, useNotificationStore, usePackagesStore, useExpensesStore, useSubscriptionsStore, useCalendarStore, useRemindersStore,
    useTodoStore, useNotesStore, useTimerStore, useDndStore, useHueStore, useMediaStore, useGameModeStore, useWeatherStore,
] as const;

/**
 * En el dock, con la API de la IA local encendida (Configuración › IA local): le manda a Rust la
 * foto de sus stores (src/lib/ai-snapshot.ts) al cambiar algo y cada minuto. Apagada, nada: ni se
 * arma ni se manda. Las lecturas del sistema solo se escuchan (las pide quien tenga a la vista el
 * monitor del sistema; pedirlas aquí cambiaría su intervalo)
 */
export function useAiApi() {
    useEffect(() => {
        const api = window.dockApi?.aiApi;
        if (!api) return;
        let enabled = false;
        let stats: SystemStats | null = null;
        let debounce: ReturnType<typeof setTimeout> | null = null;
        let weatherAt = 0;

        const publish = () => {
            if (debounce) clearTimeout(debounce);
            debounce = null;
            if (!enabled) return;
            try {
                api.publish(buildAiSnapshot(stats));
            } catch (err) {
                console.error("[ia local] no se pudo armar el estado", err);
            }
        };
        const soon = () => {
            if (!enabled || debounce) return;
            debounce = setTimeout(publish, DEBOUNCE_MS);
        };

        // Sin la píldora del clima, el clima lo trae esto (con la misma ubicación y las mismas unidades)
        const refreshWeather = async () => {
            const share = useSettingsStore.getState().aiShare;
            const { updatedAt } = useWeatherStore.getState();
            const now = Date.now();
            if (!enabled || !share.weather || (updatedAt && now - updatedAt < WEATHER_MS) || now - weatherAt < WEATHER_MS) return;
            weatherAt = now;
            const settings = useSettingsStore.getState().weather;
            try {
                const location = settings.location ?? (await resolveLocation(settings.locationSource));
                const data = await fetchWeather(location, { temperatureUnit: settings.temperatureUnit, windUnit: settings.windUnit, forecastDays: settings.forecastDays });
                useWeatherStore.getState().save(data, location);
            } catch {
                // Sin conexión: se intenta en la siguiente vuelta
            }
        };

        const apply = (on: boolean) => {
            const was = enabled;
            enabled = on;
            if (on && !was) {
                publish();
                void refreshWeather();
            }
        };

        void api.info().then((info) => apply(info.enabled)).catch(() => undefined);
        const offChange = api.onChange((info) => apply(info.enabled));
        const offStats = window.dockApi?.onSystemStats?.((s) => {
            stats = s;
        });
        const offStores = STORES.map((store) => (store as { subscribe: (listener: () => void) => () => void }).subscribe(soon));
        const timer = setInterval(() => {
            publish();
            void refreshWeather();
        }, EVERY_MS);

        return () => {
            offChange();
            offStats?.();
            offStores.forEach((off) => off());
            clearInterval(timer);
            if (debounce) clearTimeout(debounce);
        };
    }, []);
}
