import { useCallback, useEffect, useState } from "react";
import type { TaskbarSettings, TaskbarState } from "@/types/taskbar";

/** Ajustes y estado de la barra de tareas propia; viven en el proceso principal (solo Tauri) */
export function useTaskbar() {
    const api = window.dockApi?.taskbar;
    const [state, setState] = useState<TaskbarState | null>(null);

    useEffect(() => {
        if (!api) return;
        api.get().then(setState).catch(() => {});
        return api.onChange(setState);
    }, [api]);

    const update = useCallback(
        async (patch: Partial<TaskbarSettings>) => {
            if (!api) return;
            // Optimista: la respuesta trae el estado real
            setState((s) => (s ? { ...s, settings: { ...s.settings, ...patch } } : s));
            setState(await api.set(patch));
        },
        [api]
    );

    return { available: !!api, state, update };
}
