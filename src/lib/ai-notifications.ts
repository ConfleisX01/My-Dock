import { playNotificationSound } from "@/lib/sound";
import { isDndActive } from "@/stores/dnd.store";
import { useNotificationStore } from "@/stores/notification.store";
import { useScreenPanelStore, type ScreenSection } from "@/stores/screen-panel.store";
import { useSettingsStore, type AiNotificationSettings } from "@/stores/settings.store";
import { useWidgetsStore } from "@/stores/widgets.store";
import {
    AI_CATEGORIES, AI_PLACES, AI_PRIORITIES, type AiCategory, type AiNotification, type AiPlace, type AiPriority,
} from "@/types/ai";

// Los avisos de la IA local (POST /api/notify en src-tauri/src/ai_api.rs, que ya los comprobó): si
// salen según Configuración › Avisos de IA, la tarjeta del monitor del dock (src/alert/AiCard.tsx)
// y lo que hace su botón. Sin React, para poder probarlo a mano

/** En la lista de notificaciones del dock */
export const AI_SOURCE = "IA local";

export const CATEGORY_LABEL: Record<AiCategory, string> = {
    finanzas: "Finanzas",
    paquetes: "Paquetes",
    hogar: "Hogar",
    descanso: "Descanso",
    agenda: "Agenda",
    clima: "Clima",
    sistema: "Sistema",
    otro: "Otro",
};

export const PRIORITY_LABEL: Record<AiPriority, string> = { baja: "Baja", normal: "Normal", alta: "Alta" };

export const PLACE_LABEL: Record<AiPlace, string> = {
    expenses: "Gastos",
    packages: "Paquetes",
    hue: "Foco Hue",
    calendar: "Calendario",
    timer: "Temporizador",
    weather: "Clima",
    notifications: "Notificaciones",
    productivity: "Productividad",
    media: "Música",
    system: "Equipo",
};

const rank = (p: AiPriority) => AI_PRIORITIES.indexOf(p);

export type AiDecision = { show: true } | { show: false; reason: string; /** A la lista de notificaciones, sin tarjeta */ keep?: boolean };

export interface AiContext {
    now: number;
    dnd: boolean;
    /** Los que salieron en la última hora */
    sentLastHour: number;
}

/** «23:00» → 1380; null si no es una hora */
export function minutesOf(time: string): number | null {
    const m = /^(\d{1,2}):(\d{2})$/.exec(time.trim());
    if (!m) return null;
    const h = Number(m[1]);
    const min = Number(m[2]);
    return h < 24 && min < 60 ? h * 60 + min : null;
}

/** Entre `from` y `to` (pasando la medianoche si `from` es más tarde); iguales = nunca */
export function inQuietHours(now: number, from: string, to: string): boolean {
    const start = minutesOf(from);
    const end = minutesOf(to);
    if (start === null || end === null || start === end) return false;
    const d = new Date(now);
    const m = d.getHours() * 60 + d.getMinutes();
    return start < end ? m >= start && m < end : m >= start || m < end;
}

/** Si sale (y si no, por qué: la respuesta de POST /api/notify) */
export function decide(n: AiNotification, s: AiNotificationSettings, ctx: AiContext): AiDecision {
    if (!s.enabled) return { show: false, reason: "Los avisos de la IA están apagados en Configuración" };
    if (n.ttlMinutes && ctx.now - n.receivedAt > n.ttlMinutes * 60_000) return { show: false, reason: "Caducó antes de poder mostrarse" };
    if (s.muted.includes(n.category)) return { show: false, reason: `La categoría «${CATEGORY_LABEL[n.category]}» está en silencio` };
    if (rank(n.priority) < rank(s.minPriority)) return { show: false, reason: `Prioridad ${n.priority}: por debajo de la mínima (${s.minPriority})` };
    if (typeof n.confidence === "number" && n.confidence < s.minConfidence) {
        return { show: false, reason: `Confianza del ${Math.round(n.confidence * 100)} %: por debajo de la mínima (${Math.round(s.minConfidence * 100)} %)` };
    }
    const urgent = n.priority === "alta";
    if (!urgent && s.respectDnd && ctx.dnd) return { show: false, reason: "No molestar está activo (solo pasan los de prioridad alta)", keep: true };
    if (!urgent && s.quietHours && inQuietHours(ctx.now, s.quietFrom, s.quietTo)) {
        return { show: false, reason: `Horas de silencio (${s.quietFrom}–${s.quietTo}; solo pasan los de prioridad alta)`, keep: true };
    }
    if (ctx.sentLastHour >= s.maxPerHour) return { show: false, reason: `Ya salieron ${ctx.sentLastHour} en la última hora (el máximo es ${s.maxPerHour})`, keep: true };
    return { show: true };
}

// --- Los que ya salieron (para el máximo por hora y para que la IA no se repita) ------------------

export interface SentNotice {
    title: string;
    category: AiCategory;
    priority: AiPriority;
    at: number;
    test?: boolean;
}

const HOUR = 3_600_000;
const sent: SentNotice[] = [];

/** Los últimos (de hoy en memoria; al reiniciar el dock se empieza de cero) */
export const recentNotices = (): readonly SentNotice[] => sent;

const sentSince = (since: number) => sent.filter((n) => n.at >= since && !n.test).length;

// --- Un aviso que llega -----------------------------------------------------------------------------

/** Para el botón: lo que abre (la píldora si está en la barra; si no, su página de Configuración) */
const PILL: Record<AiPlace, string> = {
    expenses: "expenses",
    packages: "packages",
    hue: "hue",
    calendar: "calendar",
    timer: "productivity",
    weather: "weather",
    notifications: "notifications",
    productivity: "productivity",
    media: "player",
    system: "system",
};
const PAGE: Partial<Record<AiPlace, ScreenSection>> = {
    expenses: "expenses",
    packages: "packages",
    hue: "hue",
    calendar: "calendar",
    timer: "focus",
    weather: "weather",
    notifications: "notifications",
    productivity: "focus",
};

export function openPlace(place: AiPlace) {
    const pill = PILL[place];
    if (document.querySelector(`[data-pill-id="${pill}"]`)) {
        useWidgetsStore.getState().open(pill);
        return;
    }
    const page = PAGE[place];
    if (page) useScreenPanelStore.getState().open(page);
}

function keepInHistory(n: AiNotification) {
    useNotificationStore.getState().addNotification({
        id: n.id,
        title: n.title,
        message: n.message,
        source: AI_SOURCE,
        origin: "local",
        variant: n.priority === "alta" ? "warning" : "info",
        receivedAt: Date.now(),
    });
}

export interface AiResult {
    shown: boolean;
    reason?: string;
}

/** Lo que pediste con el botón de la barra: sale aunque sea de noche o ya hayan salido muchos (solo se calla con las tarjetas apagadas) */
function decideRequested(s: AiNotificationSettings): AiDecision {
    return s.enabled ? { show: true } : { show: false, reason: "Las tarjetas de la IA están apagadas: la respuesta está en el menú de la barra", keep: true };
}

/**
 * Lo que hace el dock con un aviso: la tarjeta del monitor del dock (y a la lista de notificaciones)
 * si pasa los filtros. `force`: la prueba de Configuración sin los filtros. Los que llegan mientras
 * corre el script que lanzaste tú (`requested`), sin filtros: los pediste
 */
export function presentAiNotification(n: AiNotification, force = false): AiResult {
    const settings = useSettingsStore.getState().aiNotifications;
    const now = Date.now();
    const decision = force
        ? ({ show: true } as const)
        : n.requested
          ? decideRequested(settings)
          : decide(n, settings, { now, dnd: isDndActive(), sentLastHour: sentSince(now - HOUR) });
    if (!decision.show) {
        if (decision.keep && settings.history && !n.test) keepInHistory(n);
        return { shown: false, reason: decision.reason };
    }
    const api = window.dockApi?.alert;
    if (!api) return { shown: false, reason: "Sin la ventana de las tarjetas (solo en la app de escritorio)" };

    sent.unshift({ title: n.title, category: n.category, priority: n.priority, at: now, test: n.test });
    sent.splice(30);
    const notifications = useSettingsStore.getState().notifications;
    if (settings.sound && !isDndActive()) void playNotificationSound(notifications);
    api.show({ type: "ai", notification: n, durationMs: settings.durationMs, interactive: Boolean(n.action) }).catch((err) => console.error("[avisos de la IA]", err));
    if (settings.history && !n.test) keepInHistory(n);
    return { shown: true };
}

// --- Los de prueba (Configuración › Avisos de IA) -----------------------------------------------------

export type AiDraft = Pick<AiNotification, "title" | "message" | "category" | "priority"> & Partial<Pick<AiNotification, "model" | "confidence" | "action">>;

/** Ejemplos inventados, uno por categoría */
export const AI_EXAMPLES: AiDraft[] = [
    {
        title: "Vas rápido con la comida este mes",
        message: "Llevas $2,450 en Comida y quedan 9 días: a este ritmo terminarías en $3,300, por encima de tu presupuesto de $3,000.",
        category: "finanzas",
        priority: "normal",
        confidence: 0.82,
        action: { label: "Ver mis gastos", open: "expenses" },
    },
    {
        title: "«Lámpara De Escritorio» llega hoy",
        message: "Envíos Colibrí la entrega de 2:00 a 6:00 p. m. Si vas a salir, deja a alguien pendiente de la puerta.",
        category: "paquetes",
        priority: "alta",
        confidence: 0.95,
        action: { label: "Ver el paquete", open: "packages" },
    },
    {
        title: "Ya es tarde y la luz sigue fría",
        message: "Son más de las 10 p. m. y el foco está a 6500 K. Una luz cálida te ayudará a descansar mejor.",
        category: "hogar",
        priority: "baja",
        confidence: 0.7,
        action: { label: "Abrir el foco", open: "hue" },
    },
    {
        title: "Llevas 2 horas sin descansar",
        message: "Tu último descanso fue a las 4:10 p. m. Levántate cinco minutos, estira y toma agua.",
        category: "descanso",
        priority: "normal",
        confidence: 0.76,
        action: { label: "Empezar un Pomodoro", open: "timer" },
    },
    {
        title: "Mañana temprano tienes «Revisión con Carlos Ruiz»",
        message: "Empieza a las 9:00 a. m. y aún no hay nada en tus tareas para prepararla.",
        category: "agenda",
        priority: "normal",
        confidence: 0.88,
        action: { label: "Ver el calendario", open: "calendar" },
    },
    {
        title: "Lluvia por la tarde",
        message: "Hay 80 % de probabilidad de lluvia a partir de las 5:00 p. m. Si sales, lleva paraguas.",
        category: "clima",
        priority: "baja",
        confidence: 0.9,
        action: { label: "Ver el clima", open: "weather" },
    },
    {
        title: "Un programa lleva rato usando mucha CPU",
        message: "«Compilador» está al 85 % desde hace 20 minutos. Si ya terminaste con él, ciérralo para que el equipo vaya más ligero.",
        category: "sistema",
        priority: "normal",
        confidence: 0.67,
        action: { label: "Ver el equipo", open: "system" },
    },
];

let testSeq = 0;

/** Un aviso de prueba, como si lo hubiera mandado la IA */
export function testNotification(draft: AiDraft): AiNotification {
    testSeq += 1;
    const category = AI_CATEGORIES.includes(draft.category) ? draft.category : "otro";
    const priority = AI_PRIORITIES.includes(draft.priority) ? draft.priority : "normal";
    const action = draft.action && AI_PLACES.includes(draft.action.open) ? { label: draft.action.label.slice(0, 28) || PLACE_LABEL[draft.action.open], open: draft.action.open } : undefined;
    return {
        id: `test-ai-${Date.now()}-${testSeq}`,
        title: draft.title.slice(0, 90),
        message: draft.message.slice(0, 320),
        category,
        priority,
        model: draft.model?.slice(0, 40) || "prueba",
        confidence: typeof draft.confidence === "number" ? Math.min(1, Math.max(0, draft.confidence)) : undefined,
        action,
        receivedAt: Date.now(),
        test: true,
    };
}

/** Desde Configuración (en el dock): la prueba, con los filtros o sin ellos */
export function showTestAiNotification(draft: AiDraft, force: boolean): AiResult {
    return presentAiNotification(testNotification(draft), force);
}
