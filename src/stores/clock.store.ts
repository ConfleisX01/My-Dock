import { create } from "zustand";
import { persist } from "zustand/middleware";
import { dockStorage } from "@/lib/storage";

export type ClockTab = "world" | "stopwatch" | "alarm";

/** Reloj: ciudades del mundo elegidas y pestaña visible (se guardan) */
interface ClockState {
    zones: string[]; // ids IANA
    tab: ClockTab;
    addZone: (zone: string) => void;
    removeZone: (zone: string) => void;
    setTab: (tab: ClockTab) => void;
}

export const useClockStore = create<ClockState>()(
    persist(
        (set) => ({
            zones: [],
            tab: "world",
            addZone: (zone) => set((s) => (s.zones.includes(zone) ? s : { zones: [...s.zones, zone].slice(0, 8) })),
            removeZone: (zone) => set((s) => ({ zones: s.zones.filter((z) => z !== zone) })),
            setTab: (tab) => set({ tab }),
        }),
        { name: "my-dock:clock", storage: dockStorage }
    )
);

/**
 * Cronómetro (en memoria: sigue contando con la píldora cerrada, no entre reinicios).
 * En marcha se guarda cuándo empezó; el tiempo se calcula al mostrarlo.
 */
interface StopwatchState {
    startedAt: number | null; // en marcha desde (performance.now)
    accumulated: number; // ms de los tramos anteriores (antes de la última pausa)
    laps: number[]; // tiempo total en cada vuelta
    start: () => void;
    pause: () => void;
    reset: () => void;
    lap: () => void;
}

export const stopwatchElapsed = (s: Pick<StopwatchState, "startedAt" | "accumulated">, now = performance.now()) =>
    s.accumulated + (s.startedAt !== null ? now - s.startedAt : 0);

export const useStopwatchStore = create<StopwatchState>((set, get) => ({
    startedAt: null,
    accumulated: 0,
    laps: [],
    start: () => set((s) => (s.startedAt !== null ? s : { startedAt: performance.now() })),
    pause: () => set((s) => (s.startedAt === null ? s : { startedAt: null, accumulated: stopwatchElapsed(s) })),
    reset: () => set({ startedAt: null, accumulated: 0, laps: [] }),
    lap: () => {
        if (get().startedAt === null) return;
        set((s) => ({ laps: [stopwatchElapsed(s), ...s.laps].slice(0, 99) }));
    },
}));
