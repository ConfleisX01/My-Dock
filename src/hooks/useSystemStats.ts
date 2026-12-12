import { useEffect } from "react";
import { useSystemStore } from "@/stores/system.store";

// Cada cuánto se mide: contraída basta con un vistazo; abierta, las gráficas van más finas
const COLLAPSED_MS = 2000;
const OPEN_MS = 1000;

/** Pide al helper que mida mientras la píldora del monitor existe (ver helper/SystemStats.cs). */
export function useSystemStats(open: boolean) {
    useEffect(() => window.dockApi?.onSystemStats?.(useSystemStore.getState().push), []);

    useEffect(() => {
        window.dockApi?.mediaCommand(`stats ${open ? OPEN_MS : COLLAPSED_MS}`);
    }, [open]);

    // Al quitar la píldora (o recargar), el helper deja de medir
    useEffect(() => () => window.dockApi?.mediaCommand("stats 0"), []);
}
