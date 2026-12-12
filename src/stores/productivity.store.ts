import { create } from "zustand";

/**
 * Píldora de Productividad: sección visible y nota abierta en el editor. Se pueden fijar desde fuera
 * (p. ej. la paleta de comandos abre directamente una nota).
 */
interface ProductivityState {
    section: string;
    noteId: string | null;
    setSection: (section: string) => void;
    openNote: (id: string | null) => void;
}

export const useProductivityStore = create<ProductivityState>((set) => ({
    section: "todo",
    noteId: null,
    setSection: (section) => set({ section }),
    openNote: (noteId) => set({ noteId }),
}));
