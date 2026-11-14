import { create } from "zustand";
import type { DockMediaState, MediaTrack } from "@/types/media";

interface MediaState {
    track: MediaTrack | null;
    isPlaying: boolean;
    setMedia: (state: DockMediaState | null) => void;
}

export const useMediaStore = create<MediaState>((set) => ({
    track: null,
    isPlaying: false,

    setMedia: (state) =>
        set({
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
        }),
}));
