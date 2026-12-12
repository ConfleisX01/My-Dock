import { create } from "zustand";
import { persist } from "zustand/middleware";
import { dockStorage } from "@/lib/storage";

/** focus/shortBreak/longBreak: fases del pomodoro · custom: temporizador simple */
export type TimerPhase = "focus" | "shortBreak" | "longBreak" | "custom";
export type TimerStatus = "idle" | "running" | "paused";

/**
 * Estado del temporizador. Se guarda (sobrevive a reiniciar el dock): en marcha se guarda la hora
 * de fin, así que sigue contando aunque el dock esté cerrado. Las acciones están en lib/timer.ts.
 */
export interface TimerState {
    status: TimerStatus;
    phase: TimerPhase;
    pomodoro: boolean; // al terminar, pasa a la fase siguiente
    durationMs: number; // duración total de la fase actual (para el progreso)
    endsAt: number | null; // en marcha: cuándo termina
    remainingMs: number; // en pausa o parado: lo que queda
    completedFocus: number; // sesiones de concentración terminadas en este ciclo
    ownsDnd: boolean; // el No molestar activo lo puso el temporizador (y él lo quita)
}

export const IDLE_TIMER: TimerState = {
    status: "idle",
    phase: "custom",
    pomodoro: false,
    durationMs: 0,
    endsAt: null,
    remainingMs: 0,
    completedFocus: 0,
    ownsDnd: false,
};

export const useTimerStore = create<TimerState>()(
    persist((): TimerState => IDLE_TIMER, { name: "my-dock:timer", storage: dockStorage })
);

/** Lo que queda ahora (ms) */
export const timerRemaining = (s: TimerState, now = Date.now()) =>
    s.status === "running" && s.endsAt !== null ? Math.max(0, s.endsAt - now) : s.remainingMs;

export const PHASE_LABEL: Record<TimerPhase, string> = {
    focus: "Concentración",
    shortBreak: "Descanso",
    longBreak: "Descanso largo",
    custom: "Temporizador",
};

// Color de cada fase (anillo, isla): concentración cálida, descansos fríos
export const PHASE_COLOR: Record<TimerPhase, string> = {
    focus: "#f97316",
    shortBreak: "#22c55e",
    longBreak: "#38bdf8",
    custom: "#a78bfa",
};
