import { useEffect } from "react";
import { useClipboardStore } from "@/stores/clipboard.store";
import { useSettingsStore } from "@/stores/settings.store";

/**
 * Activa el historial del portapapeles en el proceso principal (solo mientras la píldora está
 * activada en Configuración) y mantiene la lista al día.
 */
export function useClipboardHistory() {
    const enabled = useSettingsStore((s) => s.pills.clipboard);

    useEffect(() => {
        const api = window.dockApi?.clipboard;
        if (!api) return; // preload antiguo (dock sin reiniciar)
        api.setEnabled(enabled);
        if (!enabled) return;
        const { setItems } = useClipboardStore.getState();
        void api.list().then(setItems);
        return api.onChange(setItems);
    }, [enabled]);
}
