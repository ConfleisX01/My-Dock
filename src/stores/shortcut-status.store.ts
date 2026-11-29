import { create } from "zustand";
import type { ShortcutAction, ShortcutStatus } from "@/lib/shortcuts";

// Resultado de registrar los atajos en Windows (no se guarda: se recalcula al arrancar)
interface ShortcutStatusState {
    available: boolean; // false fuera de Electron o con un preload antiguo
    status: Partial<Record<ShortcutAction, ShortcutStatus>>;
    setStatus: (status: Partial<Record<ShortcutAction, ShortcutStatus>>) => void;
}

export const useShortcutStatusStore = create<ShortcutStatusState>((set) => ({
    available: false,
    status: {},
    setStatus: (status) => set({ status, available: true }),
}));
