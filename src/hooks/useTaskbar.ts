import { useCallback, useEffect, useRef, useState } from "react";
import type { TaskbarSettings, TaskbarState } from "@/types/taskbar";

/** Ajustes y estado de la barra de tareas propia; viven en el proceso principal (solo Tauri) */
export function useTaskbar() {
    const api = window.dockApi?.taskbar;
    const [state, setState] = useState<TaskbarState | null>(null);
    // Cada cambio lleva su número: con varios seguidos (activar y desactivar rápido) las
    // respuestas pueden llegar desordenadas y una vieja pisaría el estado bueno
    const latest = useRef(0);

    useEffect(() => {
        if (!api) return;
        // Si llega un cambio antes que la primera lectura, esa lectura ya es vieja: no lo pisa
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
        async (patch: Partial<TaskbarSettings>) => {
            if (!api) return;
            const turn = ++latest.current;
            // Optimista: la respuesta trae el estado real
            setState((s) => (s ? { ...s, settings: { ...s.settings, ...patch } } : s));
            try {
                const next = await api.set(patch);
                if (turn === latest.current) setState(next);
            } catch {
                // Sin respuesta: se vuelve a lo que diga Rust
                if (turn === latest.current) api.get().then(setState).catch(() => {});
            }
        },
        [api]
    );

    return { available: !!api, state, update };
}
