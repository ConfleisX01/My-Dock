import { useLayoutEffect, useRef, type KeyboardEvent, type MouseEvent } from "react";
import { useNow } from "@/hooks/useNow";
import { currentPosition, useMediaStore } from "@/stores/media.store";
import type { MediaTimeline } from "@/types/media";

/**
 * Relleno de la barra de progreso. Avanza con la Web Animations API desde la posición actual
 * hasta el final de la pista: la compone la GPU y no hay render de React ni cambios en el DOM
 * en cada fotograma. Solo se recalcula cuando llega una línea de tiempo nueva o se pausa.
 */
function ProgressFill({ timeline, isPlaying, className }: {
    timeline: MediaTimeline;
    isPlaying: boolean;
    className: string;
}) {
    const ref = useRef<HTMLDivElement>(null);

    useLayoutEffect(() => {
        const el = ref.current;
        if (!el) return;

        const position = currentPosition(timeline, isPlaying);
        const from = `scaleX(${position / timeline.durationMs})`;
        el.style.transform = from; // estado de reposo (en pausa, o al cancelar la animación)

        const remaining = (timeline.durationMs - position) / timeline.rate;
        if (!isPlaying || remaining <= 0) return;

        const animation = el.animate([{ transform: from }, { transform: "scaleX(1)" }], {
            duration: remaining,
            easing: "linear",
            fill: "forwards",
        });
        return () => animation.cancel();
    }, [timeline, isPlaying]);

    return <div ref={ref} className={`h-full origin-left rounded-full bg-pill-accent ${className}`} />;
}

/** Línea fina en el borde inferior de la píldora contraída. */
export function PillProgress() {
    const timeline = useMediaStore((s) => s.timeline);
    const isPlaying = useMediaStore((s) => s.isPlaying);
    if (!timeline) return null;

    return (
        <div aria-hidden className="pointer-events-none absolute inset-x-5 bottom-[3px] h-[2px] overflow-hidden rounded-full bg-pill-fg/10">
            <ProgressFill timeline={timeline} isPlaying={isPlaying} className="opacity-90" />
        </div>
    );
}

const KEY_STEP_MS = 5000; // flechas izquierda/derecha

function formatTime(ms: number) {
    const total = Math.max(0, Math.floor(ms / 1000));
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    const s = String(total % 60).padStart(2, "0");
    return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${s}` : `${m}:${s}`;
}

/** Barra con tiempos para la píldora abierta; si la app lo permite, un clic salta a esa posición. */
export function TrackProgress({ onSeek }: { onSeek: (ms: number) => void }) {
    const timeline = useMediaStore((s) => s.timeline);
    const isPlaying = useMediaStore((s) => s.isPlaying);
    const setTimeline = useMediaStore((s) => s.setTimeline);
    // Solo para el texto de los tiempos: un render por segundo mientras suena y está abierta
    const now = useNow("second", isPlaying);

    if (!timeline) return null;

    const position = currentPosition(timeline, isPlaying, now.getTime());

    const seekTo = (ms: number) => {
        const target = Math.round(Math.min(Math.max(ms, 0), timeline.durationMs));
        // Salto inmediato en la UI; la app confirmará con su propia línea de tiempo
        setTimeline({ ...timeline, positionMs: target, updatedAt: Date.now() });
        onSeek(target);
    };

    const onClick = (e: MouseEvent<HTMLDivElement>) => {
        e.stopPropagation();
        if (!timeline.canSeek) return;
        const rect = e.currentTarget.getBoundingClientRect();
        seekTo(((e.clientX - rect.left) / rect.width) * timeline.durationMs);
    };

    const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
        const step = e.key === "ArrowRight" ? KEY_STEP_MS : e.key === "ArrowLeft" ? -KEY_STEP_MS : 0;
        if (!step || !timeline.canSeek) return;
        e.preventDefault();
        seekTo(position + step);
    };

    return (
        <div className="flex w-full flex-col gap-1">
            <div
                role={timeline.canSeek ? "slider" : undefined}
                aria-label="Posición de la canción"
                aria-valuemin={0}
                aria-valuemax={Math.round(timeline.durationMs / 1000)}
                aria-valuenow={Math.round(position / 1000)}
                aria-valuetext={`${formatTime(position)} de ${formatTime(timeline.durationMs)}`}
                tabIndex={timeline.canSeek ? 0 : undefined}
                onClick={onClick}
                onKeyDown={onKeyDown}
                className={`group flex h-3 items-center rounded-full outline-none focus-visible:ring-2 focus-visible:ring-pill-accent/60 ${timeline.canSeek ? "cursor-pointer" : "cursor-default"}`}
            >
                <div
                    className={`h-1 w-full overflow-hidden rounded-full bg-pill-fg/15 transition-[height] ${
                        timeline.canSeek ? "group-hover:h-1.5" : ""
                    }`}
                >
                    <ProgressFill timeline={timeline} isPlaying={isPlaying} className="" />
                </div>
            </div>
            <div className="flex justify-between text-[10px] tabular-nums text-pill-fg/45">
                <span>{formatTime(position)}</span>
                <span>-{formatTime(timeline.durationMs - position)}</span>
            </div>
        </div>
    );
}
