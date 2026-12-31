import { useEffect } from "react";
import { useTopBar } from "@/hooks/useTopBar";
import { useHueStore } from "@/stores/hue.store";
import { useSettingsStore } from "@/stores/settings.store";

const ERROR_MS = 4000;

/**
 * Luz Hue: el servicio de Python solo corre mientras la píldora está activada en
 * Configuración › Píldoras o el foco se ve en la barra superior; aquí se le avisa y se recibe su
 * estado en vivo (la barra superior solo lo escucha).
 */
export function useHue() {
    const pill = useSettingsStore((s) => s.pillLayout.some((p) => p.id === "hue" && p.visible));
    const topBar = useSettingsStore((s) => s.topBar.hue);
    // Solo con la barra superior activada (en la app de escritorio)
    const { state: bar } = useTopBar();
    const enabled = pill || (topBar && !!bar?.settings.enabled);
    const address = useSettingsStore((s) => s.hue.address);

    // Antes que setEnabled: el servicio arranca ya con el foco elegido
    useEffect(() => {
        void window.dockApi?.hue?.setAddress?.(address);
    }, [address]);

    useEffect(() => {
        window.dockApi?.hue?.setEnabled(enabled);
    }, [enabled]);

    useEffect(() => {
        const api = window.dockApi?.hue;
        if (!api) return;
        const store = useHueStore.getState();
        let alive = true;
        let errorTimer: ReturnType<typeof setTimeout> | undefined;

        // Estado actual (p. ej. tras recargar la UI con el foco ya conectado)
        void api.get().then((snapshot) => alive && snapshot && store.hydrate(snapshot));

        const offs = [
            api.onStatus(store.setStatus),
            api.onState(store.setState),
            api.onCatalog(store.setCatalog),
            api.onError((message) => {
                store.setError(message);
                clearTimeout(errorTimer);
                errorTimer = setTimeout(() => useHueStore.getState().setError(null), ERROR_MS);
            }),
        ];
        return () => {
            alive = false;
            clearTimeout(errorTimer);
            offs.forEach((off) => off());
        };
    }, []);
}
