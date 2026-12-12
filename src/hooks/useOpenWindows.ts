import { useEffect, useState } from "react";
import type { OpenWindow } from "@/types/apps";

/**
 * Ventanas abiertas para la barra de tareas propia. Mientras se usa, el helper las recorre; al
 * desmontar deja de hacerlo.
 */
export function useOpenWindows() {
    const [windows, setWindows] = useState<OpenWindow[]>([]);

    useEffect(() => {
        const api = window.dockApi;
        if (!api?.listWindows || !api.onWindows) return;
        let alive = true;
        const off = api.onWindows(setWindows);
        api.listWindows(true).then((list) => alive && setWindows(list)).catch(() => {});
        return () => {
            alive = false;
            off();
            void api.listWindows?.(false);
        };
    }, []);

    return windows;
}
