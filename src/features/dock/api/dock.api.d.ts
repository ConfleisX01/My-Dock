import type { DockNotification, DockMediaState } from "@/features/dock/types";

declare global {
    interface Window {
        dockApi?: {
            setIgnoreMouseEvents: (ignore: boolean) => void;
            requestFocus: (focus: boolean) => void;
            setIslands: (rects: { x: number; y: number; width: number; height: number }[]) => void;
            onNotification: (callback: (notification: DockNotification) => void) => () => void;
            onMedia: (callback: (state: DockMediaState | null) => void) => () => void;
            mediaCommand: (command: "toggle" | "next" | "previous") => void;
            getMedia: () => Promise<DockMediaState | null>;
            getGames: () => Promise<SteamGame[]>;
            launchGame: (appid: string) => Promise<void>;
        };
    }
}

export {};