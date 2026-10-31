export type NotificationVariant =
    | "default"
    | "success"
    | "info"
    | "warning"
    | "danger";

export interface DockNotification {
    id: string;
    variant?: NotificationVariant;
    title: string;
    source?: string; // "Whatsapp"
    message: string;
    count?: number;
}

export interface MediaTrack {
    title: string;
    artist: string;
    coverUrl?: string;
    app?: string;
    canPrevious?: boolean;
    canNext?: boolean;
}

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