import { create } from "zustand";
import type { HueCatalog, HueSnapshot, HueState, HueStatus } from "@/types/hue";

/** Luz Hue en vivo (lo informa el servicio de Python; no se guarda). */
interface HueStore {
    status: HueStatus;
    message: string;
    state: HueState | null;
    catalog: HueCatalog | null;
    error: string | null;
    hydrate: (snapshot: HueSnapshot) => void;
    setStatus: (status: { status: HueStatus; message: string }) => void;
    setState: (state: HueState) => void;
    // Cambio inmediato en la UI; el foco responde con su estado real y lo corrige si hace falta
    patch: (partial: Partial<HueState>) => void;
    setCatalog: (catalog: HueCatalog) => void;
    setError: (error: string | null) => void;
}

export const useHueStore = create<HueStore>((set) => ({
    status: "off",
    message: "",
    state: null,
    catalog: null,
    error: null,
    hydrate: ({ status, message, state, catalog }) => set({ status, message, state, catalog }),
    setStatus: ({ status, message }) =>
        set((s) => ({ status, message, state: status === "connected" ? s.state : null })),
    setState: (state) => set({ state }),
    patch: (partial) => set((s) => (s.state ? { state: { ...s.state, ...partial } } : {})),
    setCatalog: (catalog) => set({ catalog }),
    setError: (error) => set({ error }),
}));
