import { create } from "zustand";
import type { UpdaterState } from "@/types/updater";

/** Estado del actualizador (lo informa el backend; no se guarda) */
export const useUpdaterStore = create<{ state: UpdaterState | null; set: (state: UpdaterState) => void }>((set) => ({
    state: null,
    set: (state) => set({ state }),
}));
