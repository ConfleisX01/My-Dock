import { create } from "zustand";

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
    open: (id) => set({ activeId: id }),
    close: (id) => set((s) => (id === undefined || s.activeId === id ? { activeId: null } : s)),
    toggle: (id) => set((s) => ({ activeId: s.activeId === id ? null : id })),
    setEngaged: (id, engaged) =>
        set((s) => {
            if (engaged) return s.engagedId === id ? s : { engagedId: id };
            return s.engagedId === id ? { engagedId: null } : s;
        }),
}));
