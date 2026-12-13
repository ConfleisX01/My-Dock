import { create } from "zustand";

/** Aviso breve del sistema en la isla central (las notificaciones tienen prioridad sobre ellos). */
export type Activity =
    | { kind: "song"; title: string; artist: string; cover?: string }
    | { kind: "volume"; level: number; muted: boolean }
    | { kind: "audio-device"; name: string }
    | { kind: "power"; charging: boolean; level: number | null; low: boolean }
    | { kind: "privacy"; device: "microphone" | "camera"; app: string }
    // Modo juego: al empezar y, al terminar, el resumen (ver lib/game-mode.ts)
    | { kind: "game"; phase: "start"; name: string; image: string | null; dnd: boolean }
    | { kind: "game"; phase: "end"; name: string; image: string | null; playedMs: number; missed: number }
    // Versión nueva descargada: al pulsarla se instala (ver hooks/useUpdater.ts)
    | { kind: "update"; version: string };

export type ActivityKind = Activity["kind"];

// Uno más importante no se tapa con uno menor (subir el volumen no oculta "auriculares conectados")
const PRIORITY: Record<ActivityKind, number> = { song: 1, volume: 2, "audio-device": 3, power: 3, update: 3, privacy: 4, game: 4 };

export const ACTIVITY_MS: Record<ActivityKind, number> = {
    song: 3500,
    volume: 1600,
    "audio-device": 3000,
    power: 3500,
    privacy: 3500,
    game: 7000,
    update: 10000,
};

interface ActivityState {
    current: (Activity & { seq: number }) | null;
    seq: number;
    /** Muestra una actividad. La del mismo tipo se actualiza en su sitio (p. ej. el volumen al subir). */
    show: (activity: Activity) => void;
    /** Oculta la actual; con `seq`, solo si sigue siendo esa (un temporizador viejo no oculta una nueva). */
    hide: (seq?: number) => void;
}

export const useActivityStore = create<ActivityState>((set) => ({
    current: null,
    seq: 0,
    show: (activity) =>
        set((s) => {
            const current = s.current;
            if (current && current.kind !== activity.kind && PRIORITY[current.kind] > PRIORITY[activity.kind]) return s;
            return { current: { ...activity, seq: s.seq + 1 }, seq: s.seq + 1 };
        }),
    hide: (seq) => set((s) => (seq === undefined || s.current?.seq === seq ? { current: null } : s)),
}));
