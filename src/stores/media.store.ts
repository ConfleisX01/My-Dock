import { create } from "zustand";
import type { DockMediaState, MediaTimeline, MediaTrack, MediaVolume } from "@/types/media";

interface MediaState {
    track: MediaTrack | null;
    isPlaying: boolean;
    timeline: MediaTimeline | null;
    volume: MediaVolume | null; // volumen general de Windows; null hasta que se pide
    setMedia: (state: DockMediaState | null) => void;
    setTimeline: (timeline: MediaTimeline | null) => void;
    setVolume: (volume: MediaVolume | null) => void;
}

export const useMediaStore = create<MediaState>((set) => ({
    track: null,
    isPlaying: false,
    timeline: null,
    volume: null,

    setMedia: (state) =>
        set((s) => ({
            track: state
                ? {
                      title: state.title,
                      artist: state.artist,
                      coverUrl: state.thumbnail,
                      app: state.app,
                      canPrevious: state.canPrevious,
                      canNext: state.canNext,
                  }
                : null,
            isPlaying: state?.status === "playing",
            // La línea de tiempo llega aparte; sin pista no tiene sentido conservarla
            timeline: state ? s.timeline : null,
        })),
    setTimeline: (timeline) => set({ timeline }),
    setVolume: (volume) => set({ volume }),
}));

/** Posición actual (ms) extrapolada desde la última lectura de la línea de tiempo. */
export function currentPosition(timeline: MediaTimeline, isPlaying: boolean, now = Date.now()) {
    const elapsed = isPlaying ? Math.max(0, now - timeline.updatedAt) * timeline.rate : 0;
    return Math.min(timeline.positionMs + elapsed, timeline.durationMs);
}
