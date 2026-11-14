import type { DockMediaState, MediaCommand } from "@/types/media";
import type { DockNotification } from "@/types/notification";
import type { SteamGame } from "@/types/steam";

/** API expuesta por electron/preload.cjs. */
declare global {
    interface Window {
        dockApi?: {
            setIgnoreMouseEvents: (ignore: boolean) => void;
            requestFocus: (focus: boolean) => void;
            setIslands: (rects: { x: number; y: number; width: number; height: number }[]) => void;
            onNotification: (callback: (notification: DockNotification) => void) => () => void;
            onMedia: (callback: (state: DockMediaState | null) => void) => () => void;
            mediaCommand: (command: MediaCommand) => void;
            getMedia: () => Promise<DockMediaState | null>;
            getGames: () => Promise<SteamGame[]>;
            launchGame: (appid: string) => Promise<void>;
        };
    }
}

export {};
