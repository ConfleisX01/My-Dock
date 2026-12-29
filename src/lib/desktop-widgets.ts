import { mixHex } from "@/lib/color";
import {
    ACCOUNTS, accountOf, budgetLevel, categoryOf, counts, dayAt, dayIndex, entryTitle, isCategory, money, moneyRound, periodName, periodOf, summarize,
    type AccountId, type BudgetLevel, type CategoryId, type Entry,
} from "@/lib/expenses";
import { ordersUrl, windowText } from "@/lib/package-email";
import { PACKAGE_TONES, dayChip, isActive, pillName, shortName, statusText, type TrackedPackage } from "@/lib/packages";
import { CYCLE_LABEL, advancePast, daysBetween, formatMoney, formatTime, isoDate, type Currency, type Subscription } from "@/lib/subscriptions";

// Los widgets del escritorio (src/desktop/): qué dicen los cuadros de paquetes y de finanzas y su
// detalle, a partir de lo que ya sabe el dock. Sin React ni stores, para poder probarlo a mano.
// El diseño es el del artefacto «Widget de paquetes del Dock» (estados, detalle y colores)

/** Los tonos de un cuadro: el degradado de su icono (claro, el color, oscuro) y el color suave del texto */
export interface Tone {
    light: string;
    color: string;
    dark: string;
    soft: string;
}

/** El de «varios paquetes» y «sin paquetes» */
export const GRAY: Tone = { light: "#4a4a58", color: "#3a3a46", dark: "#2a2a34", soft: "rgba(255,255,255,.72)" };

/** Finanzas: índigo en orden, ámbar al acercarte al presupuesto, rojo al pasarte */
export const FINANCE_TONES: Record<BudgetLevel, Tone & { bar: string }> = {
    ok: { light: "#6366f1", color: "#4f46e5", dark: "#312e81", soft: "#c7d2fe", bar: "#a5b4fc" },
    near: { light: "#f59e0b", color: "#b45309", dark: "#78350f", soft: "#fcd34d", bar: "#fcd34d" },
    over: { light: "#ef4444", color: "#dc2626", dark: "#7f1d1d", soft: "#fca5a5", bar: "#fca5a5" },
};

/** Una barra o un segmento apagado */
export const OFF = "rgba(255,255,255,.16)";

/** El degradado del icono de un cuadro */
export const toneGradient = (t: Tone) => `linear-gradient(150deg, ${t.light} 0%, ${t.color} 55%, ${t.dark} 100%)`;

/** El fondo del destacado de un detalle: el tono sobre el cristal */
export const toneWash = (t: Tone, from = 42, to = 30) =>
    `linear-gradient(160deg, color-mix(in srgb, ${t.light} ${from}%, transparent) 0%, color-mix(in srgb, ${t.dark} ${to}%, transparent) 100%)`;

/** El borde del destacado */
export const toneBorder = (t: Tone) => `color-mix(in srgb, ${t.soft} 28%, transparent)`;

export type TileIcon = "box" | "truck" | "clock" | "pin" | "house" | "bag" | "check" | "alert" | "back" | "layers" | "wallet";

/** El cuadro de 168 × 168: arriba el icono y la esquina, en medio lo grande, abajo una línea y la barra */
export interface Tile {
    big: string;
    /** En píxeles */
    bigSize: number;
    label: string;
    labelColor: string;
    product: string;
    corner: string;
    tone: Tone;
    icon: TileIcon;
    /** Una barra (0–100) o, sin ella, cuatro segmentos */
    bar: { pct: number; color: string } | null;
    segments: string[];
    /** Lo que lee un lector de pantalla */
    aria: string;
}

const DAY_MS = 86_400_000;
const MONTHS_SHORT = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];

const capitalize = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
/** «Lámpara» → «lámpara» para ir en medio de una frase (lo que ya lleva mayúsculas dentro, como «iPhone», se queda) */
const midSentence = (word: string) => (/^\p{Lu}[\p{Ll}\d]*$/u.test(word) ? word.charAt(0).toLowerCase() + word.slice(1) : word);
/** «Nu, Klar y efectivo» */
const joinY = (list: string[]) => (list.length <= 1 ? (list[0] ?? "") : `${list.slice(0, -1).join(", ")} y ${list[list.length - 1]}`);
const unique = (list: (string | null | undefined)[]) => list.filter((x, i): x is string => !!x && list.indexOf(x) === i);

/** Lo grande del cuadro, según cuánto ocupa: «3» a 38 px, «Entregado» a 24 */
export function bigSize(text: string): number {
    const n = [...text].length;
    return n <= 3 ? 38 : n <= 4 ? 32 : n <= 6 ? 30 : n <= 7 ? 28 : n <= 8 ? 26 : 24;
}

/** «ahora», «hace 4 min», «hace 2 h», «ayer», «hace 3 días» */
export function ago(at: number, now: number): string {
    const minutes = Math.floor((now - at) / 60_000);
    if (minutes < 1) return "ahora";
    if (minutes < 60) return `hace ${minutes} min`;
    const hours = Math.floor(minutes / 60);
    if (hours < 24) return `hace ${hours} h`;
    const days = Math.floor(hours / 24);
    return days === 1 ? "ayer" : `hace ${days} días`;
}

/** «1:42 p. m.» */
const clock = (ms: number) => {
    const d = new Date(ms);
    return formatTime(`${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`);
};

/** «$129» o «$129.50» (en una línea corta, sin centavos si no los tiene) */
export function shortMoney(amount: number, currency: Currency = "MXN"): string {
    const text = Number.isInteger(amount)
        ? amount.toLocaleString("es-MX", { maximumFractionDigits: 0 })
        : amount.toLocaleString("es-MX", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    return currency === "USD" ? `US$${text}` : `$${text}`;
}

// --- Paquetes ---------------------------------------------------------------------------------------------

/** Un paquete en el cuadro y en el destacado del detalle */
export interface PackageView {
    big: string;
    bigSize: number;
    label: string;
    /** La línea de abajo: el producto (o, si no se entregó, el motivo) */
    product: string;
    corner: string;
    tone: Tone;
    icon: TileIcon;
    /** Su paso en el seguimiento: 1 comprado, 2 enviado, 3 en reparto, 4 entregado */
    step: 1 | 2 | 3 | 4;
    /** El estado en pocas palabras («Ya está cerca»), arriba del destacado */
    state: string;
    /** Va en reparto: el punto del destacado late */
    live: boolean;
    /** Un problema (o cancelado): el seguimiento lleva su icono en vez del camión */
    problem: boolean;
}

export const STEPS = ["Comprado", "Enviado", "En reparto", "Entregado"] as const;

const guide = (tracking: string | null) => {
    const digits = tracking?.replace(/\s+/g, "") ?? "";
    return digits ? `guía •${digits.slice(-4)}` : null;
};

export function packageView(p: TrackedPackage, today: string): PackageView {
    const name = shortName(p.product, 40);
    const carrier = p.carrier ?? p.storeName;
    const T = PACKAGE_TONES;
    const view = (big: string, label: string, tone: Tone, icon: TileIcon, step: PackageView["step"], state: string, extra: Partial<PackageView> = {}): PackageView => ({
        big, bigSize: bigSize(big), label, product: name, corner: carrier, tone, icon, step, state, live: false,
        problem: p.status === "problem" || p.status === "canceled", ...extra,
    });

    switch (p.status) {
        case "ordered":
            return view(dayChip(p.eta, today) ?? "Comprado", "Preparando", T.transit, "box", 1, "Preparando", { corner: p.storeName });
        case "shipped": {
            if (p.eta === today) return view("Hoy", p.window ? windowText(p.window) : "Llega hoy", T.today, "clock", 3, "Llega hoy");
            const day = dayChip(p.eta, today);
            if (p.eta && day && p.eta > today) return view(day, "En camino", T.transit, "truck", 2, "En camino");
            if (day) return view("En camino", `Debía llegar ${day.toLowerCase()}`, T.transit, "truck", 2, "En camino");
            return view("En camino", "Sin fecha de llegada", T.transit, "truck", 2, "En camino");
        }
        case "out": {
            if (p.pickup) return view("Recoger", p.pickup, T.today, "bag", 3, "Para recoger", { corner: guide(p.tracking) ?? carrier });
            const live = { live: true };
            if (p.door) {
                const key = p.deliveryKey ?? null;
                return view(key ?? "Llegó", key ? "En tu puerta · clave" : "En tu puerta", T.near, "house", 3, "En tu puerta", live);
            }
            if (p.stops !== null && p.stops > 0) {
                const stops = p.stops === 1 ? "parada" : "paradas";
                return view(String(p.stops), `${stops}${p.minutes ? ` · ~${p.minutes} min` : ""}`, T.near, "pin", 3, `A ${p.stops} ${stops}`, live);
            }
            const minutes = p.minutes !== null && p.minutes > 0 ? `${p.minutes} min` : null;
            if (p.stops === 0) return view(minutes ?? "Cerca", "Eres la siguiente", T.near, "pin", 3, "Eres la siguiente parada", live);
            if (p.near) return view(minutes ?? "Cerca", "Ya está cerca", T.near, "pin", 3, "Ya está cerca", live);
            return view("Hoy", "En reparto", T.near, "truck", 3, "En reparto", live);
        }
        case "delivered":
            return view("Entregado", p.receivedBy ? `Lo recibió ${p.receivedBy}` : "Ya llegó", T.delivered, "check", 4, "Entregado", {
                corner: p.deliveredAt ? clock(p.deliveredAt) : "",
            });
        case "canceled":
            return view("Cancelado", "Se canceló", T.problem, "back", 1, "Cancelado", { corner: p.storeName });
        default: {
            // Un problema: el día nuevo, si lo hay (el reintento o la fecha tras el retraso)
            const day = p.eta && p.eta >= today ? dayChip(p.eta, today) : null;
            switch (p.problem) {
                case "delayed":
                    return view(day ?? "Retraso", day ? "Retraso · nueva fecha" : "Se retrasó", T.problem, "clock", 2, "Retraso");
                case "failed":
                    return view(day ?? "Pendiente", "No entregado", T.problem, "alert", 3, "No entregado", { product: p.reason ?? name });
                case "returned":
                    return view("Devuelto", "Regresa a la tienda", T.problem, "back", 2, "Devuelto", { corner: p.storeName });
                default:
                    return view("Revisar", "Hubo un problema", T.problem, "alert", 2, "Problema", { product: p.reason ?? name });
            }
        }
    }
}

/**
 * Lo que sale en el widget: lo que va en camino, lo entregado hoy y lo devuelto en los últimos días.
 * Primero lo que está en reparto, luego lo que llega hoy, los problemas, el resto por fecha y al
 * final lo devuelto y lo entregado
 */
export function widgetPackages(list: TrackedPackage[], now: number): TrackedPackage[] {
    const today = isoDate(new Date(now));
    const deliveredToday = (p: TrackedPackage) => p.status === "delivered" && !p.archived && p.deliveredAt !== null && isoDate(new Date(p.deliveredAt)) === today;
    const returned = (p: TrackedPackage) => p.status === "problem" && p.problem === "returned" && !p.archived && now - p.updatedAt < 3 * DAY_MS;
    const order = (p: TrackedPackage) => {
        if (p.status === "out") return 0;
        if (p.status === "delivered") return 5;
        if (p.status === "problem") return p.problem === "returned" ? 4 : 2;
        return p.eta === today ? 1 : 3;
    };
    return list
        .filter((p) => isActive(p) || deliveredToday(p) || returned(p))
        .sort((a, b) => order(a) - order(b) || (a.eta ?? "9999").localeCompare(b.eta ?? "9999") || b.updatedAt - a.updatedAt);
}

function packageCounts(shown: TrackedPackage[], today: string) {
    const active = shown.filter((p) => isActive(p));
    return {
        active: active.length,
        today: active.filter((p) => p.status === "out" || p.eta === today).length,
        delivered: shown.filter((p) => p.status === "delivered").length,
    };
}

/** El cuadro de paquetes: el único que hay, «4 paquetes · 2 hoy» o «Nada en camino» */
export function packageTile(shown: TrackedPackage[], now: number): Tile {
    const today = isoDate(new Date(now));
    if (shown.length === 0) {
        return {
            big: "0", bigSize: 38, label: "Nada en camino", labelColor: GRAY.soft, product: "Sin compras pendientes", corner: "",
            tone: GRAY, icon: "box", bar: null, segments: [OFF, OFF, OFF, OFF], aria: "Paquetes: nada en camino",
        };
    }
    if (shown.length === 1) {
        const p = shown[0];
        const v = packageView(p, today);
        return {
            big: v.big, bigSize: v.bigSize, label: v.label, labelColor: v.tone.soft, product: v.product, corner: v.corner, tone: v.tone, icon: v.icon,
            bar: null, segments: [1, 2, 3, 4].map((n) => (n <= v.step ? v.tone.soft : OFF)),
            aria: `Paquetes: ${shortName(p.product, 40)}, ${statusText(p, today).toLowerCase()}`,
        };
    }
    const c = packageCounts(shown, today);
    const names = shown.map((p) => pillName(p.product));
    const product = names.length === 2 ? `${names[0]} y ${midSentence(names[1])}` : `${names[0]}, ${midSentence(names[1])} y ${names.length - 2} más`;
    const label = c.today > 0 ? `paquetes · ${c.today} hoy` : c.active === shown.length ? "paquetes en camino" : "paquetes";
    const latest = Math.max(...shown.map((p) => p.updatedAt));
    return {
        big: String(shown.length), bigSize: bigSize(String(shown.length)), label, labelColor: "rgba(255,255,255,.86)", product, corner: ago(latest, now),
        tone: GRAY, icon: "layers", bar: null,
        segments: [0, 1, 2, 3].map((i) => (shown[i] ? packageView(shown[i], today).tone.soft : OFF)),
        aria: `Paquetes: ${shown.length}${c.today > 0 ? `, ${c.today} ${c.today === 1 ? "llega" : "llegan"} hoy` : ""}`,
    };
}

/** La etiqueta de la cabecera del detalle: «4 en camino · 2 hoy» */
export function packagesChip(shown: TrackedPackage[], today: string): string {
    const c = packageCounts(shown, today);
    if (c.active > 0) return `${c.active} en camino${c.today > 0 ? ` · ${c.today} hoy` : ""}`;
    if (c.delivered > 0) return `${c.delivered} ${c.delivered === 1 ? "entregado" : "entregados"} hoy`;
    if (shown.length > 0) return `${shown.length} ${shown.length === 1 ? "devuelto" : "devueltos"}`;
    return "Nada en camino";
}

/** «Kiosko · Ruta Veloz · guía •5208» */
export const packageSource = (p: TrackedPackage) => unique([p.storeName, p.carrier, guide(p.tracking)]).join(" · ");

/** La segunda línea de una fila: el motivo si no se entregó, dónde recogerlo o la paquetería y su horario */
export function packageRowDetail(p: TrackedPackage, today: string): string {
    if (p.status === "problem" && p.problem === "failed") {
        const day = p.eta && p.eta >= today ? dayChip(p.eta, today) : null;
        return unique([p.reason ?? "No se pudo entregar", day ? `reintento ${day.toLowerCase()}` : null]).join(" · ");
    }
    if (p.status === "out" && p.pickup) return `En ${p.pickup}`;
    if (p.window && p.status !== "delivered") return `${p.carrier ?? p.storeName} · ${windowText(p.window)}`;
    return packageSource(p);
}

/** Su compra en la tienda (la página que guardó Mercado Libre, o tus compras) */
export const packageUrl = (p: TrackedPackage) => p.url ?? ordersUrl(p.store, p.domain);

// --- Finanzas ---------------------------------------------------------------------------------------------

export interface FinanceInput {
    entries: Entry[];
    /** Por categoría, y «total» para todo el mes */
    budgets: Partial<Record<CategoryId | "total", number>>;
    startDay: number;
    usdRate: number;
    subscriptions: Subscription[];
    now: number;
}

/** Un cobro de los próximos 7 días */
export interface UpcomingCharge {
    id: string;
    name: string;
    letter: string;
    color: string;
    /** La tarjeta, o que el precio cambió (`changed`) */
    note: string;
    changed: boolean;
    amount: string;
    /** «$129» para una línea corta */
    short: string;
    /** «Hoy», «Mañana», «Jue 31» */
    when: string;
    days: number;
    pesos: number;
}

/** Una categoría con presupuesto */
export interface BudgetRow {
    id: CategoryId;
    name: string;
    pct: number;
    level: BudgetLevel;
    amount: string;
    note: string | null;
}

export interface MoveRow {
    id: string;
    title: string;
    amount: string;
    flow: "out" | "in";
    dot: string;
}

export interface DayBar {
    /** Alto en píxeles (2–32) */
    height: number;
    when: "past" | "today" | "future";
    title: string;
}

export interface FinanceView {
    tile: Tile;
    /** «diciembre» (o «este periodo», si tu mes empieza otro día) */
    month: string;
    chip: string;
    spent: string;
    today: string;
    tone: Tone & { bar: string };
    /** Con presupuesto del mes */
    budget: { pct: number; text: string } | null;
    days: DayBar[];
    axis: { first: string; middle: string; last: string };
    charges: UpcomingCharge[];
    /** «4 cobros en los próximos 7 días · $817 en total»; null sin suscripciones */
    chargesNote: string | null;
    budgets: BudgetRow[];
    moves: MoveRow[];
    /** El último movimiento: «hace 2 min» */
    updated: string | null;
}

const WEEK_DAYS = 7;
/** El punto de cada cuenta en «Últimos movimientos»: los del artefacto (el de Klar, casi negro, no se veía en el cristal) */
const MOVE_DOTS: Record<AccountId, string> = { nu: "#a43df0", klar: "#9ca3af", cash: "#4d7c0f" };
const MAX_CHARGES = 3;
const MAX_BUDGETS = 3;
const MAX_MOVES = 3;

/** Las suscripciones que se cobran en los próximos 7 días (las pausadas no), la más próxima primero */
export function upcomingCharges(subscriptions: Subscription[], today: string, usdRate: number): UpcomingCharge[] {
    return subscriptions
        .filter((s) => !s.paused)
        .map((s) => advancePast(s, today))
        .map((s) => ({ s, days: daysBetween(today, s.nextCharge) }))
        .filter(({ days }) => days >= 0 && days <= WEEK_DAYS)
        .sort((a, b) => a.days - b.days || b.s.amount - a.s.amount)
        .map(({ s, days }) => {
            const changed = s.previousAmount !== undefined && s.previousAmount !== s.amount;
            const note = changed
                ? `${s.previousAmount! < s.amount ? "Subió" : "Bajó"} de ${shortMoney(s.previousAmount!, s.currency)} a ${shortMoney(s.amount, s.currency)}`
                : s.trialDays ? "Termina tu prueba gratis" : (s.card ?? CYCLE_LABEL[s.cycle]);
            return {
                id: s.id,
                name: s.name,
                letter: (s.name.trim().charAt(0) || "?").toUpperCase(),
                color: s.color,
                note,
                changed,
                amount: formatMoney(s.amount, s.currency),
                short: shortMoney(s.amount, s.currency),
                when: dayChip(s.nextCharge, today) ?? s.nextCharge,
                days,
                pesos: s.currency === "USD" ? s.amount * usdRate : s.amount,
            };
        });
}

/** Lo más urgente, para la línea de abajo del cuadro: un cobro hoy, un cambio de precio, un cobro mañana o una categoría al límite */
function urgent(charges: UpcomingCharge[], budgets: BudgetRow[]): { text: string; aria: string } | null {
    const today = charges.find((c) => c.days === 0);
    if (today) return { text: `Hoy: ${today.name} · ${today.short}`, aria: `hoy se cobra ${today.name}` };
    const changed = charges.find((c) => c.changed);
    if (changed) {
        const text = `${changed.name} ${changed.note.startsWith("Bajó") ? "bajó" : "subió"} a ${changed.short}`;
        return { text, aria: text };
    }
    const tomorrow = charges.find((c) => c.days === 1);
    if (tomorrow) return { text: `Mañana: ${tomorrow.name} · ${tomorrow.short}`, aria: `mañana se cobra ${tomorrow.name}` };
    const category = budgets.find((b) => b.level !== "ok");
    if (category) return { text: `${category.name} al ${category.pct} %`, aria: `${category.name} al ${category.pct} %` };
    return null;
}

const dayLabel = (d: Date) => `${d.getDate()} ${MONTHS_SHORT[d.getMonth()]}`;

export function financeView({ entries, budgets, startDay, usdRate, subscriptions, now }: FinanceInput): FinanceView {
    const period = periodOf(now, startDay);
    const summary = summarize(entries, period, usdRate);
    const month = periodName(period, startDay);
    const thisMonth = month === "este periodo" ? "este periodo" : "este mes";
    const todayIso = isoDate(new Date(now));
    const todayIndex = dayIndex(period, now);
    const spentToday = summary.daily[todayIndex] ?? 0;

    const total = budgets.total && budgets.total > 0 ? budgets.total : null;
    const level: BudgetLevel = total ? budgetLevel(summary.spent, total) : "ok";
    const tone = FINANCE_TONES[level];
    const pct = total ? Math.round((summary.spent / total) * 100) : 0;

    const charges = upcomingCharges(subscriptions, todayIso, usdRate);
    const budgetRows: BudgetRow[] = Object.entries(budgets)
        .filter((entry): entry is [CategoryId, number] => isCategory(entry[0]) && typeof entry[1] === "number" && entry[1] > 0)
        .map(([id, limit]) => {
            const spent = summary.byCategory.find((c) => c.id === id)?.total ?? 0;
            const rowLevel = budgetLevel(spent, limit);
            return {
                id,
                name: categoryOf(id).name,
                pct: Math.round((spent / limit) * 100),
                level: rowLevel,
                amount: `${moneyRound(spent)} de ${moneyRound(limit)}`,
                note: rowLevel === "over" ? `Te pasaste por ${moneyRound(spent - limit)}` : rowLevel === "near" ? `Casi al límite: quedan ${moneyRound(limit - spent)}` : null,
            };
        })
        .sort((a, b) => b.pct - a.pct);
    const line = urgent(charges, budgetRows);

    const big = moneyRound(summary.spent);
    let label: string;
    let product: string;
    if (total && level === "over") {
        label = `Te pasaste por ${moneyRound(summary.spent - total)}`;
        product = `de ${moneyRound(total)} · ${pct} %`;
    } else if (total) {
        label = `de ${moneyRound(total)} · ${pct} %`;
        product = level === "near" ? `Te quedan ${moneyRound(total - summary.spent)}` : (line?.text ?? `Te quedan ${moneyRound(total - summary.spent)}`);
    } else {
        label = `gastado en ${month}`;
        product = line?.text ?? (summary.income > 0 ? `Entró +${moneyRound(summary.income)}` : spentToday > 0 ? `hoy ${money(spentToday)}` : "Nada gastado hoy");
    }
    const topColors = summary.byCategory.slice(0, 3).map((c) => mixHex(categoryOf(c.id).color, "#ffffff", 0.5));
    const tile: Tile = {
        big,
        bigSize: big.length <= 7 ? 30 : big.length <= 8 ? 26 : 22,
        label,
        labelColor: tone.soft,
        product,
        corner: capitalize(month),
        tone,
        icon: "wallet",
        bar: total ? { pct: Math.min(100, pct), color: tone.bar } : null,
        segments: [0, 1, 2, 3].map((i) => topColors[i] ?? OFF),
        aria: `Finanzas de ${month}: ${big}${total ? ` de ${moneyRound(total)}` : ""}${line ? `; ${line.aria}` : ""}`,
    };

    const inPeriod = entries.filter((e) => e.at >= period.start && e.at < period.end && counts(e));
    const used = ACCOUNTS.filter((a) => inPeriod.some((e) => e.account === a.id)).map((a, i) => (a.id === "cash" && i > 0 ? "efectivo" : a.name));
    const max = Math.max(0, ...summary.daily);
    const days: DayBar[] = summary.daily.map((value, i) => ({
        height: max > 0 ? Math.max(2, Math.round((value / max) * 32)) : 2,
        when: i === todayIndex ? "today" : i > todayIndex ? "future" : "past",
        title: `${dayLabel(dayAt(period, i))}: ${money(value)}`,
    }));
    const totalCharges = charges.reduce((sum, c) => sum + c.pesos, 0);

    return {
        tile,
        month,
        chip: used.length > 0 ? joinY(used) : "Nu y Klar",
        spent: money(summary.spent),
        today: spentToday > 0 ? `hoy ${money(spentToday)}` : "nada hoy",
        tone,
        budget: total
            ? {
                pct,
                text: level === "over" ? `Te pasaste por ${money(summary.spent - total)}` : `Te quedan ${money(total - summary.spent)} de ${moneyRound(total)}`,
            }
            : null,
        days,
        axis: {
            first: dayLabel(dayAt(period, 0)),
            middle: summary.income > 0 ? `Entró ${thisMonth} +${money(summary.income)}` : `Sin ingresos ${thisMonth}`,
            last: dayLabel(dayAt(period, period.days - 1)),
        },
        charges: charges.slice(0, MAX_CHARGES),
        chargesNote: subscriptions.some((s) => !s.paused)
            ? charges.length > 0
                ? `${charges.length} ${charges.length === 1 ? "cobro" : "cobros"} en los próximos 7 días · ${moneyRound(totalCharges)} en total`
                : "Sin cobros en los próximos 7 días"
            : null,
        budgets: budgetRows.slice(0, MAX_BUDGETS),
        moves: inPeriod.slice(0, MAX_MOVES).map((e) => ({
            id: e.id,
            title: `${entryTitle(e)} · ${accountOf(e.account).name}`,
            amount: `${e.flow === "out" ? "−" : "+"}${money(e.amount, e.currency)}`,
            flow: e.flow,
            dot: MOVE_DOTS[e.account] ?? accountOf(e.account).color,
        })),
        updated: inPeriod.length > 0 ? ago(inPeriod[0].at, now) : null,
    };
}
