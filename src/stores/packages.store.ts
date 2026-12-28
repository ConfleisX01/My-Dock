import { create } from "zustand";
import { persist } from "zustand/middleware";
import { dockStorage } from "@/lib/storage";
import type { PackageEvent } from "@/lib/package-email";
import type { ChatEvent } from "@/lib/package-chat";
import { applyChatEvent, applyListedPurchase, applyPackageEvent, stateKey, type ListedChange, type ListedPurchase, type PackageSettings, type TrackedPackage } from "@/lib/packages";

// Tus paquetes de Mercado Libre y Amazon (desde el correo: src/lib/package-email.ts, los WhatsApp de
// la tienda o la paquetería: src/lib/package-chat.ts, y los avisos de la app de Mercado Libre:
// src/lib/package-push.ts, y tu lista de compras de Mercado Libre: src/lib/ml-purchases.ts) y cómo
// avisar de ellos (src/lib/packages.ts). Solo en este equipo

export const DEFAULT_PACKAGE_SETTINGS: PackageSettings = {
    enabled: true,
    hour: 9,
    durationMs: 9000,
    summary: true,
    todayInDnd: true,
    onOrder: false,
    whatsapp: true,
    push: true,
    camera: true,
    map: true,
    link: true,
};

interface PackagesState {
    packages: TrackedPackage[];
    settings: PackageSettings;
    /** Un correo: cambia su paquete o crea uno */
    apply: (event: PackageEvent) => void;
    /** Un WhatsApp o un aviso de la app: cambia su paquete, si se sabe cuál, o crea el de un envío nuevo de la tienda. El id del paquete, o null */
    applyChat: (event: ChatEvent) => string | null;
    /** Las compras de tu lista de Mercado Libre: cada paquete toma la suya; con `sync`, también su estado, y se crean las que van en camino. Cuántos de cada cosa */
    applyPurchases: (purchases: ListedPurchase[], at: number, sync: boolean) => Record<ListedChange, number>;
    /** La página de la compra de un paquete (la encontró el mapa), si todavía no la tiene */
    link: (id: string, url: string) => void;
    /** Ya se buscó su compra en tu lista (no se vuelve a buscar en un rato) */
    markLinkTried: (ids: string[], at: number) => void;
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
            applyPurchases: (purchases, at, sync) => {
                const counts: Record<ListedChange, number> = { linked: 0, updated: 0, created: 0 };
                let list = get().packages;
                for (const purchase of purchases) {
                    const result = applyListedPurchase(list, purchase, at, sync);
                    list = result.list;
                    if (result.change) counts[result.change] += 1;
                }
                if (list !== get().packages) set({ packages: list });
                return counts;
            },
            link: (id, url) => set((s) => ({ packages: s.packages.map((p) => (p.id === id && p.store === "mercadolibre" && !p.url ? { ...p, url } : p)) })),
            markLinkTried: (ids, at) => {
                if (ids.length === 0) return;
                set((s) => ({ packages: s.packages.map((p) => (ids.includes(p.id) ? { ...p, linkTriedAt: at } : p)) }));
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
