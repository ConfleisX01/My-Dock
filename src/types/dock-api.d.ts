import type { DockDisplaySettings, DockDisplayState, DockLoginItem } from "@/types/display";
import type { DockMediaState, MediaCommand } from "@/types/media";
import type { DockNotification, NotificationsInfo, NotificationsStatus } from "@/types/notification";
import type { SteamGame } from "@/types/steam";

/** API expuesta por electron/preload.cjs. */
declare global {
    interface Window {
        dockApi?: {
            storage: {
                getItem: (key: string) => string | null;
                setItem: (key: string, value: string) => void;
                removeItem: (key: string) => void;
            };
            setIgnoreMouseEvents: (ignore: boolean) => void;
            requestFocus: (focus: boolean) => void;
            setIslands: (rects: { x: number; y: number; width: number; height: number }[]) => void;
            onNotification: (callback: (notification: DockNotification) => void) => () => void;
            onMedia: (callback: (state: DockMediaState | null) => void) => () => void;
            mediaCommand: (command: MediaCommand) => void;
            getMedia: () => Promise<DockMediaState | null>;
            getNotificationsInfo: () => Promise<NotificationsInfo>;
            removeWindowsNotifications: (ids: string[]) => void;
            onNotificationRemoved: (callback: (windowsId: string) => void) => () => void;
            onNotificationIds: (callback: (ids: string[]) => void) => () => void;
            onAppIcon: (callback: (payload: { appId: string; icon: string }) => void) => () => void;
            onNotificationsStatus: (callback: (status: NotificationsStatus) => void) => () => void;
            openApp: (appId: string) => void;
            openSettings: (page: "notifications" | "privacy" | "focus") => void;
            getDisplay: () => Promise<DockDisplayState | null>;
            setDisplay: (patch: Partial<DockDisplaySettings>) => Promise<DockDisplayState | null>;
            onDisplay: (callback: (state: DockDisplayState) => void) => () => void;
            getLoginItem: () => Promise<DockLoginItem>;
            setLoginItem: (openAtLogin: boolean) => Promise<DockLoginItem>;
            getGames: () => Promise<SteamGame[]>;
            launchGame: (appid: string) => Promise<void>;
        };
    }
}

export {};
