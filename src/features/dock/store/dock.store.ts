import { create } from "zustand";
import type { DockMediaState, DockNotification, MediaTrack } from "../types";

const MAX_NOTIFICATIONS = 50;

const sameContent = (a: DockNotification, b: DockNotification) =>
    a.source === b.source && a.title === b.title && a.message === b.message;

interface DockState {
    // Dock Comportamiento
    expanded: boolean;
    panelOpen: boolean;
    hovering: boolean;

    // Dock Comportamiento Metodos
    expand: () => void;
    collapse: () => void;
    togglePanel: () => void;
    openPanel: () => void;
    setHovering: (value: boolean) => void;

    // Dock Notificaciones
    notifications: DockNotification[];
    addNotification: (notification: DockNotification) => void;
    dismissNotification: (id: string) => void;
    clearNotifications: () => void;

    // Dock Multimedia
    track: MediaTrack | null;
    isPlaying: boolean;
    peeking: boolean;
    setPeeking: (value: boolean) => void;
    setMedia: (state: DockMediaState | null) => void;
}

export const useDockStore = create<DockState>((set) => ({
    expanded: false,
    panelOpen: false,
    hovering: false,
    notifications: [],
    track: null,
    isPlaying: false,
    peeking: false,

    expand: () => set({ expanded: true }),
    collapse: () => set({ expanded: false, panelOpen: false }),
    togglePanel: () => set((s) => ({ panelOpen: !s.panelOpen })),
    openPanel: () => set({ expanded: true, panelOpen: true }),
    setHovering: (hovering) => set({ hovering }),
    setPeeking: (peeking) => set({ peeking }),

    addNotification: (notification) =>
        set((s) => {
            const existing = s.notifications.find((n) => sameContent(n, notification));

            if (existing) {
                const merged: DockNotification = { ...existing, count: (existing.count ?? 1) + 1 };
                return {
                    notifications: [merged, ...s.notifications.filter((n) => n.id !== existing.id)],
                };
            }

            return {
                notifications: [{ ...notification, count: 1 }, ...s.notifications].slice(0, MAX_NOTIFICATIONS),
            };
        }),

    dismissNotification: (id) =>
        set((s) => {
            const notifications = s.notifications.filter((n) => n.id !== id);
            return { notifications, panelOpen: notifications.length > 0 && s.panelOpen };
        }),

    clearNotifications: () => set({ notifications: [], panelOpen: false }),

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