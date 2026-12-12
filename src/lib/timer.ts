import { endDnd, startDnd } from "@/lib/dnd";
import { playNotificationSound } from "@/lib/sound";
import { isDndActive } from "@/stores/dnd.store";
import { useSettingsStore } from "@/stores/settings.store";
import { IDLE_TIMER, timerRemaining, useTimerStore, type TimerPhase, type TimerState } from "@/stores/timer.store";
import { TOAST_ID, useToastStore } from "@/stores/toast.store";
import { useWidgetsStore } from "@/stores/widgets.store";

const MIN = 60_000;
const MAX_MS = 12 * 60 * MIN; // un temporizador de más de 12 h es casi seguro un error

export const TIMER_PRESETS_MIN = [5, 10, 15, 25, 45, 60];

const settings = () => useSettingsStore.getState().timer;
const set = (patch: Partial<TimerState>) => useTimerStore.setState(patch);

function phaseMs(phase: TimerPhase) {
    const s = settings();
    if (phase === "focus") return s.focusMin * MIN;
    if (phase === "shortBreak") return s.shortBreakMin * MIN;
    if (phase === "longBreak") return s.longBreakMin * MIN;
    return 0;
}

// ---------------------------------------------------------------------------
// No molestar durante la concentración: solo se toca uno que haya puesto el propio temporizador
// ---------------------------------------------------------------------------

function syncDnd(phase: TimerPhase, endsAt: number) {
    const { ownsDnd } = useTimerStore.getState();
    if (phase === "focus" && settings().dndDuringFocus) {
        if (ownsDnd) startDnd(endsAt - Date.now()); // ajusta la hora de fin (pausa, +5 min)
        else if (!isDndActive()) {
            startDnd(endsAt - Date.now());
            set({ ownsDnd: true });
        }
    } else releaseDnd();
}

function releaseDnd() {
    if (!useTimerStore.getState().ownsDnd) return;
    set({ ownsDnd: false });
    if (isDndActive()) endDnd(); // con el resumen de lo que llegó mientras tanto
}

// ---------------------------------------------------------------------------
// Acciones
// ---------------------------------------------------------------------------

function run(phase: TimerPhase, durationMs: number, pomodoro: boolean) {
    const ms = Math.min(Math.max(durationMs, 1000), MAX_MS);
    const endsAt = Date.now() + ms;
    set({ status: "running", phase, pomodoro, durationMs: ms, endsAt, remainingMs: ms });
    syncDnd(phase, endsAt);
}

/** Temporizador simple de `minutes` minutos */
export function startTimer(minutes: number) {
    set({ completedFocus: 0 });
    run("custom", minutes * MIN, false);
}

/** Empieza (o reinicia) un pomodoro por la concentración */
export function startPomodoro() {
    set({ completedFocus: 0 });
    run("focus", phaseMs("focus"), true);
}

export function pauseTimer() {
    const s = useTimerStore.getState();
    if (s.status !== "running") return;
    set({ status: "paused", remainingMs: timerRemaining(s), endsAt: null });
    releaseDnd(); // en pausa no se está concentrando: que lleguen los avisos
}

export function resumeTimer() {
    const s = useTimerStore.getState();
    if (s.status !== "paused") return;
    const endsAt = Date.now() + s.remainingMs;
    set({ status: "running", endsAt });
    syncDnd(s.phase, endsAt);
}

export function toggleTimer() {
    const s = useTimerStore.getState();
    if (s.status === "running") pauseTimer();
    else if (s.status === "paused") resumeTimer();
    else startPomodoro();
}

/** Suma tiempo a la fase actual (también en pausa) */
export function addTime(ms: number) {
    const s = useTimerStore.getState();
    if (s.status === "idle") return;
    const remaining = Math.min(timerRemaining(s) + ms, MAX_MS);
    const durationMs = Math.max(s.durationMs, remaining);
    if (s.status === "running") {
        const endsAt = Date.now() + remaining;
        set({ endsAt, remainingMs: remaining, durationMs });
        syncDnd(s.phase, endsAt);
    } else set({ remainingMs: remaining, durationMs });
}

export function stopTimer() {
    releaseDnd();
    useTimerStore.setState({ ...IDLE_TIMER });
}

// Fase siguiente del pomodoro: tras una concentración, descanso (largo cada N); tras un descanso, concentración
function nextPhase(phase: TimerPhase, completedFocus: number): TimerPhase {
    if (phase !== "focus") return "focus";
    return completedFocus % Math.max(1, settings().longEvery) === 0 ? "longBreak" : "shortBreak";
}

/** Pasa a la fase siguiente sin esperar (sin aviso ni sonido) */
export function skipPhase() {
    const s = useTimerStore.getState();
    if (!s.pomodoro || s.status === "idle") return;
    const completedFocus = s.phase === "focus" ? s.completedFocus + 1 : s.completedFocus;
    const next = nextPhase(s.phase, completedFocus);
    set({ completedFocus });
    run(next, phaseMs(next), true);
}

const minutesLabel = (ms: number) => `${Math.round(ms / MIN)} min`;

function announce(title: string, message: string) {
    useToastStore.getState().show({
        id: `timer-${Date.now()}`,
        variant: "success",
        title,
        source: "Temporizador",
        message,
        receivedAt: Date.now(),
        origin: "local",
    });
    useWidgetsStore.getState().open(TOAST_ID);
}

/**
 * Llega a cero (lo llama useTimer). Suena, avisa y, en un pomodoro, pasa a la fase siguiente
 * (en marcha o esperando, según "empezar sola"). `quiet`: terminó con el dock cerrado hace rato.
 */
export function completeTimer({ quiet = false } = {}) {
    const s = useTimerStore.getState();
    if (s.status !== "running") return;

    // Primero el No molestar: su resumen queda en la cola, detrás del aviso del temporizador
    releaseDnd();

    if (!s.pomodoro) {
        useTimerStore.setState({ ...IDLE_TIMER });
        if (quiet) return;
        announce("Temporizador terminado", `${minutesLabel(s.durationMs)} completados`);
    } else {
        const completedFocus = s.phase === "focus" ? s.completedFocus + 1 : s.completedFocus;
        const next = nextPhase(s.phase, completedFocus);
        const nextMs = phaseMs(next);
        set({ completedFocus });

        if (settings().autoStart && !quiet) run(next, nextMs, true);
        else set({ status: "paused", phase: next, durationMs: nextMs, remainingMs: nextMs, endsAt: null });

        if (quiet) return;
        const waiting = settings().autoStart ? "" : " · pulsa reanudar";
        if (s.phase === "focus") {
            announce("Sesión de concentración terminada", `${next === "longBreak" ? "Descanso largo" : "Descanso"} de ${minutesLabel(nextMs)}${waiting}`);
        } else {
            announce("Descanso terminado", `A concentrarse: ${minutesLabel(nextMs)}${waiting}`);
        }
    }

    if (settings().sound) void playNotificationSound(useSettingsStore.getState().notifications);
}

/** "18:42" o "1:05:00" (redondea hacia arriba: a 0,4 s del final aún se ve "0:01") */
export function formatClock(ms: number) {
    const total = Math.max(0, Math.ceil(ms / 1000));
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    const s = String(total % 60).padStart(2, "0");
    return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${s}` : `${m}:${s}`;
}
