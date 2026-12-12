import { create } from "zustand";

/** Día que se ve en la píldora del calendario (la paleta puede abrirla en uno concreto). No se guarda. */
interface CalendarViewState {
    day: number | null; // ms de cualquier hora de ese día; null = hoy
    adding: boolean; // formulario de evento nuevo abierto
    show: (day: number | null, adding?: boolean) => void;
    setAdding: (adding: boolean) => void;
}

export const useCalendarViewStore = create<CalendarViewState>((set) => ({
    day: null,
    adding: false,
    show: (day, adding = false) => set({ day, adding }),
    setAdding: (adding) => set({ adding }),
}));
