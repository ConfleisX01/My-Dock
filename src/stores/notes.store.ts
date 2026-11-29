import { create } from "zustand";
import { persist } from "zustand/middleware";
import { dockStorage } from "@/lib/storage";

export interface Note {
    id: string;
    text: string; // la primera línea hace de título
    createdAt: number;
    updatedAt: number;
    pinned: boolean;
}

interface NotesState {
    notes: Note[];
    create: () => string; // devuelve el id de la nota nueva (vacía)
    update: (id: string, text: string) => void;
    remove: (id: string) => void;
    togglePin: (id: string) => void;
    /** Quita las notas vacías (al salir del editor sin escribir nada) */
    prune: () => void;
}

export const useNotesStore = create<NotesState>()(
    persist(
        (set) => ({
            notes: [],
            create: () => {
                const id = crypto.randomUUID();
                const now = Date.now();
                set((s) => ({ notes: [{ id, text: "", createdAt: now, updatedAt: now, pinned: false }, ...s.notes] }));
                return id;
            },
            update: (id, text) =>
                set((s) => ({ notes: s.notes.map((n) => (n.id === id && n.text !== text ? { ...n, text, updatedAt: Date.now() } : n)) })),
            remove: (id) => set((s) => ({ notes: s.notes.filter((n) => n.id !== id) })),
            togglePin: (id) => set((s) => ({ notes: s.notes.map((n) => (n.id === id ? { ...n, pinned: !n.pinned } : n)) })),
            prune: () => set((s) => ({ notes: s.notes.filter((n) => n.text.trim()) })),
        }),
        { name: "my-dock:notes", storage: dockStorage }
    )
);

/** Título (primera línea con texto) y vista previa (lo siguiente) de una nota */
export function noteParts(text: string) {
    const lines = text.split("\n").map((l) => l.trim()).filter(Boolean);
    return { title: lines[0] ?? "Nota vacía", preview: lines.slice(1).join(" ") };
}
