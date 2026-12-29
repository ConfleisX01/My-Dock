import { create } from "zustand";

// Páginas de Configuración (el menú y sus grupos están en lib/settings-pages.ts)
const SECTIONS = [
    "startup", "display", "keyboard", "search",
    "appearance", "pills", "bar",
    "notifications", "cards", "packages", "expenses", "focus", "activities",
    "desktop", "weather", "calendar", "clipboard", "hue",
    "phone", "cloud",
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
};

/** Para lo que llega de fuera (la barra de tareas pide abrir una sección): la sección, o nada. */
export function resolveScreenSection(value: unknown): ScreenSection | undefined {
    if (typeof value !== "string") return undefined;
    if ((SECTIONS as readonly string[]).includes(value)) return value as ScreenSection;
    return RENAMED[value];
}

interface ScreenPanelState {
    isOpen: boolean;
    section: ScreenSection;
    // Abre el panel; si se indica una sección, salta directamente a ella
    open: (section?: ScreenSection) => void;
    close: () => void;
    setSection: (section: ScreenSection) => void;
}

export const useScreenPanelStore = create<ScreenPanelState>((set) => ({
    isOpen: false,
    section: "appearance",
    open: (section) => set((s) => ({ isOpen: true, section: section ?? s.section })),
    close: () => set({ isOpen: false }),
    setSection: (section) => set({ section }),
}));
