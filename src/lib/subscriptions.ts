import { mixHex } from "@/lib/color";

// Las suscripciones: tipos, fechas y qué tarjeta toca mostrar (sin React ni stores, para poder
// probarlo a mano). El estado vive en src/stores/subscriptions.store.ts, el planificador en
// src/hooks/useSubscriptionReminders.ts y las tarjetas en src/alert/SubscriptionCard.tsx

export type Currency = "MXN" | "USD";
export type Cycle = "weekly" | "monthly" | "yearly";

export interface Subscription {
    id: string;
    name: string;
    amount: number;
    currency: Currency;
    cycle: Cycle;
    /** El próximo cobro, en la fecha local ("2026-12-23") */
    nextCharge: string;
    /** A qué hora suele cobrarse ("18:00"); sin ella, la tarjeta del día no lleva cuenta atrás */
    chargeTime?: string;
    plan?: string;
    /** Con qué se paga («Tarjeta de crédito Nu •4821») */
    card?: string;
    color: string;
    icon: SubscriptionIcon;
    /** Lo que costaba antes de la última subida (para avisar del cambio en el próximo cobro) */
    previousAmount?: number;
    /** Si es una prueba gratis: cuántos días dura (termina el día de nextCharge, el primer cobro) */
    trialDays?: number;
    /** Cuántos días antes avisar */
    remindDays: number;
    paused?: boolean;
    /** «Recordar mañana»: no vuelve a avisar antes de esta hora (ms) */
    snoozedUntil?: number;
    /** Avisos ya mostrados: `${nextCharge}:early` / `${nextCharge}:today` */
    notified: string[];
}

export const ICONS = ["tv", "music", "cloud", "gamepad", "sparkles", "dumbbell", "news", "wifi", "phone", "bot", "package", "card"] as const;
export type SubscriptionIcon = (typeof ICONS)[number];

export const COLORS = ["#d6234f", "#e0581a", "#d99a0b", "#14813f", "#0e8a8a", "#2563eb", "#7c3aed", "#c026d3", "#3f3f46"] as const;

export const CYCLE_LABEL: Record<Cycle, string> = { weekly: "Semanal", monthly: "Mensual", yearly: "Anual" };
export const CYCLE_PER: Record<Cycle, string> = { weekly: "a la semana", monthly: "al mes", yearly: "al año" };

/** Los tres tonos de la tarjeta (como los del banco): claro arriba, el color, oscuro abajo */
export function palette(color: string) {
    return { light: mixHex(color, "#ffffff", 0.72), color, dark: mixHex(color, "#000000", 0.55) };
}

// --- Fechas (siempre locales: "2026-12-23" es ese día aquí, no en UTC) ---------------------

export const isoDate = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

export function parseDate(iso: string): Date {
    const [y, m, d] = iso.split("-").map(Number);
    return new Date(y, (m || 1) - 1, d || 1);
}

export const isValidDate = (iso: string) => /^\d{4}-\d{2}-\d{2}$/.test(iso) && isoDate(parseDate(iso)) === iso;
export const isValidTime = (time: string) => /^([01]\d|2[0-3]):[0-5]\d$/.test(time);

/** Días de `from` a `to` (fechas locales; negativo si `to` ya pasó) */
export function daysBetween(from: string, to: string) {
    return Math.round((parseDate(to).getTime() - parseDate(from).getTime()) / 86_400_000);
}

export function addDays(iso: string, days: number) {
    const d = parseDate(iso);
    d.setDate(d.getDate() + days);
    return isoDate(d);
}

/** El siguiente cobro tras `iso`. Un 31 en un mes de 30 cae el último día (y vuelve al 31 si lo hay: se cuenta desde `anchor`) */
export function addCycle(iso: string, cycle: Cycle, anchor = parseDate(iso).getDate()) {
    if (cycle === "weekly") return addDays(iso, 7);
    const d = parseDate(iso);
    const months = cycle === "monthly" ? 1 : 12;
    const target = new Date(d.getFullYear(), d.getMonth() + months, 1);
    const last = new Date(target.getFullYear(), target.getMonth() + 1, 0).getDate();
    target.setDate(Math.min(anchor, last));
    return isoDate(target);
}

/** Pasa las fechas que ya quedaron atrás (el dock estuvo cerrado): el próximo cobro de verdad */
export function advancePast(sub: Subscription, today: string): Subscription {
    if (daysBetween(today, sub.nextCharge) >= 0) return sub;
    const anchor = parseDate(sub.nextCharge).getDate();
    let next = sub.nextCharge;
    for (let i = 0; i < 1000 && daysBetween(today, next) < 0; i++) next = addCycle(next, sub.cycle, anchor);
    // El cobro con el precio nuevo ya pasó y la prueba terminó
    return { ...sub, nextCharge: next, previousAmount: undefined, trialDays: undefined, snoozedUntil: undefined, notified: [] };
}

// --- Textos -------------------------------------------------------------------------------------

export function formatMoney(amount: number, currency: Currency = "MXN") {
    return `$${amount.toLocaleString("es-MX", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}${currency === "USD" ? " USD" : ""}`;
}

/** «Martes 23 de diciembre» */
export function longDate(iso: string) {
    const text = parseDate(iso).toLocaleDateString("es-MX", { weekday: "long", day: "numeric", month: "long" });
    return text.charAt(0).toUpperCase() + text.slice(1).replace(",", "");
}

/** «Martes 23» */
export function shortDate(iso: string) {
    const d = parseDate(iso);
    const weekday = d.toLocaleDateString("es-MX", { weekday: "long" });
    return `${weekday.charAt(0).toUpperCase()}${weekday.slice(1)} ${d.getDate()}`;
}

/** «Hoy», «Mañana», «En 3 días» */
export function relativeDay(days: number) {
    return days <= 0 ? "Hoy" : days === 1 ? "Mañana" : `En ${days} días`;
}

/** «6:00 p. m.» */
export function formatTime(time: string) {
    const [h, m] = time.split(":").map(Number);
    return new Date(2000, 0, 1, h, m).toLocaleTimeString("es-MX", { hour: "numeric", minute: "2-digit" });
}

/** «3 h 20 min» */
export function formatLeft(minutes: number) {
    const m = Math.max(0, Math.round(minutes));
    if (m < 60) return `${m} min`;
    return m % 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m / 60} h`;
}

/** Lo que cuesta al mes (para el total de Configuración) */
export function monthlyCost(sub: Subscription) {
    return sub.cycle === "weekly" ? (sub.amount * 52) / 12 : sub.cycle === "yearly" ? sub.amount / 12 : sub.amount;
}

/** Para comparar nombres: «Spotify Premium» y «SPOTIFY P» */
export const fold = (text: string) => text.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

// --- La tarjeta ---------------------------------------------------------------------------------

export type SubscriptionVariant = "renewal" | "price" | "today" | "trial" | "summary";

/** Lo que necesita la tarjeta de una suscripción (va por la ventana del centro, como la del banco) */
export interface SubscriptionCardData {
    id: string;
    name: string;
    amount: number;
    currency: Currency;
    cycle: Cycle;
    color: string;
    icon: SubscriptionIcon;
    nextCharge: string;
    chargeTime?: string;
    plan?: string;
    card?: string;
    previousAmount?: number;
    trialDays?: number;
}

export interface SubscriptionAlert {
    type: "subscription";
    variant: SubscriptionVariant;
    /** La suscripción (summary: la primera); en summary, todas las de la semana en `items` */
    sub: SubscriptionCardData;
    items?: SubscriptionCardData[];
    /** Cuándo se pidió (la tarjeta calcula «mañana», «faltan 3 h» respecto a esto) */
    at: number;
    durationMs: number;
    /** Con botones «Recordar mañana» / «Está bien» (la ventana deja pasar el ratón salvo en ellos) */
    interactive: boolean;
    /** Cuándo vuelve si se pulsa «Recordar mañana» («Mañana, 9:00 a. m.») */
    snoozeLabel?: string;
    test?: boolean;
}

/** Lo que responde la tarjeta al pulsar un botón */
export interface SubscriptionAction {
    type: "subscription";
    action: "snooze" | "dismiss";
    id: string;
}

export function cardData(sub: Subscription): SubscriptionCardData {
    const { id, name, amount, currency, cycle, color, icon, nextCharge, chargeTime, plan, card, previousAmount, trialDays } = sub;
    return { id, name, amount, currency, cycle, color, icon, nextCharge, chargeTime, plan, card, previousAmount, trialDays };
}

const priceChanged = (sub: Pick<Subscription, "amount" | "previousAmount">) =>
    sub.previousAmount !== undefined && Math.abs(sub.previousAmount - sub.amount) >= 0.005;

/** La variante del aviso de antes del cobro */
export function earlyVariant(sub: Pick<Subscription, "amount" | "previousAmount" | "trialDays">): SubscriptionVariant {
    if (sub.trialDays) return "trial";
    return priceChanged(sub) ? "price" : "renewal";
}

// --- El planificador ------------------------------------------------------------------------------

export interface ReminderSettings {
    enabled: boolean;
    /** A qué hora avisar (0-23) */
    hour: number;
    /** El lunes, un resumen si hay dos o más cobros en la semana */
    weeklySummary: boolean;
    durationMs: number;
    /** Con No molestar (el modo juego lo activa): la del día de cobro sale igual */
    todayInDnd: boolean;
}

export interface Plan {
    /** Las tarjetas a mostrar, en orden */
    show: Omit<SubscriptionAlert, "at" | "durationMs">[];
    /** Las suscripciones cambiadas (fechas pasadas, avisos marcados) */
    updates: Subscription[];
    /** El día del resumen, si se mostró ahora */
    summaryShown?: string;
}

const minutesOf = (time: string) => {
    const [h, m] = time.split(":").map(Number);
    return h * 60 + m;
};

/**
 * Qué toca avisar ahora. Un aviso se marca en `notified` al mostrarse y no se repite; con No
 * molestar se deja para después (salvo el del día del cobro, si así se eligió).
 */
export function plan(subs: Subscription[], settings: ReminderSettings, now: Date, opts: { dnd: boolean; summaryShown?: string }): Plan {
    const today = isoDate(now);
    const minute = now.getHours() * 60 + now.getMinutes();
    const result: Plan = { show: [], updates: [] };
    const changed = new Map<string, Subscription>();
    const update = (sub: Subscription) => changed.set(sub.id, sub);

    const current = subs.map((s) => {
        const advanced = advancePast(s, today);
        if (advanced !== s) update(advanced);
        return advanced;
    });

    if (settings.enabled) {
        const active = current.filter((s) => !s.paused);
        const afterHour = minute >= settings.hour * 60;

        // El resumen del lunes: los cobros de los próximos 7 días
        let covered = new Set<string>();
        if (settings.weeklySummary && afterHour && !opts.dnd && now.getDay() === 1 && opts.summaryShown !== today) {
            const week = active.filter((s) => daysBetween(today, s.nextCharge) <= 6).sort((a, b) => a.nextCharge.localeCompare(b.nextCharge));
            if (week.length >= 2) {
                result.show.push({ type: "subscription", variant: "summary", sub: cardData(week[0]), items: week.map(cardData), interactive: false });
                result.summaryShown = today;
                // Las normales que ya van en el resumen no se repiten hoy (las de precio y prueba, sí)
                covered = new Set(week.filter((s) => earlyVariant(s) === "renewal").map((s) => s.id));
            }
        }

        for (const sub of active) {
            const days = daysBetween(today, sub.nextCharge);
            const notified = new Set(sub.notified);
            const mark = (key: string) => update({ ...(changed.get(sub.id) ?? sub), notified: [...notified, key].slice(-8) });

            if (days === 0) {
                const key = `${sub.nextCharge}:today`;
                if (notified.has(key)) continue;
                const charge = sub.chargeTime && isValidTime(sub.chargeTime) ? minutesOf(sub.chargeTime) : null;
                // A la hora de avisar o 3 h antes del cobro (lo que llegue antes); si ya se cobró, nada
                const from = charge === null ? settings.hour * 60 : Math.min(settings.hour * 60, charge - 180);
                if (charge !== null && minute >= charge) {
                    mark(key);
                    continue;
                }
                if (minute < from || (opts.dnd && !settings.todayInDnd)) continue;
                result.show.push({ type: "subscription", variant: "today", sub: cardData(sub), interactive: false });
                mark(key);
            } else if (days >= 1 && days <= Math.max(sub.remindDays, sub.trialDays ? 2 : 0)) {
                const key = `${sub.nextCharge}:early`;
                if (notified.has(key) || !afterHour || opts.dnd) continue;
                if (sub.snoozedUntil && now.getTime() < sub.snoozedUntil) continue;
                if (!covered.has(sub.id)) result.show.push({ type: "subscription", variant: earlyVariant(sub), sub: cardData(sub), interactive: true });
                mark(key);
            }
        }
    }

    result.updates = [...changed.values()];
    return result;
}

/** «Recordar mañana»: el aviso de antes del cobro vuelve mañana a la hora de avisar */
export function snoozed(sub: Subscription, hour: number, now = new Date()): Subscription {
    const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, hour);
    return { ...sub, snoozedUntil: tomorrow.getTime(), notified: sub.notified.filter((k) => k !== `${sub.nextCharge}:early`) };
}

// --- Los cobros del banco -------------------------------------------------------------------------

/**
 * Un cobro del banco que corresponde a una suscripción (por el nombre del comercio, cerca de su
 * fecha): la fecha pasa al siguiente ciclo y, si cambió el precio, se apunta para avisar.
 * null si no es de ninguna.
 */
export function matchCharge(subs: Subscription[], counterpart: string, amount: number, currency: Currency, when: Date): Subscription | null {
    const merchant = fold(counterpart);
    if (!merchant) return null;
    const day = isoDate(when);
    const candidates = subs.filter((s) => {
        const name = fold(s.name);
        if (name.length < 3 || s.currency !== currency) return false;
        // «NETFLIX.COM» ↔ «Netflix», «Spotify P» ↔ «Spotify Premium»: la primera palabra basta si es larga
        const first = name.split(" ")[0];
        const hit = merchant.includes(name) || name.includes(merchant) || (first.length >= 4 && merchant.split(" ").includes(first));
        return hit && Math.abs(daysBetween(day, s.nextCharge)) <= 5;
    });
    const sub = candidates.sort((a, b) => Math.abs(daysBetween(day, a.nextCharge)) - Math.abs(daysBetween(day, b.nextCharge)))[0];
    if (!sub) return null;

    const anchor = parseDate(sub.nextCharge).getDate();
    const raised = Math.abs(sub.amount - amount) >= 0.005;
    return {
        ...sub,
        nextCharge: addCycle(sub.nextCharge, sub.cycle, anchor),
        amount,
        // El precio nuevo se avisa en el próximo cobro («Antes pagabas…»)
        previousAmount: raised ? sub.amount : undefined,
        trialDays: undefined,
        snoozedUntil: undefined,
        notified: [],
    };
}
