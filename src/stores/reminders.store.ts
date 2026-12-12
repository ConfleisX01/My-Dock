import { create } from "zustand";
import { persist } from "zustand/middleware";
import { dockStorage } from "@/lib/storage";

export type ReminderRepeat = "none" | "daily" | "weekly";

export interface Reminder {
    id: string;
    text: string;
    at: number; // ms: cuándo avisa (en los repetidos, la próxima vez)
    repeat: ReminderRepeat;
    done: boolean; // ya avisó (los que no se repiten) o se marcó a mano
    createdAt: number;
}

const STEP: Record<Exclude<ReminderRepeat, "none">, number> = { daily: 86_400_000, weekly: 7 * 86_400_000 };

interface RemindersState {
    reminders: Reminder[];
    add: (text: string, at: number, repeat?: ReminderRepeat) => void;
    toggleDone: (id: string) => void;
    remove: (id: string) => void;
    cycleRepeat: (id: string) => void;
    clearDone: () => void;
    /** Ya avisó: los que se repiten pasan a la próxima vez (futura); los demás quedan hechos */
    fired: (id: string, now?: number) => void;
}

export const useRemindersStore = create<RemindersState>()(
    persist(
        (set) => ({
            reminders: [],
            add: (text, at, repeat = "none") =>
                set((s) => ({
                    reminders: [...s.reminders, { id: crypto.randomUUID(), text, at, repeat, done: false, createdAt: Date.now() }],
                })),
            toggleDone: (id) => set((s) => ({ reminders: s.reminders.map((r) => (r.id === id ? { ...r, done: !r.done } : r)) })),
            remove: (id) => set((s) => ({ reminders: s.reminders.filter((r) => r.id !== id) })),
            cycleRepeat: (id) =>
                set((s) => ({
                    reminders: s.reminders.map((r) =>
                        r.id === id ? { ...r, repeat: r.repeat === "none" ? "daily" : r.repeat === "daily" ? "weekly" : "none" } : r
                    ),
                })),
            clearDone: () => set((s) => ({ reminders: s.reminders.filter((r) => !r.done) })),
            fired: (id, now = Date.now()) =>
                set((s) => ({
                    reminders: s.reminders.map((r) => {
                        if (r.id !== id) return r;
                        if (r.repeat === "none") return { ...r, done: true };
                        let at = r.at;
                        while (at <= now) at += STEP[r.repeat]; // el dock estuvo cerrado varios días: la próxima futura
                        return { ...r, at };
                    }),
                })),
        }),
        { name: "my-dock:reminders", storage: dockStorage }
    )
);
