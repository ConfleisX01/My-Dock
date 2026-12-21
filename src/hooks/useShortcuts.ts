import { useEffect } from "react";
import { openSettings, runDeckAction, runShortcut } from "@/lib/keyboard-mode";
import type { ShortcutAction } from "@/lib/shortcuts";
import { useSettingsStore } from "@/stores/settings.store";
import { useShortcutStatusStore } from "@/stores/shortcut-status.store";

/**
 * Registra en Windows los atajos de Configuración › Teclado y ejecuta su acción al pulsarlos (y la
 * de los botones del teléfono que viven en la UI).
 */
export function useShortcuts() {
    const shortcuts = useSettingsStore((s) => s.shortcuts);

    useEffect(() => {
        const api = window.dockApi;
        if (!api?.setShortcuts) return; // fuera del dock (en un navegador)
        api.setShortcuts(shortcuts).then(useShortcutStatusStore.getState().setStatus).catch(() => { });
    }, [shortcuts]);

    useEffect(() => window.dockApi?.onShortcut?.((action) => runShortcut(action as ShortcutAction)), []);

    // Botones del teléfono que piden algo de la UI (No molestar, temporizador)
    useEffect(() => window.dockApi?.deck?.onAction((action) => runDeckAction(action)), []);

    // Menú de la bandeja del sistema (solo en la versión con Tauri)
    useEffect(() => window.dockApi?.onTrayAction?.((action) => {
        if (action === "settings") openSettings();
    }), []);
}
