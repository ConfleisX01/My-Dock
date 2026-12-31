import { useCallback, useEffect, useRef, useState } from "react";
import type { TopBarNativeSettings, TopBarState } from "@/types/topbar";

/**
 * Ajustes y estado de la barra superior (src-tauri/src/topbar.rs): si está activada, en qué
 * monitor está ahora y si reserva su sitio. Viven en el proceso principal (solo Tauri).
 */
export function useTopBar() {
    const api = window.dockApi?.topbar;
    const [state, setState] = useState<TopBarState | null>(null);
    // Cada cambio lleva su número: una respuesta vieja no pisa la de un cambio más nuevo
    const latest = useRef(0);

    useEffect(() => {
        if (!api) return;
        // Si llega un cambio antes que la primera lectura, esa lectura ya es vieja
        let changed = false;
        let alive = true;
        const off = api.onChange((next) => {
            changed = true;
            setState(next);
        });
        api.get().then((first) => alive && !changed && setState(first)).catch(() => {});
        return () => {
            alive = false;
            off();
        };
    }, [api]);

    const update = useCallback(
        async (patch: Partial<TopBarNativeSettings>) => {
            if (!api) return;
            const turn = ++latest.current;
            setState((s) => (s ? { ...s, settings: { ...s.settings, ...patch } } : s));
            try {
                const next = await api.set(patch);
                if (turn === latest.current) setState(next);
            } catch {
                if (turn === latest.current) api.get().then(setState).catch(() => {});
            }
        },
        [api]
    );

    return { available: !!api, state, update };
}
