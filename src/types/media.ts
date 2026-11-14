/** Pista ya adaptada para la UI. */
export interface MediaTrack {
    title: string;
    artist: string;
    coverUrl?: string;
    app?: string;
    canPrevious?: boolean;
    canNext?: boolean;
}

export type MediaCommand = "toggle" | "next" | "previous";

/** Estado multimedia tal como lo envía el proceso principal (electron/windows-media.cjs). */
export interface DockMediaState {
    title: string;
    artist: string;
    album: string;
    app: string;
    status: "playing" | "paused" | "stopped";
    canPrevious: boolean;
    canNext: boolean;
    thumbnail?: string;
}
