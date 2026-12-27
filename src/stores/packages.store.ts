import { create } from "zustand";
import { persist } from "zustand/middleware";
import { dockStorage } from "@/lib/storage";
import type { PackageEvent } from "@/lib/package-email";
import type { ChatEvent } from "@/lib/package-chat";
import { applyChatEvent, applyPackageEvent, stateKey, type PackageSettings, type TrackedPackage } from "@/lib/packages";

// Tus paquetes de Mercado Libre y Amazon (desde el correo: src/lib/package-email.ts, los WhatsApp de
// la tienda o la paquetería: src/lib/package-chat.ts, y los avisos de la app de Mercado Libre:
// src/lib/package-push.ts) y cómo avisar de ellos (src/lib/packages.ts).
// Solo en este equipo

export const DEFAULT_PACKAGE_SETTINGS: PackageSettings = {
    enabled: true,
    hour: 9,
    durationMs: 9000,
    summary: true,
    todayInDnd: true,
    onOrder: false,
    whatsapp: true,
    push: true,
};

interface PackagesState {
    packages: TrackedPackage[];
    settings: PackageSettings;
    /** Un correo: cambia su paquete o crea uno */
    apply: (event: PackageEvent) => void;
    /** Un WhatsApp o un aviso de la app: cambia su paquete, si se sabe cuál, o crea el de un envío nuevo de la tienda. El id del paquete, o null */
    applyChat: (event: ChatEvent) => string | null;
    /** Del planificador: los paquetes ya calculados */
    replace: (packages: TrackedPackage[]) => void;
    drop: (ids: string[]) => void;
    /** «Ya llegó»: se da por entregado (sin tarjeta) */
    markDelivered: (id: string) => void;
    remove: (id: string) => void;
    snooze: (id: string, until: number) => void;
    setSettings: (patch: Partial<PackageSettings>) => void;
}

export const usePackagesStore = create<PackagesState>()(
    persist(
        (set, get) => ({
            packages: [],
            settings: DEFAULT_PACKAGE_SETTINGS,
            apply: (event) => set((s) => ({ packages: applyPackageEvent(s.packages, event) })),
            applyChat: (event) => {
                const result = applyChatEvent(get().packages, event);
                if (!result) return null;
                set({ packages: result.list });
                return result.id;
            },
            replace: (packages) => {
                if (packages.length === 0) return;
                const byId = new Map(packages.map((p) => [p.id, p]));
                set((s) => ({ packages: s.packages.map((p) => byId.get(p.id) ?? p) }));
            },
            drop: (ids) => {
                if (ids.length === 0) return;
                set((s) => ({ packages: s.packages.filter((p) => !ids.includes(p.id)) }));
            },
            markDelivered: (id) =>
                set((s) => ({
                    packages: s.packages.map((p) => {
                        if (p.id !== id) return p;
                        const now = Date.now();
                        const next: TrackedPackage = { ...p, status: "delivered", problem: null, reason: null, stops: null, near: false, door: false, deliveryKey: null, deliveredAt: now, updatedAt: Math.max(p.updatedAt, now), snoozedUntil: null };
                        return { ...next, announced: stateKey(next) };
                    }),
                })),
            remove: (id) => set((s) => ({ packages: s.packages.filter((p) => p.id !== id) })),
            snooze: (id, until) => set((s) => ({ packages: s.packages.map((p) => (p.id === id ? { ...p, snoozedUntil: until } : p)) })),
            setSettings: (patch) => set((s) => ({ settings: { ...s.settings, ...patch } })),
        }),
        {
            name: "my-dock:packages",
            storage: dockStorage,
            version: 1,
            merge: (persisted, current) => {
                const p = (persisted ?? {}) as Partial<PackagesState>;
                return { ...current, ...p, settings: { ...DEFAULT_PACKAGE_SETTINGS, ...p.settings } };
            },
        },
    ),
);
