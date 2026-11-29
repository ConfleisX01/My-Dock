import { create } from "zustand";
import { persist } from "zustand/middleware";
import { dockStorage } from "@/lib/storage";

const MAX_RECENT = 12;

/** Paleta de comandos: si está abierta y los comandos usados hace poco (estos sí se guardan). */
interface PaletteState {
    isOpen: boolean;
    recent: string[]; // ids de comandos, del más reciente al más antiguo
    open: () => void;
    close: () => void;
    used: (id: string) => void;
}

export const usePaletteStore = create<PaletteState>()(
    persist(
        (set) => ({
            isOpen: false,
            recent: [],
            open: () => set({ isOpen: true }),
            close: () => set({ isOpen: false }),
            used: (id) => set((s) => ({ recent: [id, ...s.recent.filter((r) => r !== id)].slice(0, MAX_RECENT) })),
        }),
        // Solo el historial de uso: abierta o cerrada no tiene sentido entre reinicios
        { name: "my-dock:palette", storage: dockStorage, partialize: (s) => ({ recent: s.recent }) }
    )
);
