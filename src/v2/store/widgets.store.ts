import { create } from "zustand";

interface WidgetState {
    activeId: string | null;
    open: (id: string) => void;
    close: (id?: string) => void;
    toggle: (id: string) => void;
};

export const useWidgetsStore = create<WidgetState>((set) => ({
    activeId: null,
    open: (id) => set({ activeId: id }),
    close: (id) => set((s) => (id === undefined || s.activeId === id ? { activeId: null } : s )),
    toggle: (id) => set((s) =>  ({ activeId: s.activeId === id ? null : id }))
}));
