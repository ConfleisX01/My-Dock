import { create } from "zustand";
import { currentView } from "@/lib/tauri-bridge";

// Páginas de Configuración (el menú y sus grupos están en lib/settings-pages.ts)
const SECTIONS = [
    "startup", "display", "keyboard", "search",
    "appearance", "pills", "bar", "topbar",
    "notifications", "cards", "ai-notifications", "packages", "expenses", "focus", "activities",
    "desktop", "screensaver", "weather", "calendar", "clipboard", "hue",
    "phone", "cloud", "ai-api",
] as const;

export type ScreenSection = (typeof SECTIONS)[number];

/** Nombres de antes de agruparlas (los pueden mandar la barra de tareas o una versión anterior). */
const RENAMED: Record<string, ScreenSection> = {
    widgets: "pills",
    apps: "bar",
    taskbar: "bar",
    subscriptions: "cards",
    paquetes: "packages",
    gastos: "expenses",
    gamemode: "focus",
    salvapantallas: "screensaver",
    ia: "ai-api",
};

/** Para lo que llega de fuera (la barra de tareas pide abrir una sección): la sección, o nada. */
export function resolveScreenSection(value: unknown): ScreenSection | undefined {
    if (typeof value !== "string") return undefined;
    if ((SECTIONS as readonly string[]).includes(value)) return value as ScreenSection;
    return RENAMED[value];
}

interface ScreenPanelState {
    /** El panel dentro del dock (solo en el navegador: en la app, Configuración es su propia ventana) */
    isOpen: boolean;
    section: ScreenSection;
    // Abre la configuración; si se indica una sección, salta directamente a ella
    open: (section?: ScreenSection) => void;
    close: () => void;
    setSection: (section: ScreenSection) => void;
}

/**
 * En la app, Configuración es una ventana aparte (src-tauri/src/settings_window.rs): el dock la
 * abre o la trae al frente, y ella cambia de página. En el navegador, el panel de siempre.
 */
export const useScreenPanelStore = create<ScreenPanelState>((set) => ({
    isOpen: false,
    section: "appearance",
    open: (section) => {
        const api = window.dockApi?.settings;
        if (api && currentView() !== "settings") {
            void api.open(section ?? null);
            return;
        }
        set((s) => ({ isOpen: true, section: section ?? s.section }));
    },
    close: () => {
        if (currentView() === "settings") void window.dockApi?.settings?.close();
        else set({ isOpen: false });
    },
    setSection: (section) => set({ section }),
}));
