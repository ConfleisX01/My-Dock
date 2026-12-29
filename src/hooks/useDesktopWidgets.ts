import { useEffect } from "react";
import { useSettingsStore } from "@/stores/settings.store";

/**
 * Los widgets del escritorio (src/desktop/): su ventana la crea, la mueve de esquina o la cierra el
 * dock según sus ajustes (Configuración › Widgets del escritorio). Sin ninguno de los dos, se cierra
 */
export function useDesktopWidgets() {
    const enabled = useSettingsStore((s) => s.desktopWidgets.enabled && (s.desktopWidgets.packages || s.desktopWidgets.finances));
    const corner = useSettingsStore((s) => s.desktopWidgets.corner);

    useEffect(() => {
        window.dockApi?.desktopWidgets?.set(enabled, corner).catch((err: unknown) => console.error("[widgets] no se pudo cambiar su ventana", err));
    }, [enabled, corner]);
}
