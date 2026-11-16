import { create } from "zustand";
import { persist } from "zustand/middleware";
import { dockStorage } from "@/lib/storage";

export interface Task {
    id: string;
    title: string;
    done: boolean;
    createdAt: number;
    dueDate?: string;
}

interface TodoState {
    tasks: Task[];
    addTask: (title: string, dueDate?: string) => void;
    toggleTask: (id: string) => void;
    removeTask: (id: string) => void;
    clearCompleted: () => void;
}

export const useTodoStore = create<TodoState>()(
    persist(
        (set) => ({
            tasks: [],
            addTask: (title, dueDate) =>
                set((s) => ({
                    tasks: [
                        { id: crypto.randomUUID(), title, done: false, createdAt: Date.now(), dueDate },
                        ...s.tasks,
                    ],
                })),
            toggleTask: (id) =>
                set((s) => ({ tasks: s.tasks.map((t) => (t.id === id ? { ...t, done: !t.done } : t)) })),
            removeTask: (id) => set((s) => ({ tasks: s.tasks.filter((t) => t.id !== id) })),
            clearCompleted: () => set((s) => ({ tasks: s.tasks.filter((t) => !t.done) })),
        }),
        { name: "my-dock:todo", storage: dockStorage }
    )
);
