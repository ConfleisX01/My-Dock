import { useDndStore } from "@/stores/dnd.store";
import { useNotificationStore } from "@/stores/notification.store";
import { useSettingsStore } from "@/stores/settings.store";
import { TOAST_ID, useToastStore } from "@/stores/toast.store";
import { useWidgetsStore } from "@/stores/widgets.store";

const MAX_SUPPRESSED = 200;

export type DndDuration = number | "tomorrow" | "forever";

export const DND_OPTIONS: { value: DndDuration; label: string }[] = [
    { value: 30 * 60_000, label: "30 min" },
    { value: 60 * 60_000, label: "1 h" },
    { value: 2 * 60 * 60_000, label: "2 h" },
    { value: "tomorrow", label: "Hasta mañana" },
    { value: "forever", label: "Siempre" },
];

// "Hasta mañana" = a las 8:00 (de hoy si aún no han llegado, p. ej. activado de madrugada)
function nextMorning(now = new Date()) {
    const morning = new Date(now);
    morning.setHours(8, 0, 0, 0);
    if (morning <= now) morning.setDate(morning.getDate() + 1);
    return morning.getTime();
}

/** Activa No molestar. Volver a activarlo cambia la duración y conserva los avisos ya callados. */
export function startDnd(duration: DndDuration) {
    const until = duration === "forever" ? null : duration === "tomorrow" ? nextMorning() : Date.now() + duration;
    useDndStore.setState({ active: true, until });
}

/** Lo llama useIncomingNotifications con cada aviso que no se anuncia por No molestar. */
export function recordSuppressed(id: string) {
    useDndStore.setState((s) => ({
        suppressed: s.suppressed.includes(id) ? s.suppressed : [id, ...s.suppressed].slice(0, MAX_SUPPRESSED),
    }));
}

const timeFormat = new Intl.DateTimeFormat("es-MX", { hour: "numeric", minute: "2-digit" });
const dayFormat = new Intl.DateTimeFormat("es-MX", { weekday: "short", hour: "numeric", minute: "2-digit" });

/** "hasta las 15:30" · "hasta mañana 8:00" · "hasta que lo desactives" */
export function dndUntilLabel(until: number | null, now = Date.now()) {
    if (until === null) return "hasta que lo desactives";
    const date = new Date(until);
    const today = new Date(now).toDateString() === date.toDateString();
    const tomorrow = new Date(now + 86_400_000).toDateString() === date.toDateString();
    if (today) return `hasta las ${timeFormat.format(date)}`;
    if (tomorrow) return `hasta mañana ${timeFormat.format(date)}`;
    return `hasta el ${dayFormat.format(date)}`;
}

/**
 * Termina No molestar (a mano o al caducar) y, si está activado el resumen, muestra en la isla
 * cuántos avisos llegaron mientras tanto. `summary: false` al arrancar con uno caducado hace
 * tiempo: un resumen de algo de ayer al abrir el dock confundiría.
 */
export function endDnd({ summary = true } = {}) {
    const { suppressed } = useDndStore.getState();
    useDndStore.setState({ active: false, until: null, suppressed: [] });

    if (!summary || !useSettingsStore.getState().notifications.dndSummary) return;
    // Solo los que siguen en el historial (pudieron descartarse, p. ej. desde Windows)
    const missed = useNotificationStore.getState().notifications.filter((n) => suppressed.includes(n.id));
    if (missed.length === 0) return;

    const sources = [...new Set(missed.map((n) => n.source ?? "Sistema"))];
    const shown = sources.slice(0, 3);
    const rest = sources.length - shown.length;
    const message = shown.join(", ") + (rest > 0 ? ` y ${rest} más` : "");

    useToastStore.getState().show({
        // Aviso sintético: no está en el historial, así que "Descartar" no borra nada
        id: `dnd-summary-${Date.now()}`,
        variant: "info",
        title: missed.length === 1 ? "1 notificación mientras estabas en No molestar" : `${missed.length} notificaciones mientras estabas en No molestar`,
        source: "No molestar",
        message,
        receivedAt: Date.now(),
        origin: "local",
    });
    useWidgetsStore.getState().open(TOAST_ID);
}

export function toggleDnd() {
    if (useDndStore.getState().active) endDnd();
    else startDnd("forever");
}
