import { useEffect, useRef, type CSSProperties, type ReactNode } from "react";
import { AnimatePresence, MotionConfig } from "motion/react";
import * as motion from "motion/react-client";
import { Battery, BatteryCharging, BatteryLow, Download, Gamepad2, Headphones, Mic, Music, Pause, Play, Speaker, Video } from "lucide-react";
import { Marquee } from "@/components/Marquee";
import { Equalizer } from "@/components/media/Equalizer";
import { VolumeIcon } from "@/components/media/Volume";
import { useImageColor } from "@/components/notification/accent";
import { TimerRing } from "@/components/timer/TimerRing";
import { useNow } from "@/hooks/useNow";
import { onColor } from "@/lib/color";
import { formatPlayed } from "@/lib/game-mode";
import { formatClock, pauseTimer, resumeTimer } from "@/lib/timer";
import { ACTIVITY_MS, useActivityStore, type Activity } from "@/stores/activity.store";
import { PRIVACY_COLORS } from "@/lib/privacy";
import { useMediaStore } from "@/stores/media.store";
import { useProductivityStore } from "@/stores/productivity.store";
import { useSettingsStore } from "@/stores/settings.store";
import { useThemeStore } from "@/stores/theme.store";
import { PHASE_COLOR, PHASE_LABEL, timerRemaining, useTimerStore } from "@/stores/timer.store";
import { useToastStore } from "@/stores/toast.store";
import { useWidgetsStore } from "@/stores/widgets.store";

// Tras sacar el puntero, lo que le queda antes de irse
const AFTER_HOVER_MS = 1200;

const spring = { type: "spring", duration: 0.5, bounce: 0.35 } as const;

// Nombres de salidas de audio que suelen ser auriculares (el resto se muestra como altavoz)
const HEADPHONES = /auricular|headphone|headset|airpods|buds|bluetooth|hands-?free|manos libres/i;

/**
 * Actividades en vivo: avisos breves del sistema (canción nueva, volumen, salida de audio,
 * cargador) en una isla pequeña arriba en el centro. Solo cuando no hay una notificación a la vista,
 * que siempre tiene prioridad (ver useActivities).
 */
export function ActivityIsland() {
    const activity = useActivityStore((s) => s.current);
    const hide = useActivityStore((s) => s.hide);
    const toastVisible = useToastStore((s) => s.current !== null);
    const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
    // Puntero encima: no se va (tampoco si se actualiza mientras tanto, p. ej. el volumen)
    const hovered = useRef(false);

    const seq = activity?.seq;
    const kind = activity?.kind;

    // Se va sola; cada actualización (p. ej. seguir subiendo el volumen) reinicia la cuenta
    useEffect(() => {
        if (seq === undefined || !kind) {
            hovered.current = false; // se fue: la siguiente empieza sin puntero encima
            return;
        }
        if (hovered.current) return; // la cuenta empieza al sacar el puntero
        timer.current = setTimeout(() => hide(seq), ACTIVITY_MS[kind]);
        return () => clearTimeout(timer.current);
    }, [seq, kind, hide]);

    // Temporizador en marcha (o en pausa): se queda fijo mientras no haya otra cosa que mostrar
    const timerActive = useTimerStore((s) => s.status !== "idle");
    const showTimer = useSettingsStore((s) => s.activities.timer);

    // Una cosa cada vez: notificación (otra isla) > actividad breve > temporizador
    const mode = toastVisible ? null : activity ? "activity" : timerActive && showTimer ? "timer" : null;

    // Se apartó con el puntero encima (llegó una notificación): no habrá mouseleave, así que la
    // cuenta empieza ahora (si no, al volver se quedaba fija)
    useEffect(() => {
        if (mode === "activity" || !hovered.current) return;
        hovered.current = false;
        if (seq === undefined) return;
        timer.current = setTimeout(() => hide(seq), AFTER_HOVER_MS);
    }, [mode, seq, hide]);

    return (
        <MotionConfig reducedMotion="user">
            {/* top-14 (56 px): debajo de la barra de píldoras (8 px de margen + 40 px de alto) con un respiro,
                para no taparlas */}
            <div className="pointer-events-none absolute inset-x-0 top-14 z-20 flex justify-center">
                {/* wait: la que sale termina antes de que entre la otra (no se ven dos a la vez) */}
                <AnimatePresence mode="wait">
                    {mode === "timer" && (
                        <motion.div
                            key="timer"
                            data-interactive
                            role="timer"
                            {...pillMotion}
                            onClick={() => {
                                useProductivityStore.getState().setSection("timer");
                                useWidgetsStore.getState().open("productivity");
                            }}
                            style={{ borderRadius: 999 }}
                            className="pointer-events-auto cursor-pointer overflow-hidden text-white shadow-xl shadow-black/40"
                        >
                            <TimerLive />
                        </motion.div>
                    )}
                    {mode === "activity" && activity && (
                        <motion.div
                            key="activity"
                            data-interactive
                            role="status"
                            {...pillMotion}
                            // Con el puntero encima no se va; al sacarlo, un momento más
                            onMouseEnter={() => {
                                hovered.current = true;
                                clearTimeout(timer.current);
                            }}
                            onMouseLeave={() => {
                                hovered.current = false;
                                clearTimeout(timer.current);
                                const current = activity.seq;
                                timer.current = setTimeout(() => hide(current), AFTER_HOVER_MS);
                            }}
                            onClick={() => {
                                // La canción abre los controles de música; el resumen de una partida
                                // con avisos, las notificaciones; una actualización lista se instala
                                // (el dock se cierra y vuelve a abrirse); el resto solo se aparta
                                if (activity.kind === "song" && useMediaStore.getState().track) useWidgetsStore.getState().open("player");
                                if (activity.kind === "game" && activity.phase === "end" && activity.missed > 0) {
                                    useWidgetsStore.getState().open("notifications");
                                }
                                if (activity.kind === "update") void window.dockApi?.updater?.install();
                                hide();
                            }}
                            style={{ borderRadius: 999 }}
                            className="pointer-events-auto cursor-pointer overflow-hidden text-white shadow-xl shadow-black/40"
                        >
                            <ActivityContent activity={activity} />
                        </motion.div>
                    )}
                </AnimatePresence>
            </div>
        </MotionConfig>
    );
}

const pillMotion = {
    layout: true,
    initial: { opacity: 0, y: -24, scale: 0.7, filter: "blur(8px)" },
    animate: { opacity: 1, y: 0, scale: 1, filter: "blur(0px)" },
    exit: { opacity: 0, y: -16, scale: 0.85, filter: "blur(6px)", transition: { duration: 0.18 } },
    transition: { ...spring, layout: spring },
} as const;

/** Temporizador fijo en la isla: anillo, tiempo restante, fase y pausa/reanudar. */
function TimerLive() {
    const timer = useTimerStore();
    const running = timer.status === "running";
    const now = useNow("second", running);
    const remaining = timerRemaining(timer, now.getTime());
    const color = PHASE_COLOR[timer.phase];

    return (
        <Shell accent={color}>
            <TimerRing size={26} stroke={3} progress={timer.durationMs ? remaining / timer.durationMs : 0} color={color} />
            <div className={`min-w-0 flex-1 leading-tight transition-opacity ${running ? "" : "opacity-60"}`}>
                <p className="truncate text-[10px] uppercase tracking-wide text-white/50">
                    {PHASE_LABEL[timer.phase]}
                    {!running && " · en pausa"}
                </p>
                <p className="text-sm font-semibold tabular-nums">{formatClock(remaining)}</p>
            </div>
            <button
                type="button"
                aria-label={running ? "Pausar el temporizador" : "Reanudar el temporizador"}
                onClick={(e) => {
                    e.stopPropagation(); // no abre la píldora
                    if (running) pauseTimer();
                    else resumeTimer();
                }}
                className="flex size-7 shrink-0 items-center justify-center rounded-full bg-white/10 outline-none transition hover:bg-white/20 focus-visible:ring-2 focus-visible:ring-white/60"
            >
                {running ? <Pause className="size-3.5" fill="currentColor" /> : <Play className="size-3.5" fill="currentColor" />}
            </button>
        </Shell>
    );
}

function Shell({ accent, children }: { accent: string; children: ReactNode }) {
    return (
        <div
            className="flex h-11 min-w-52 max-w-[360px] items-center gap-2.5 rounded-[inherit] border px-3.5 backdrop-blur-xl"
            style={{
                background: `color-mix(in srgb, ${accent} 14%, rgb(9 9 11 / 0.92))`,
                borderColor: `color-mix(in srgb, ${accent} 40%, transparent)`,
            }}
        >
            {children}
        </div>
    );
}

function ActivityContent({ activity }: { activity: Activity }) {
    const themeAccent = useThemeStore((s) => s.pill.accent);

    switch (activity.kind) {
        case "song":
            return <SongActivity activity={activity} fallback={themeAccent} />;
        case "volume":
            return (
                <Shell accent={themeAccent}>
                    <VolumeIcon volume={activity} className="size-4 shrink-0" />
                    <div className="h-1.5 w-36 overflow-hidden rounded-full bg-white/15">
                        <div
                            className="h-full origin-left rounded-full transition-transform duration-150"
                            style={{ background: themeAccent, transform: `scaleX(${activity.muted ? 0 : activity.level / 100})` }}
                        />
                    </div>
                    <span className="w-9 text-right text-xs tabular-nums">{activity.muted ? "Mudo" : `${activity.level}%`}</span>
                </Shell>
            );
        case "audio-device": {
            const Icon = HEADPHONES.test(activity.name) ? Headphones : Speaker;
            return (
                <Shell accent={themeAccent}>
                    <span
                        className="flex size-7 shrink-0 items-center justify-center rounded-full"
                        style={{ background: themeAccent, color: onColor(themeAccent) }}
                    >
                        <Icon className="size-4" />
                    </span>
                    <div className="min-w-0 leading-tight">
                        <p className="text-[10px] uppercase tracking-wide text-white/50">Salida de audio</p>
                        <Marquee text={activity.name} className="max-w-60 text-xs font-medium" />
                    </div>
                </Shell>
            );
        }
        case "privacy": {
            const microphone = activity.device === "microphone";
            const color = microphone ? PRIVACY_COLORS.microphone : PRIVACY_COLORS.camera;
            const Icon = microphone ? Mic : Video;
            return (
                <Shell accent={color}>
                    <span className="flex size-7 shrink-0 items-center justify-center rounded-full" style={{ background: color, color: onColor(color) }}>
                        <Icon className="size-4" />
                    </span>
                    <div className="min-w-0 leading-tight">
                        <p className="text-[10px] uppercase tracking-wide text-white/50">{microphone ? "Micrófono en uso" : "Cámara en uso"}</p>
                        <Marquee text={activity.app} className="max-w-60 text-xs font-medium" />
                    </div>
                </Shell>
            );
        }
        case "game":
            return <GameActivity activity={activity} fallback={themeAccent} />;
        case "update":
            return (
                <Shell accent={themeAccent}>
                    <span
                        className="flex size-7 shrink-0 items-center justify-center rounded-full"
                        style={{ background: themeAccent, color: onColor(themeAccent) }}
                    >
                        <Download className="size-4" />
                    </span>
                    <div className="min-w-0 leading-tight">
                        <p className="text-[10px] uppercase tracking-wide text-white/50">Actualización lista</p>
                        <p className="truncate text-xs font-medium">My Dock {activity.version}</p>
                    </div>
                    <span className="ml-auto shrink-0 rounded-full bg-white/15 px-2.5 py-1 text-[11px] font-medium">Reiniciar</span>
                </Shell>
            );
        case "power": {
            const accent = activity.low ? "#ef4444" : activity.charging ? "#22c55e" : "#a1a1aa";
            const Icon = activity.low ? BatteryLow : activity.charging ? BatteryCharging : Battery;
            const label = activity.low ? "Batería baja" : activity.charging ? "Cargando" : "Sin cargador";
            return (
                <Shell accent={accent}>
                    <Icon className="size-5 shrink-0" style={{ color: accent }} />
                    <span className="text-xs font-medium">{label}</span>
                    {activity.level !== null && (
                        <span className="ml-auto text-xs tabular-nums" style={{ color: accent }}>{activity.level}%</span>
                    )}
                </Shell>
            );
        }
    }
}

/** Modo juego: "Jugando a X" al empezar; al terminar, cuánto se jugó y qué avisos llegaron */
function GameActivity({ activity, fallback }: { activity: Extract<Activity, { kind: "game" }>; fallback: string }) {
    const imageColor = useImageColor(activity.image ?? undefined);
    const accent = imageColor ?? fallback;
    const start = activity.phase === "start";

    let detail: string;
    if (start) detail = activity.dnd ? "Modo juego · No molestar activado" : "Modo juego";
    else if (activity.missed === 0) detail = `Jugaste ${formatPlayed(activity.playedMs)}`;
    else detail = `Jugaste ${formatPlayed(activity.playedMs)} · ${activity.missed === 1 ? "1 aviso" : `${activity.missed} avisos`}`;

    return (
        <Shell accent={accent}>
            {activity.image ? (
                <img src={activity.image} alt="" draggable={false} className="size-7 shrink-0 rounded-md object-cover" />
            ) : (
                <span className="flex size-7 shrink-0 items-center justify-center rounded-md" style={{ background: accent, color: onColor(accent) }}>
                    <Gamepad2 className="size-4" />
                </span>
            )}
            <div className="min-w-0 flex-1 leading-tight">
                <p className="truncate text-[10px] uppercase tracking-wide text-white/50">{detail}</p>
                <Marquee text={activity.name} className="max-w-60 text-xs font-semibold" />
            </div>
        </Shell>
    );
}

function SongActivity({ activity, fallback }: { activity: Extract<Activity, { kind: "song" }>; fallback: string }) {
    const isPlaying = useMediaStore((s) => s.isPlaying);
    const coverColor = useImageColor(activity.cover);
    const accent = coverColor ?? fallback;

    return (
        <Shell accent={accent}>
            {activity.cover ? (
                <img src={activity.cover} alt="" draggable={false} className="size-7 shrink-0 rounded-md object-cover" />
            ) : (
                <span className="flex size-7 shrink-0 items-center justify-center rounded-md bg-white/10">
                    <Music className="size-3.5 text-white/60" />
                </span>
            )}
            <div className="min-w-0 flex-1 leading-tight">
                <Marquee text={activity.title} className="max-w-56 text-xs font-semibold" />
                {activity.artist && <p className="truncate text-[10px] text-white/55">{activity.artist}</p>}
            </div>
            {/* El ecualizador toma el acento de la isla (el color de la portada) */}
            <span style={{ "--pill-accent": accent } as CSSProperties}>
                <Equalizer playing={isPlaying} />
            </span>
        </Shell>
    );
}
