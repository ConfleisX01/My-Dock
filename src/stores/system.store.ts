import { create } from "zustand";
import type { SystemStats } from "@/types/media";

export const HISTORY_SIZE = 60; // muestras que guardan las gráficas

/** Lecturas del monitor del sistema (no se guardan: solo mientras la píldora está a la vista). */
interface SystemState {
    history: SystemStats[]; // de más antigua a más reciente
    push: (stats: SystemStats) => void;
}

export const useSystemStore = create<SystemState>((set) => ({
    history: [],
    push: (stats) => set((s) => ({ history: [...s.history.slice(-(HISTORY_SIZE - 1)), stats] })),
}));
