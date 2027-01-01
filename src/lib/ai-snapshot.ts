import { AI_SOURCE, CATEGORY_LABEL, recentNotices } from "@/lib/ai-notifications";
import { agenda } from "@/lib/calendar/agenda";
import {
    accountOf, budgetLevel, categoryOf, counts, dayIndex, isCategory, periodLabel, periodOf, shiftPeriod, summarize, type CategoryId,
} from "@/lib/expenses";
import { windowText } from "@/lib/package-email";
import { dayChip, isActive, shortName, statusText } from "@/lib/packages";
import { advancePast, CYCLE_LABEL, daysBetween, isoDate } from "@/lib/subscriptions";
import { PRESETS } from "@/lib/themes";
import { describeWeather, placeLabel, WIND_LABEL } from "@/lib/weather";
import { useCalendarStore } from "@/stores/calendar.store";
import { isDndActive, useDndStore } from "@/stores/dnd.store";
import { useExpensesStore } from "@/stores/expenses.store";
import { useGameModeStore } from "@/stores/game-mode.store";
import { useHueStore } from "@/stores/hue.store";
import { useMediaStore } from "@/stores/media.store";
import { useNotesStore } from "@/stores/notes.store";
import { useNotificationStore } from "@/stores/notification.store";
import { usePackagesStore } from "@/stores/packages.store";
import { useRemindersStore } from "@/stores/reminders.store";
import { useSettingsStore, type AiShareSettings } from "@/stores/settings.store";
import { useSubscriptionsStore } from "@/stores/subscriptions.store";
import { useThemeStore } from "@/stores/theme.store";
import { useTimerStore } from "@/stores/timer.store";
import { useTodoStore } from "@/stores/todo.store";
import { useWeatherStore } from "@/stores/weather.store";
import type { SystemStats } from "@/types/media";

// Lo que el dock le cuenta a la IA local (GET /api/state en src-tauri/src/ai_api.rs): una foto de
// sus stores, sección por sección y solo con lo que está permitido (Configuración › IA local).
// Nunca van tokens, contraseñas, direcciones, enlaces, números de guía ni claves de entrega: cada
// sección copia a mano los campos que sí (nada de «...objeto»), y al final `scrub` tapa en todo el
// texto los enlaces, los correos y los números largos que se hayan colado (en una notificación, un
// comercio…). Rust añade al servir la hora exacta, la batería y los programas que más trabajan

const DAY = 86_400_000;
const WEEKDAYS = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];
const dateLong = new Intl.DateTimeFormat("es-MX", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
const timeShort = new Intl.DateTimeFormat("es-MX", { hour: "numeric", minute: "2-digit" });

const pad = (n: number) => String(Math.abs(Math.trunc(n))).padStart(2, "0");

/** «2026-12-31T10:32:05-06:00»: la hora local con su desfase (lo que mejor entiende un modelo) */
export function isoLocal(ms: number): string {
    const d = new Date(ms);
    const offset = -d.getTimezoneOffset();
    const sign = offset >= 0 ? "+" : "-";
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}${sign}${pad(Math.abs(offset) / 60)}:${pad(Math.abs(offset) % 60)}`;
}

const iso = (ms: number | null | undefined) => (typeof ms === "number" && Number.isFinite(ms) ? isoLocal(ms) : null);
const round = (n: number, digits = 0) => Math.round(n * 10 ** digits) / 10 ** digits;
const clip = (text: string | null | undefined, max: number) => {
    const t = (text ?? "").replace(/\s+/g, " ").trim();
    return t.length > max ? `${t.slice(0, max - 1)}…` : t;
};

const URL_RE = /\b(?:https?:\/\/|www\.)\S+/gi;
const EMAIL_RE = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g;
/** Números de guía, de pedido, de tarjeta o de teléfono (10 cifras o más, con espacios o guiones) */
const LONG_NUMBER_RE = /\b\d(?:[\s-]?\d){9,}\b/g;
/** La terminación de una tarjeta: «•4821», «**4821», «terminación 4821», «terminada en 4821» */
const CARD_RE = /(?:[•*]+\s?|\bterminaci[oó]n\s+|\bterminada en\s+)\d{4}\b/gi;
/** La clave de entrega de un paquete, que es una palabra: «Tu clave de entrega es PERA» */
const DELIVERY_RE = /\b(clave de entrega|palabra clave|palabra secreta|c[oó]digo de entrega)(\s*(?:es|será|:)?\s*)[«"“']?[\p{L}\d]{3,}[»"”']?/giu;
/** Códigos de verificación: «Tu código es 482913», «NIP: 1234», «OTP 55821» */
const CODE_RE = /\b(c[oó]digos?|codes?|claves?|nip|pin|otp|token)\b(\D{0,24}?)\d{4,8}\b/gi;

/** Tapa lo que no debe salir aunque se haya colado en un texto */
export function scrubText(text: string): string {
    return text
        .replace(URL_RE, "[enlace]")
        .replace(EMAIL_RE, "[correo]")
        .replace(LONG_NUMBER_RE, "[número]")
        .replace(CARD_RE, "[tarjeta]")
        .replace(DELIVERY_RE, "$1$2[clave]")
        .replace(CODE_RE, "$1$2[código]");
}

function scrub<T>(value: T): T {
    if (typeof value === "string") return scrubText(value) as T;
    if (Array.isArray(value)) return value.map(scrub) as T;
    if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, scrub(v)])) as T;
    return value;
}

function partOfDay(hour: number) {
    if (hour < 6) return "madrugada";
    if (hour < 12) return "mañana";
    if (hour < 19) return "tarde";
    return "noche";
}

// --- Las secciones --------------------------------------------------------------------------------------

function timeSection(now: number) {
    const d = new Date(now);
    return {
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        utcOffsetMinutes: -d.getTimezoneOffset(),
        date: isoDate(d),
        weekday: WEEKDAYS[d.getDay()],
        text: dateLong.format(d),
        partOfDay: partOfDay(d.getHours()),
    };
}

function weatherSection(now: number) {
    const { data, location, updatedAt } = useWeatherStore.getState();
    const settings = useSettingsStore.getState().weather;
    if (!data || !location) return { available: false, note: "El dock aún no tiene el clima" };
    const unit = settings.temperatureUnit === "fahrenheit" ? "°F" : "°C";
    const c = data.current;
    return {
        available: true,
        place: [location.name, placeLabel(location)].filter(Boolean).join(", "),
        units: { temperature: unit, wind: WIND_LABEL[settings.windUnit], precipitation: "mm" },
        updatedAt: iso(updatedAt),
        minutesOld: updatedAt ? Math.round((now - updatedAt) / 60_000) : null,
        now: {
            condition: describeWeather(c.code, c.isDay).label,
            temperature: round(c.temperature, 1),
            feelsLike: round(c.apparent, 1),
            humidity: c.humidity,
            wind: round(c.windSpeed, 1),
            precipitation: c.precipitation,
            isDay: c.isDay,
        },
        days: data.daily.slice(0, 4).map((day) => ({
            date: day.date,
            condition: describeWeather(day.code).label,
            max: round(day.max, 1),
            min: round(day.min, 1),
            rainChance: day.precipitationChance,
            uvIndex: day.uvIndex,
            sunrise: day.sunrise,
            sunset: day.sunset,
        })),
    };
}

function packagesSection(now: number) {
    const { packages, settings } = usePackagesStore.getState();
    const today = isoDate(new Date(now));
    const active = packages.filter((p) => isActive(p));
    const delivered = packages
        .filter((p) => p.status === "delivered" && p.deliveredAt && now - p.deliveredAt < 3 * DAY)
        .sort((a, b) => (b.deliveredAt ?? 0) - (a.deliveredAt ?? 0));
    return {
        enabled: settings.enabled,
        active: active.length,
        arrivingToday: active.filter((p) => p.eta === today || p.status === "out").length,
        inTransit: active
            .sort((a, b) => (a.eta ?? "9999").localeCompare(b.eta ?? "9999"))
            .slice(0, 12)
            .map((p) => ({
                product: shortName(p.product, 60),
                items: p.items,
                store: p.storeName,
                status: p.status,
                statusText: statusText({ ...p, near: p.near === true, door: p.door === true }, today),
                problem: p.problem,
                eta: p.eta,
                etaText: dayChip(p.eta, today),
                deliveryWindow: p.window ? windowText(p.window) : null,
                carrier: p.carrier,
                near: p.near === true,
                atDoor: p.door === true,
                stopsAway: p.stops,
                minutesAway: p.minutes,
                pickupPoint: Boolean(p.pickup),
                updatedAt: iso(p.updatedAt),
            })),
        deliveredRecently: delivered.slice(0, 5).map((p) => ({ product: shortName(p.product, 60), store: p.storeName, deliveredAt: iso(p.deliveredAt) })),
    };
}

function financesSection(now: number, share: AiShareSettings) {
    const { entries, budgets, settings } = useExpensesStore.getState();
    const subscriptions = useSubscriptionsStore.getState().subscriptions;
    const period = periodOf(now, settings.startDay);
    const previous = shiftPeriod(period, settings.startDay, -1);
    const day = dayIndex(period, now);
    const summary = summarize(entries, period, settings.usdRate);
    // El mes anterior hasta el mismo día, para comparar
    const before = summarize(entries, previous, settings.usdRate, previous.start + (now - period.start));
    const spentToday = summary.daily[day] ?? 0;
    const total = budgets.total && budgets.total > 0 ? budgets.total : null;
    const today = isoDate(new Date(now));

    const budgetRows = Object.entries(budgets)
        .filter((entry): entry is [CategoryId, number] => isCategory(entry[0]) && typeof entry[1] === "number" && entry[1] > 0)
        .map(([id, limit]) => {
            const spent = summary.byCategory.find((c) => c.id === id)?.total ?? 0;
            return { category: categoryOf(id).name, limit, spent: round(spent, 2), percent: Math.round((spent / limit) * 100), level: budgetLevel(spent, limit), left: round(limit - spent, 2) };
        })
        .sort((a, b) => b.percent - a.percent);

    const active = subscriptions.filter((s) => !s.paused);
    const perMonth = active.reduce((sum, s) => {
        const pesos = s.currency === "USD" ? s.amount * settings.usdRate : s.amount;
        return sum + (s.cycle === "weekly" ? (pesos * 52) / 12 : s.cycle === "yearly" ? pesos / 12 : pesos);
    }, 0);
    const upcoming = active
        .map((s) => advancePast(s, today))
        .map((s) => ({ s, days: daysBetween(today, s.nextCharge) }))
        .filter(({ days }) => days >= 0 && days <= 14)
        .sort((a, b) => a.days - b.days)
        .slice(0, 10)
        .map(({ s, days }) => ({
            name: s.name,
            amount: s.amount,
            currency: s.currency,
            date: s.nextCharge,
            inDays: days,
            cycle: CYCLE_LABEL[s.cycle],
            freeTrialEnds: Boolean(s.trialDays),
            previousAmount: s.previousAmount !== undefined && s.previousAmount !== s.amount ? s.previousAmount : null,
        }));

    const recent = share.financeMoves
        ? entries
            .filter((e) => counts(e))
            .sort((a, b) => b.at - a.at)
            .slice(0, 12)
            .map((e) => ({
                at: iso(e.at),
                flow: e.flow === "out" ? "gasto" : "ingreso",
                amount: e.amount,
                currency: e.currency,
                category: categoryOf(e.category).name,
                account: accountOf(e.account).name,
                merchant: clip(e.note || e.merchant, 60) || null,
            }))
        : undefined;

    return {
        enabled: settings.enabled,
        currency: "MXN",
        period: { label: periodLabel(period, settings.startDay), start: isoDate(new Date(period.start)), end: isoDate(new Date(period.end - 1)), day: day + 1, days: period.days },
        spent: round(summary.spent, 2),
        income: round(summary.income, 2),
        spentToday: round(spentToday, 2),
        movements: summary.count,
        lastPeriodSameDay: { spent: round(before.spent, 2), income: round(before.income, 2) },
        budget: total ? { limit: total, percent: Math.round((summary.spent / total) * 100), level: budgetLevel(summary.spent, total), left: round(total - summary.spent, 2) } : null,
        byCategory: summary.byCategory.slice(0, 10).map((c) => ({ category: categoryOf(c.id).name, spent: round(c.total, 2), movements: c.count })),
        budgets: budgetRows,
        subscriptions: { active: active.length, perMonthApprox: round(perMonth, 2) },
        upcomingCharges: upcoming,
        recentMovements: recent,
        usdRate: settings.usdRate,
    };
}

function focusSection(now: number) {
    const hue = useHueStore.getState();
    const timer = useTimerStore.getState();
    const dnd = useDndStore.getState();
    const game = useGameModeStore.getState().session;
    const light = hue.state;
    const remaining = timer.status === "running" && timer.endsAt ? Math.max(0, timer.endsAt - now) : timer.remainingMs;
    return {
        hue: {
            status: hue.status,
            name: light?.name ?? null,
            on: light?.power ?? null,
            brightness: light?.brightness ?? null,
            mode: light?.mode ?? null,
            kelvin: light?.kelvin ?? null,
            color: light?.color ?? null,
            scene: light?.scene ?? null,
            effect: light?.effect ?? null,
            animation: light?.animation ?? null,
            gradual: light?.gradual ?? null,
            offAt: iso(light?.timerEndsAt),
        },
        doNotDisturb: { active: isDndActive(dnd, now), until: iso(dnd.until) },
        timer: {
            status: timer.status,
            phase: timer.phase,
            pomodoro: timer.pomodoro,
            remainingMinutes: timer.status === "idle" ? null : round(remaining / 60_000, 1),
            endsAt: timer.status === "running" ? iso(timer.endsAt) : null,
            completedFocusSessions: timer.completedFocus,
        },
        gameMode: game ? { playing: game.game.name, since: iso(game.startedAt) } : { playing: null },
    };
}

function agendaSection(now: number) {
    const accent = "#38bdf8";
    const events = agenda(now - 60 * 60_000, now + 7 * DAY, accent)
        .filter((e) => e.end > now || e.allDay)
        .slice(0, 25)
        .map((e) => ({ title: clip(e.title, 80), start: iso(e.start), end: iso(e.end), allDay: e.allDay, calendar: e.source, inProgress: e.start <= now && e.end > now }));
    const reminders = useRemindersStore.getState().reminders
        .filter((r) => !r.done)
        .sort((a, b) => a.at - b.at)
        .slice(0, 15)
        .map((r) => ({ text: clip(r.text, 120), at: iso(r.at), repeat: r.repeat, overdue: r.at < now }));
    const tasks = useTodoStore.getState().tasks;
    const pending = tasks.filter((t) => !t.done);
    const notes = [...useNotesStore.getState().notes]
        .sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.updatedAt - a.updatedAt)
        .slice(0, 10)
        .map((n) => ({ title: clip(n.text.split("\n")[0], 60) || "(sin título)", pinned: n.pinned, updatedAt: iso(n.updatedAt) }));
    return {
        feeds: useCalendarStore.getState().feeds.filter((f) => f.enabled).length,
        events,
        reminders,
        tasks: {
            pending: pending.length,
            done: tasks.length - pending.length,
            list: pending.slice(0, 20).map((t) => ({ title: clip(t.title, 100), due: t.dueDate ?? null, createdAt: iso(t.createdAt) })),
        },
        notes,
    };
}

function notificationsSection(now: number, withText: boolean) {
    const list = useNotificationStore.getState().notifications.filter((n) => n.source !== AI_SOURCE);
    const byApp = new Map<string, number>();
    for (const n of list) byApp.set(n.source || "Sistema", (byApp.get(n.source || "Sistema") ?? 0) + (n.count ?? 1));
    return {
        total: list.length,
        lastHour: list.filter((n) => now - n.receivedAt < 60 * 60_000).length,
        byApp: [...byApp.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([app, count]) => ({ app, count })),
        recent: list.slice(0, 15).map((n) => ({
            app: n.source || "Sistema",
            title: clip(n.title, 80),
            ...(withText ? { text: clip(n.message, 200) } : {}),
            at: iso(n.receivedAt),
            repeated: n.count ?? 1,
        })),
    };
}

function mediaSection() {
    const { track, isPlaying, volume } = useMediaStore.getState();
    return {
        playing: isPlaying,
        title: track?.title ?? null,
        artist: track?.artist ?? null,
        app: track?.app ?? null,
        volume: volume ? { level: volume.level, muted: volume.muted } : null,
    };
}

const GB = 1024 ** 3;

function systemSection(stats: SystemStats | null, now: number) {
    // Solo si es reciente (lo mide quien tenga a la vista el monitor del sistema)
    if (!stats || now - stats.at > 30_000) return { note: "Sin lecturas recientes de CPU y memoria" };
    return {
        cpu: stats.cpu,
        gpu: stats.gpu,
        memory: { usedGb: round(stats.ram.used / GB, 1), totalGb: round(stats.ram.total / GB, 1), percent: stats.ram.total ? Math.round((stats.ram.used / stats.ram.total) * 100) : null },
        network: { downKbps: Math.round(stats.net.down / 1024), upKbps: Math.round(stats.net.up / 1024) },
        measuredAt: iso(stats.at),
    };
}

function settingsSection() {
    const s = useSettingsStore.getState();
    const theme = useThemeStore.getState();
    const expenses = useExpensesStore.getState().settings;
    return {
        theme: PRESETS.find((p) => p.id === theme.presetId)?.name ?? "Personalizado",
        notifications: { toast: s.notifications.toastEnabled, sound: s.notifications.soundEnabled, bankCard: s.notifications.bankCard },
        weather: { temperature: s.weather.temperatureUnit, wind: s.weather.windUnit },
        timer: s.timer,
        topBar: s.topBar,
        screensaver: s.screensaver,
        expenses: { startDay: expenses.startDay, alerts: expenses.alerts },
    };
}

function aiSection(now: number) {
    const s = useSettingsStore.getState().aiNotifications;
    const notices = recentNotices().filter((n) => !n.test);
    return {
        notify: {
            enabled: s.enabled,
            minPriority: s.minPriority,
            minConfidence: s.minConfidence,
            mutedCategories: s.muted,
            quietHours: s.quietHours ? { from: s.quietFrom, to: s.quietTo } : null,
            maxPerHour: s.maxPerHour,
            sentLastHour: notices.filter((n) => now - n.at < 60 * 60_000).length,
            categories: Object.keys(CATEGORY_LABEL),
        },
        recentNotices: notices.slice(0, 10).map((n) => ({ title: n.title, category: n.category, priority: n.priority, at: iso(n.at) })),
    };
}

// --- El resumen en texto (GET /api/summary) ---------------------------------------------------------------

const money = (n: number) => `$${Math.round(n).toLocaleString("es-MX")}`;
/** «1 tarea», «3 tareas» */
const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

type Snapshot = Record<string, unknown> & {
    time: ReturnType<typeof timeSection>;
    weather?: ReturnType<typeof weatherSection>;
    packages?: ReturnType<typeof packagesSection>;
    finances?: ReturnType<typeof financesSection>;
    focus?: ReturnType<typeof focusSection>;
    agenda?: ReturnType<typeof agendaSection>;
    notifications?: ReturnType<typeof notificationsSection>;
    media?: ReturnType<typeof mediaSection>;
    system?: ReturnType<typeof systemSection>;
};

/** Unas líneas en español con lo importante (para pegarlas en el prompt del modelo) */
export function summaryOf(s: Snapshot, now: number): string {
    const lines: string[] = [];
    lines.push(`Hoy es ${s.time.text}; ${s.time.partOfDay} (${s.time.timezone}).`);

    const w = s.weather;
    if (w && "now" in w && w.now) {
        const today = w.days?.[0];
        const unit = w.units?.temperature ?? "°C";
        lines.push(
            `Clima en ${w.place}: ${w.now.temperature} ${unit}, ${w.now.condition.toLowerCase()}` +
            (today ? `; hoy de ${today.min} a ${today.max} ${unit}${today.rainChance !== null ? `, lluvia ${today.rainChance} %` : ""}.` : "."),
        );
    }

    const p = s.packages;
    if (p && p.enabled) {
        if (p.active === 0) lines.push("Paquetes: ninguno en camino.");
        else {
            const list = p.inTransit.slice(0, 4).map((x) => `«${x.product}» (${x.statusText}${x.deliveryWindow ? `, ${x.deliveryWindow}` : ""})`).join("; ");
            lines.push(`Paquetes: ${p.active} en camino${p.arrivingToday ? ` (${count(p.arrivingToday, "llega", "llegan")} hoy)` : ""}: ${list}.`);
        }
    }

    const f = s.finances;
    if (f && f.enabled) {
        const budget = f.budget ? ` de ${money(f.budget.limit)} (${f.budget.percent} %${f.budget.level === "over" ? ", te pasaste" : f.budget.level === "near" ? ", casi al límite" : ""})` : "";
        let line = `Finanzas (${f.period.label}, día ${f.period.day} de ${f.period.days}): gastado ${money(f.spent)}${budget}; hoy ${money(f.spentToday)}; el mes anterior a estas alturas ${money(f.lastPeriodSameDay.spent)}.`;
        const tight = f.budgets.filter((b) => b.level !== "ok").slice(0, 3);
        if (tight.length) line += ` Categorías al límite: ${tight.map((b) => `${b.category} ${b.percent} %`).join(", ")}.`;
        const next = f.upcomingCharges.slice(0, 3);
        if (next.length) line += ` Próximos cobros: ${next.map((c) => `${c.name} ${c.inDays === 0 ? "hoy" : c.inDays === 1 ? "mañana" : `en ${c.inDays} días`} ${money(c.amount)}${c.currency === "USD" ? " USD" : ""}`).join("; ")}.`;
        lines.push(line);
    }

    const focus = s.focus;
    if (focus) {
        const parts: string[] = [];
        const hue = focus.hue;
        if (hue.status === "connected") parts.push(`foco Hue ${hue.on ? `encendido al ${hue.brightness ?? "?"} %${hue.kelvin ? `, ${hue.kelvin} K` : ""}` : "apagado"}`);
        parts.push(`No molestar ${focus.doNotDisturb.active ? "activo" : "apagado"}`);
        if (focus.timer.status !== "idle") parts.push(`temporizador ${focus.timer.status === "paused" ? "en pausa" : "en marcha"} (${focus.timer.phase}, quedan ${focus.timer.remainingMinutes} min)`);
        if (focus.gameMode.playing) parts.push(`jugando ${focus.gameMode.playing}`);
        lines.push(`${parts.join("; ")}.`.replace(/^./, (c) => c.toUpperCase()));
    }

    const a = s.agenda;
    if (a) {
        const next = a.events.find((e) => !e.allDay && e.start && Date.parse(e.start) >= now);
        const parts = [`${count(a.events.length, "evento", "eventos")} en los próximos 7 días`];
        if (next?.start) parts.push(`el próximo «${next.title}» ${dayChip(next.start.slice(0, 10), isoDate(new Date(now)))?.toLowerCase() ?? ""} a las ${timeShort.format(new Date(Date.parse(next.start)))}`);
        if (a.reminders.length) parts.push(count(a.reminders.length, "recordatorio pendiente", "recordatorios pendientes"));
        if (a.tasks.pending) parts.push(`${count(a.tasks.pending, "tarea", "tareas")} por hacer`);
        lines.push(`Agenda: ${parts.join("; ")}.`);
    }

    const n = s.notifications;
    if (n && n.total) lines.push(`Notificaciones: ${n.lastHour} en la última hora; las apps que más avisan: ${n.byApp.slice(0, 3).map((x) => `${x.app} (${x.count})`).join(", ")}.`);

    const m = s.media;
    if (m && m.title) lines.push(`${m.playing ? "Suena" : "En pausa"}: «${m.title}»${m.artist ? ` de ${m.artist}` : ""}.`);

    const sys = s.system;
    if (sys && "cpu" in sys && sys.cpu !== null && sys.cpu !== undefined) lines.push(`Equipo: CPU ${Math.round(sys.cpu)} %, memoria ${sys.memory.usedGb} de ${sys.memory.totalGb} GB.`);

    return lines.join("\n");
}

// --- Todo junto ---------------------------------------------------------------------------------------

const GUIDE: Record<string, string> = {
    time: "La fecha y la hora local (now lo pone el dock al responder)",
    weather: "El clima de la ciudad del usuario y los próximos días",
    packages: "Sus compras en camino (Mercado Libre, Amazon) y las entregadas hace poco",
    finances: "Sus gastos del mes en pesos (MXN), presupuestos, suscripciones y próximos cobros",
    focus: "Su foco Hue, No molestar, el temporizador Pomodoro y el Modo juego",
    agenda: "Eventos de los próximos 7 días, recordatorios, tareas y notas",
    notifications: "Las notificaciones recientes del equipo y del teléfono",
    media: "Lo que suena y el volumen",
    system: "CPU, memoria, red, batería y los programas que más trabajan",
    settings: "Cómo tiene configurado el dock",
    ai: "Los límites de los avisos (POST /api/notify) y los que ya mandaste: no los repitas",
};

/** El estado para la IA; `stats`, la última lectura del monitor del sistema (si hay) */
export function buildAiSnapshot(stats: SystemStats | null, now = Date.now()): Record<string, unknown> {
    const share = useSettingsStore.getState().aiShare;
    const include: Record<string, boolean> = {
        weather: share.weather,
        packages: share.packages,
        finances: share.finances,
        focus: share.focus,
        agenda: share.agenda,
        notifications: share.notifications,
        media: share.media,
        system: share.system,
        settings: share.settings,
    };
    const snapshot: Snapshot = { time: timeSection(now) };
    if (share.weather) snapshot.weather = weatherSection(now);
    if (share.packages) snapshot.packages = packagesSection(now);
    if (share.finances) snapshot.finances = financesSection(now, share);
    if (share.focus) snapshot.focus = focusSection(now);
    if (share.agenda) snapshot.agenda = agendaSection(now);
    if (share.notifications) snapshot.notifications = notificationsSection(now, share.notificationText);
    if (share.media) snapshot.media = mediaSection();
    if (share.system) snapshot.system = systemSection(stats, now);
    if (share.settings) snapshot.settings = settingsSection();
    snapshot.ai = aiSection(now);

    const sections = Object.keys(snapshot);
    const out = scrub({
        meta: {
            app: "My Dock",
            schema: 1,
            language: "es-MX",
            generatedAt: isoLocal(now),
            include,
            sections: Object.fromEntries(sections.map((k) => [k, GUIDE[k] ?? ""])),
            notes: "Montos en pesos mexicanos (MXN) salvo que diga currency. Fechas en ISO 8601 con la zona local. Campos null: el dock no lo sabe.",
        },
        ...snapshot,
    });
    return { ...out, summary: scrubText(summaryOf(snapshot, now)) };
}
