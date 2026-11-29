import { useEffect, useMemo } from "react";
import { useAppsStore } from "@/stores/apps.store";

/**
 * Mantiene al helper vigilando qué apps fijadas están abiertas y guarda el resultado en el store
 * (`running`). Se vuelve a enviar la lista cada vez que cambian las apps fijadas. Con la barra
 * oculta (`enabled = false`) no se vigila nada: el helper deja de recorrer ventanas.
 */
export function useRunningApps(enabled: boolean) {
    const pinned = useAppsStore((s) => s.pinned);
    const setRunning = useAppsStore((s) => s.setRunning);
    // Solo importa el conjunto de targets: renombrar o cambiar el icono no debe reenviar nada
    const targets = useMemo(() => (enabled ? pinned.map((p) => p.target) : []), [enabled, pinned]);
    const key = targets.join("\n");

    useEffect(() => {
        window.dockApi?.watchApps?.(key ? key.split("\n") : []);
    }, [key]);

    useEffect(() => window.dockApi?.onAppsRunning?.(setRunning), [setRunning]);

    // Al desmontar, deja de vigilar
    useEffect(() => () => window.dockApi?.watchApps?.([]), []);
}
