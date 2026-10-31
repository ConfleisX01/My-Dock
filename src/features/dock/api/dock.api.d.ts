import type { DockNotification, DockMediaState } from "@/features/dock/types";

declare global {
    interface Window {
        dockApi?: {
            setIgnoreMouseEvents: (ignore: boolean) => void;
            onNotification: (callback: (notification: DockNotification) => void) => () => void;
            onMedia: (callback: (state: DockMediaState | null) => void) => () => void;
            mediaCommand: (command: "toggle" | "next" | "previous") => void;
            getMedia: () => Promise<DockMediaState | null>;
        };
    }
}

export {};