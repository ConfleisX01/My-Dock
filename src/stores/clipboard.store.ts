import { create } from "zustand";
import type { ClipItem } from "@/types/clipboard";

/** Historial del portapapeles tal como lo tiene el proceso principal (no se guarda aquí). */
interface ClipboardState {
    items: ClipItem[];
    setItems: (items: ClipItem[]) => void;
}

export const useClipboardStore = create<ClipboardState>((set) => ({
    items: [],
    setItems: (items) => set({ items }),
}));
