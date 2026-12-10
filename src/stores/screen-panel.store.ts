import { create } from "zustand";

export type ScreenSection = "appearance" | "weather" | "widgets" | "notifications" | "display" | "apps" | "gamemode" | "keyboard" | "calendar";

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
