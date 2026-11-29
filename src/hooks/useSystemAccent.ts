import { useEffect } from "react";
import { useThemeStore } from "@/stores/theme.store";

/**
 * Lee el color de acento de Windows y lo mantiene al día: con el tema "Windows" las píldoras
 * cambian de color en cuanto lo cambias en el sistema.
 */
export function useSystemAccent() {
    useEffect(() => {
        const api = window.dockApi;
        // Opcional: un preload antiguo (dock sin reiniciar) no lo tiene
        if (!api?.getSystemAccent) return;

        const apply = (color: string | null) => useThemeStore.getState().setSystemAccent(color);
        api.getSystemAccent().then(apply).catch(() => { });
        return api.onSystemAccent?.(apply);
    }, []);
}
