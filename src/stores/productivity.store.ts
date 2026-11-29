import { create } from "zustand";

/** Sección visible de la píldora de Productividad: se puede abrir en una concreta desde fuera. */
interface ProductivityState {
    section: string;
    setSection: (section: string) => void;
}

export const useProductivityStore = create<ProductivityState>((set) => ({
    section: "todo",
    setSection: (section) => set({ section }),
}));
