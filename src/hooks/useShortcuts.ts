import { useEffect } from "react";
import { openSettings, runShortcut } from "@/lib/keyboard-mode";
import type { ShortcutAction } from "@/lib/shortcuts";
import { useSettingsStore } from "@/stores/settings.store";
import { useShortcutStatusStore } from "@/stores/shortcut-status.store";

/** Registra en Windows los atajos de Configuración › Teclado y ejecuta su acción al pulsarlos. */
export function useShortcuts() {
    const shortcuts = useSettingsStore((s) => s.shortcuts);

    useEffect(() => {
        const api = window.dockApi;
        if (!api?.setShortcuts) return; // preload antiguo (dock sin reiniciar)
        api.setShortcuts(shortcuts).then(useShortcutStatusStore.getState().setStatus).catch(() => { });
    }, [shortcuts]);

    useEffect(() => window.dockApi?.onShortcut?.((action) => runShortcut(action as ShortcutAction)), []);

    // Menú de la bandeja del sistema (solo en la versión con Tauri)
    useEffect(() => window.dockApi?.onTrayAction?.((action) => {
        if (action === "settings") openSettings();
    }), []);
}
