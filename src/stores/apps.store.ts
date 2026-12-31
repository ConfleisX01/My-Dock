import { create } from "zustand";
import { persist } from "zustand/middleware";
import { dockStorage } from "@/lib/storage";
import type { AppBarSettings, PinnedApp, RunningInfo } from "@/types/apps";

const MAX_PINNED = 24;

export const DEFAULT_APP_BAR: AppBarSettings = {
    visible: true,
    size: "md",
    autoHide: false,
    magnify: "soft",
    shape: "floating",
    search: true,
    tray: true,
    clock: true,
    battery: true,
    desktop: true,
    trash: true,
    startAt: "end",
};

interface AppsState {
    pinned: PinnedApp[];
    settings: AppBarSettings;
    pin: (item: Omit<PinnedApp, "id">) => string | null; // devuelve el id nuevo (null si ya estaba o no cabe)
    setIcon: (id: string, icon: string) => void;
    unpin: (id: string) => void;
    move: (id: string, dir: -1 | 1) => void;
    /** Nuevo orden (ids); las que no estén en la lista se quedan al final */
    reorder: (ids: string[]) => void;
    setSettings: (patch: Partial<AppBarSettings>) => void;
    // Apps fijadas abiertas, por target (no se guarda: lo informa el helper en vivo)
    running: Record<string, RunningInfo>;
    setRunning: (running: Record<string, RunningInfo>) => void;
}

export const useAppsStore = create<AppsState>()(
    persist(
        (set, get) => ({
            pinned: [],
            settings: DEFAULT_APP_BAR,
            running: {},
            setRunning: (running) => set({ running }),

            pin: (item) => {
                const { pinned } = get();
                if (pinned.length >= MAX_PINNED) return null;
                if (pinned.some((p) => p.kind === item.kind && p.target.toLowerCase() === item.target.toLowerCase())) return null;
                const id = crypto.randomUUID();
                set({ pinned: [...pinned, { ...item, id }] });
                return id;
            },

            setIcon: (id, icon) => set((s) => ({ pinned: s.pinned.map((p) => (p.id === id ? { ...p, icon } : p)) })),

            unpin: (id) => set((s) => ({ pinned: s.pinned.filter((p) => p.id !== id) })),

            move: (id, dir) =>
                set((s) => {
                    const i = s.pinned.findIndex((p) => p.id === id);
                    const j = i + dir;
                    if (i < 0 || j < 0 || j >= s.pinned.length) return s;
                    const pinned = [...s.pinned];
                    [pinned[i], pinned[j]] = [pinned[j], pinned[i]];
                    return { pinned };
                }),

            reorder: (ids) =>
                set((s) => {
                    const rank = new Map(ids.map((id, i) => [id, i]));
                    const pinned = [...s.pinned].sort((a, b) => (rank.get(a.id) ?? Infinity) - (rank.get(b.id) ?? Infinity));
                    return pinned.every((p, i) => p === s.pinned[i]) ? s : { pinned };
                }),

            setSettings: (patch) => set((s) => ({ settings: { ...s.settings, ...patch } })),
        }),
        {
            name: "my-dock:apps",
            storage: dockStorage,
            partialize: (s) => ({ pinned: s.pinned, settings: s.settings }),
            merge: (persisted, current) => {
                const p = (persisted ?? {}) as Partial<AppsState>;
                const pinned = (Array.isArray(p.pinned) ? p.pinned : []).filter(
                    (a) => a && typeof a.id === "string" && typeof a.target === "string" && (a.kind === "app" || a.kind === "file")
                );
                return { ...current, pinned, settings: { ...current.settings, ...p.settings } };
            },
        }
    )
);

/** Saber si un objetivo ya está fijado (para marcarlo en la lista de instaladas) */
export const isPinned = (pinned: PinnedApp[], kind: PinnedApp["kind"], target: string) =>
    pinned.some((p) => p.kind === kind && p.target.toLowerCase() === target.toLowerCase());
