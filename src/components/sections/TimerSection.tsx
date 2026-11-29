import { Pause, Play, RotateCcw, SkipForward, Square, Timer } from "lucide-react";
import { Button } from "@heroui/react";
import { TimerRing } from "@/components/timer/TimerRing";
import { useNow } from "@/hooks/useNow";
import { onColor } from "@/lib/color";
import {
    addTime, formatClock, pauseTimer, resumeTimer, skipPhase, startPomodoro, startTimer, stopTimer, TIMER_PRESETS_MIN,
} from "@/lib/timer";
import { useSettingsStore } from "@/stores/settings.store";
import { PHASE_COLOR, PHASE_LABEL, timerRemaining, useTimerStore } from "@/stores/timer.store";
import { SectionHeader } from "./SectionHeader";

const MIN = 60_000;

// Botón secundario con los colores del tema de la píldora
const secondary = "h-8 gap-1.5 rounded-full bg-pill-fg/5 px-3 text-xs font-normal text-pill-fg/80 hover:bg-pill-fg/10 hover:text-pill-fg";

/** Temporizador y pomodoro (lib/timer.ts). Mientras corre, también se ve fijo en la isla central. */
export function TimerSection() {
    const timer = useTimerStore();
    const settings = useSettingsStore((s) => s.timer);
    const running = timer.status === "running";
    const idle = timer.status === "idle";
    // Un render por segundo solo mientras corre (en pausa el tiempo no cambia)
    const now = useNow("second", running);

    const remaining = timerRemaining(timer, now.getTime());
    const progress = idle || !timer.durationMs ? 1 : remaining / timer.durationMs;
    const color = PHASE_COLOR[idle ? "focus" : timer.phase];

    return (
        // Evita que los clics dentro de la sección cierren la píldora
        <div className="flex cursor-default flex-col gap-3" onClick={(e) => e.stopPropagation()}>
            <SectionHeader
                title="Temporizador"
                description={
                    idle ? "Elige una duración o empieza un pomodoro" : `${PHASE_LABEL[timer.phase]}${timer.status === "paused" ? " · en pausa" : ""}`
                }
            />

            <div className="flex items-center gap-4">
                <TimerRing size={112} stroke={8} progress={progress} color={color}>
                    <span className="text-2xl font-semibold tabular-nums">{idle ? formatClock(settings.focusMin * MIN) : formatClock(remaining)}</span>
                    <span className="text-[10px] text-pill-fg/50">
                        {idle ? "pomodoro" : `de ${formatClock(timer.durationMs)}`}
                    </span>
                </TimerRing>

                <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                    {idle ? (
                        <Button
                            size="sm"
                            onPress={startPomodoro}
                            className="h-9 gap-1.5 rounded-full text-xs font-semibold"
                            style={{ background: color, color: onColor(color) }}
                        >
                            <Timer className="size-3.5" />
                            Pomodoro · {settings.focusMin} min
                        </Button>
                    ) : (
                        <Button
                            size="sm"
                            onPress={running ? pauseTimer : resumeTimer}
                            className="h-9 gap-1.5 rounded-full text-xs font-semibold"
                            style={{ background: color, color: onColor(color) }}
                        >
                            {running ? <Pause className="size-3.5" fill="currentColor" /> : <Play className="size-3.5" fill="currentColor" />}
                            {running ? "Pausar" : "Reanudar"}
                        </Button>
                    )}

                    {!idle && (
                        <div className="flex gap-1.5">
                            <Button variant="ghost" size="sm" onPress={() => addTime(MIN)} className={`${secondary} flex-1`}>
                                +1 min
                            </Button>
                            <Button variant="ghost" size="sm" onPress={() => addTime(5 * MIN)} className={`${secondary} flex-1`}>
                                +5 min
                            </Button>
                        </div>
                    )}

                    {!idle && (
                        <div className="flex gap-1.5">
                            {timer.pomodoro && (
                                <Button variant="ghost" size="sm" onPress={skipPhase} className={`${secondary} flex-1`}>
                                    <SkipForward className="size-3.5" />
                                    Saltar
                                </Button>
                            )}
                            <Button variant="ghost" size="sm" onPress={stopTimer} className={`${secondary} flex-1 hover:text-red-400`}>
                                <Square className="size-3" fill="currentColor" />
                                Detener
                            </Button>
                        </div>
                    )}
                </div>
            </div>

            {/* Ciclo del pomodoro: un punto por sesión de concentración hasta el descanso largo */}
            {timer.pomodoro && !idle && (
                <div className="flex items-center justify-center gap-1.5" aria-label={`Sesión ${(timer.completedFocus % settings.longEvery) + 1} de ${settings.longEvery}`}>
                    {Array.from({ length: settings.longEvery }, (_, i) => {
                        const done = i < timer.completedFocus % settings.longEvery;
                        const current = i === timer.completedFocus % settings.longEvery && timer.phase === "focus";
                        return (
                            <span
                                key={i}
                                className={`size-2 rounded-full transition-colors ${done ? "" : current ? "ring-2 ring-inset" : "bg-pill-fg/15"}`}
                                style={done ? { background: PHASE_COLOR.focus } : current ? { color: PHASE_COLOR.focus, boxShadow: `inset 0 0 0 2px ${PHASE_COLOR.focus}` } : undefined}
                            />
                        );
                    })}
                </div>
            )}

            {/* Duraciones rápidas (temporizador simple) */}
            <div className="flex flex-col gap-1.5">
                <p className="px-0.5 text-[10px] uppercase tracking-wide text-pill-fg/40">{idle ? "Temporizador" : "Empezar otro"}</p>
                <div className="grid grid-cols-6 gap-1">
                    {TIMER_PRESETS_MIN.map((minutes) => (
                        <Button
                            key={minutes}
                            variant="ghost"
                            size="sm"
                            onPress={() => startTimer(minutes)}
                            aria-label={`Temporizador de ${minutes} minutos`}
                            className="h-7 min-w-0 rounded-lg bg-pill-fg/5 px-0 text-[11px] font-normal tabular-nums text-pill-fg/75 hover:bg-pill-fg/10 hover:text-pill-fg"
                        >
                            {minutes}′
                        </Button>
                    ))}
                </div>
                {!idle && timer.pomodoro && (
                    <Button variant="ghost" size="sm" onPress={startPomodoro} className={`${secondary} self-start`}>
                        <RotateCcw className="size-3" />
                        Reiniciar pomodoro
                    </Button>
                )}
            </div>
        </div>
    );
}
