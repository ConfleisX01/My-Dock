import { useEffect } from "react";
import { SettingsDialog } from "@/components/ScreenPanel";
import { useStoreSync } from "@/hooks/useStoreSync";
import { useSystemAccent } from "@/hooks/useSystemAccent";
import { useThemeVars } from "@/hooks/useThemeVars";
import { SHARED_STORES, useDockConnection } from "@/lib/settings-link";
import { resolveScreenSection, useScreenPanelStore } from "@/stores/screen-panel.store";

const goTo = (value: unknown) => {
    const section = resolveScreenSection(value);
    if (section) useScreenPanelStore.getState().setSection(section);
};

/** Escribiendo, Escape es del campo (borrar la búsqueda, cerrar una lista), no de la ventana */
const typing = (target: EventTarget | null) =>
    target instanceof HTMLElement && (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName));

/**
 * La ventana de Configuración (src-tauri/src/settings_window.rs): la misma configuración que antes
 * salía encima del dock, en su propia ventana. Lo que solo sabe o hace el dock lo pide por
 * src/lib/settings-link.ts
 */
export function SettingsApp() {
    useThemeVars();
    useSystemAccent();
    useStoreSync(SHARED_STORES);
    useDockConnection();

    // Ya pintada, se enseña (con la barra de título del tema) y va a la página que se pidió; si se
    // vuelve a abrir desde el dock en otra página, cambia
    useEffect(() => {
        const api = window.dockApi?.settings;
        if (!api) return;
        const off = api.onSection(goTo);
        let frame = requestAnimationFrame(() => {
            frame = requestAnimationFrame(() => {
                const scheme = getComputedStyle(document.documentElement).getPropertyValue("--pill-scheme").trim();
                void api.ready(scheme !== "light").then(goTo);
            });
        });
        return () => {
            off();
            cancelAnimationFrame(frame);
        };
    }, []);

    useEffect(() => {
        const onKey = (e: KeyboardEvent) => {
            if (e.key === "Escape" && !e.defaultPrevented && !typing(e.target)) useScreenPanelStore.getState().close();
        };
        window.addEventListener("keydown", onKey);
        return () => window.removeEventListener("keydown", onKey);
    }, []);

    return <SettingsDialog windowed onClose={() => useScreenPanelStore.getState().close()} />;
}
