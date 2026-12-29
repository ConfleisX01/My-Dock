import { create } from "zustand";
import { pillOnDesktop, useSettingsStore } from "@/stores/settings.store";

// Píldora oculta en Configuración › Píldoras (o que está en el escritorio como widget): abrirla
// (desde otra isla o un atajo) no haría nada visible y atenuaría las demás, así que se ignora
const hidden = (id: string) => {
    const settings = useSettingsStore.getState();
    return settings.pillLayout.some((p) => p.id === id && !p.visible) || pillOnDesktop(settings.desktopWidgets, id);
};

interface WidgetState {
    activeId: string | null;
    // Píldora que se está usando ahora (puntero encima o escribiendo): no se le roba el sitio
    engagedId: string | null;
    open: (id: string) => void;
    close: (id?: string) => void;
    toggle: (id: string) => void;
    setEngaged: (id: string, engaged: boolean) => void;
}

export const useWidgetsStore = create<WidgetState>((set) => ({
    activeId: null,
    engagedId: null,
    open: (id) => {
        if (!hidden(id)) set({ activeId: id });
    },
    close: (id) => set((s) => (id === undefined || s.activeId === id ? { activeId: null } : s)),
    toggle: (id) => set((s) => (s.activeId === id ? { activeId: null } : hidden(id) ? s : { activeId: id })),
    setEngaged: (id, engaged) =>
        set((s) => {
            if (engaged) return s.engagedId === id ? s : { engagedId: id };
            return s.engagedId === id ? { engagedId: null } : s;
        }),
}));
