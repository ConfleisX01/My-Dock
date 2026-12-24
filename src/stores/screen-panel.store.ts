import { create } from "zustand";

const SECTIONS = ["appearance", "weather", "widgets", "notifications", "subscriptions", "phone", "cloud", "display", "apps", "taskbar", "gamemode", "keyboard", "calendar"] as const;

export type ScreenSection = (typeof SECTIONS)[number];

/** Para lo que llega de fuera (la barra de tareas pide abrir una sección) */
export const isScreenSection = (value: unknown): value is ScreenSection =>
    typeof value === "string" && (SECTIONS as readonly string[]).includes(value);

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
