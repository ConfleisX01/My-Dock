import { create } from "zustand";
import { persist } from "zustand/middleware";
import { dockStorage } from "@/lib/storage";
import { fold, type ReminderSettings, type Subscription } from "@/lib/subscriptions";
import { sameService, type EmailSuggestion } from "@/lib/subscription-email";

// Tus suscripciones y cómo avisar de sus cobros (src/lib/subscriptions.ts). Solo en este equipo

export type SubscriptionDraft = Omit<Subscription, "id" | "notified" | "snoozedUntil">;

export const DEFAULT_REMINDERS: ReminderSettings = {
    enabled: true,
    hour: 9,
    weeklySummary: true,
    durationMs: 9000,
    todayInDnd: true,
};

interface SubscriptionsState {
    subscriptions: Subscription[];
    settings: ReminderSettings;
    /** El último lunes en que salió el resumen ("2026-12-21") */
    summaryShown?: string;
    /** Suscripciones que salieron en tu correo y no tienes apuntadas (scripts/apps-script/) */
    suggestions: EmailSuggestion[];
    /** Las que dijiste que no (nombre sin acentos ni mayúsculas) */
    ignored: string[];
    add: (draft: SubscriptionDraft) => void;
    /** Al editar la fecha o el precio, los avisos vuelven a empezar */
    edit: (id: string, draft: SubscriptionDraft) => void;
    remove: (id: string) => void;
    setPaused: (id: string, paused: boolean) => void;
    /** Del planificador y de los cobros del banco: la suscripción ya calculada */
    replace: (subs: Subscription[]) => void;
    setSettings: (patch: Partial<ReminderSettings>) => void;
    setSummaryShown: (day: string) => void;
    /** Una del correo: sustituye a la anterior del mismo servicio; nada si la ignoraste o ya la tienes */
    suggest: (suggestion: Omit<EmailSuggestion, "id" | "seenAt">) => void;
    /** Quita la sugerencia (al añadirla o al decir que no); `ignore`: que no vuelva a salir */
    dropSuggestion: (id: string, ignore?: boolean) => void;
}

const MAX_SUGGESTIONS = 12;

export const useSubscriptionsStore = create<SubscriptionsState>()(
    persist(
        (set) => ({
            subscriptions: [],
            settings: DEFAULT_REMINDERS,
            add: (draft) =>
                set((s) => ({
                    subscriptions: [...s.subscriptions, { ...draft, id: crypto.randomUUID(), notified: [] }],
                    // Ya no hace falta proponerla
                    suggestions: s.suggestions.filter((x) => !sameService(x.name, draft.name)),
                })),
            edit: (id, draft) =>
                set((s) => ({
                    subscriptions: s.subscriptions.map((sub) => {
                        if (sub.id !== id) return sub;
                        const rescheduled = sub.nextCharge !== draft.nextCharge || sub.amount !== draft.amount;
                        return rescheduled ? { ...draft, id, notified: [] } : { ...sub, ...draft };
                    }),
                })),
            remove: (id) => set((s) => ({ subscriptions: s.subscriptions.filter((sub) => sub.id !== id) })),
            setPaused: (id, paused) => set((s) => ({ subscriptions: s.subscriptions.map((sub) => (sub.id === id ? { ...sub, paused } : sub)) })),
            replace: (subs) => {
                if (subs.length === 0) return;
                const byId = new Map(subs.map((sub) => [sub.id, sub]));
                set((s) => ({ subscriptions: s.subscriptions.map((sub) => byId.get(sub.id) ?? sub) }));
            },
            setSettings: (patch) => set((s) => ({ settings: { ...s.settings, ...patch } })),
            setSummaryShown: (day) => set({ summaryShown: day }),
            suggestions: [],
            ignored: [],
            suggest: (suggestion) =>
                set((s) => {
                    if (s.ignored.includes(fold(suggestion.name)) || s.subscriptions.some((sub) => sameService(sub.name, suggestion.name))) return s;
                    const others = s.suggestions.filter((x) => !sameService(x.name, suggestion.name));
                    return { suggestions: [{ ...suggestion, id: crypto.randomUUID(), seenAt: Date.now() }, ...others].slice(0, MAX_SUGGESTIONS) };
                }),
            dropSuggestion: (id, ignore = false) =>
                set((s) => {
                    const dropped = s.suggestions.find((x) => x.id === id);
                    return {
                        suggestions: s.suggestions.filter((x) => x.id !== id),
                        ignored: ignore && dropped ? [...new Set([...s.ignored, fold(dropped.name)])].slice(-100) : s.ignored,
                    };
                }),
        }),
        {
            name: "my-dock:subscriptions",
            storage: dockStorage,
            version: 1,
            merge: (persisted, current) => {
                const p = (persisted ?? {}) as Partial<SubscriptionsState>;
                return { ...current, ...p, settings: { ...DEFAULT_REMINDERS, ...p.settings } };
            },
        },
    ),
);
