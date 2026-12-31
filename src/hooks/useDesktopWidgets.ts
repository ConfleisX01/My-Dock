import { useEffect } from "react";
import { useSettingsStore } from "@/stores/settings.store";

/**
 * Los widgets del escritorio (src/desktop/): los enciende, los cambia de esquina o los apaga el dock
 * según sus ajustes (Configuración › Widgets del escritorio); van en la ventana del escritorio. Sin
 * ninguno de los dos cuadros, apagados
 */
export function useDesktopWidgets() {
    const enabled = useSettingsStore((s) => s.desktopWidgets.enabled && (s.desktopWidgets.packages || s.desktopWidgets.finances));
    const corner = useSettingsStore((s) => s.desktopWidgets.corner);

    useEffect(() => {
        window.dockApi?.desktopWidgets?.set(enabled, corner).catch((err: unknown) => console.error("[widgets] no se pudieron cambiar", err));
    }, [enabled, corner]);
}
