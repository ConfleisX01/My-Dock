import { useEffect, useRef } from "react";
import { useActivityStore } from "@/stores/activity.store";
import { useSettingsStore } from "@/stores/settings.store";
import { useUpdaterStore } from "@/stores/updater.store";
import type { UpdaterState } from "@/types/updater";

const FIRST_CHECK_MS = 30_000; // tras arrancar, sin competir con el resto del inicio
const EVERY_MS = 6 * 60 * 60 * 1000;

const announce = (state: UpdaterState) => {
    if (state.status === "ready" && state.version) useActivityStore.getState().show({ kind: "update", version: state.version });
};

/**
 * Actualizaciones automáticas: comprueba al arrancar y cada 6 horas (si no se desactivó en
 * Configuración › Inicio y actualizaciones). Cuando una versión nueva queda descargada, lo avisa la isla de
 * actividad, y lo recuerda en cada comprobación; al pulsarla se instala (ver
 * src-tauri/src/updater.rs).
 */
export function useUpdater() {
    const auto = useSettingsStore((s) => s.updates.auto);
    const announced = useRef<string | null>(null);

    // Estado en vivo; aviso en la isla en cuanto una versión queda lista (una vez por versión)
    useEffect(() => {
        const api = window.dockApi?.updater;
        if (!api) return;
        return api.onStatus((state) => {
            useUpdaterStore.getState().set(state);
            if (state.status === "ready" && state.version !== announced.current) {
                announced.current = state.version;
                announce(state);
            }
        });
    }, []);

    useEffect(() => {
        const api = window.dockApi?.updater;
        if (!api || !auto) return;
        // Si ya había una lista, la comprobación la devuelve tal cual: se recuerda
        const check = () => void api.check().then(announce).catch(() => {});
        const first = setTimeout(check, FIRST_CHECK_MS);
        const every = setInterval(check, EVERY_MS);
        return () => {
            clearTimeout(first);
            clearInterval(every);
        };
    }, [auto]);
}
