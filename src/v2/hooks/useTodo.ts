import { useMemo } from "react";
import { useTodoStore, type Task } from "../store/todo.store";

export type { Task };

export function useTodo() {
    const tasks = useTodoStore((s) => s.tasks);
    const add = useTodoStore((s) => s.addTask);
    const toggleTask = useTodoStore((s) => s.toggleTask);
    const removeTask = useTodoStore((s) => s.removeTask);
    const clearCompleted = useTodoStore((s) => s.clearCompleted);

    const sorted = useMemo(
        () => [...tasks].sort((a, b) => Number(a.done) - Number(b.done)),
        [tasks]
    );
    const pendingCount = useMemo(() => tasks.filter((t) => !t.done).length, [tasks]);

    const addTask = (title: string, dueDate?: string) => {
        const clean = title.trim();
        if (!clean) return false;
        add(clean, dueDate || undefined);
        return true;
    };

    return {
        tasks: sorted,
        pendingCount,
        completedCount: tasks.length - pendingCount,
        addTask,
        toggleTask,
        removeTask,
        clearCompleted,
    };
}
