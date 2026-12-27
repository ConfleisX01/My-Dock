import { Armchair, BellOff, BellRing, Coffee, Flag, Gamepad2, Gauge, Lightbulb, ListChecks, MonitorPlay, Moon, Power, Repeat, ScrollText, Timer, X } from "lucide-react";
import { Button, Chip } from "@heroui/react";
import { useNow } from "@/hooks/useNow";
import { DND_OPTIONS, dndUntilLabel, endDnd, startDnd } from "@/lib/dnd";
import { formatPlayed } from "@/lib/game-mode";
import { useDndStore } from "@/stores/dnd.store";
import { useGameModeStore } from "@/stores/game-mode.store";
import { useHueStore } from "@/stores/hue.store";
import { useSettingsStore } from "@/stores/settings.store";
import { SettingsGroup, SettingsRow, SettingsSwitch, Segmented } from "./SettingsControls";

/** No molestar: activarlo desde aquí y cómo se comporta (ver lib/dnd.ts). Antes, en Notificaciones */
function DndSettings() {
    const active = useDndStore((s) => s.active);
    const until = useDndStore((s) => s.until);
    const silenced = useDndStore((s) => s.suppressed.length);
    const settings = useSettingsStore((s) => s.notifications);
    const setNotifications = useSettingsStore((s) => s.setNotifications);

    return (
        <SettingsGroup
            title="No molestar"
            from="Notificaciones"
            action={active && <span className="text-[10px] text-violet-400">Activado {dndUntilLabel(until)}</span>}
        >
            <SettingsRow
                label={active ? `Activado${silenced > 0 ? ` · ${silenced} sin avisar` : ""}` : "No molestar"}
                hint="Sin sonido ni isla; las notificaciones se siguen guardando en la lista"
                icon={Moon}
            >
                {active ? (
                    <Button variant="ghost" size="sm" onPress={() => endDnd()} className="h-7 px-2.5 text-xs text-pill-fg/70 hover:text-pill-fg">
                        Desactivar
                    </Button>
                ) : (
                    <div className="flex gap-1">
                        {DND_OPTIONS.map(({ value, label }) => (
                            <Button
                                key={label}
                                variant="ghost"
                                size="sm"
                                onPress={() => startDnd(value)}
                                className="h-7 rounded-full bg-pill-fg/5 px-2.5 text-[11px] font-normal text-pill-fg/80 hover:bg-violet-500/20 hover:text-pill-fg"
                            >
                                {label}
                            </Button>
                        ))}
                    </div>
                )}
            </SettingsRow>
            <SettingsRow label="Dejar pasar las prioritarias" hint="Las apps marcadas con prioridad siguen avisando y sonando" icon={Flag}>
                <SettingsSwitch
                    label="Dejar pasar las prioritarias"
                    isSelected={settings.dndAllowPriority}
                    onChange={(dndAllowPriority) => setNotifications({ dndAllowPriority })}
                />
            </SettingsRow>
            <SettingsRow label="Resumen al terminar" hint="Un aviso con cuántas llegaron y de qué apps" icon={ListChecks}>
                <SettingsSwitch label="Resumen al terminar" isSelected={settings.dndSummary} onChange={(dndSummary) => setNotifications({ dndSummary })} />
            </SettingsRow>
        </SettingsGroup>
    );
}

/** Pomodoro del temporizador (ver lib/timer.ts). Antes, en Widgets */
function PomodoroSettings() {
    const timer = useSettingsStore((s) => s.timer);
    const setTimer = useSettingsStore((s) => s.setTimer);

    return (
        <SettingsGroup title="Pomodoro" from="Widgets">
            <SettingsRow label="Concentración" hint="Minutos de cada sesión" icon={Timer}>
                <Segmented<number>
                    label="Minutos de concentración"
                    value={timer.focusMin}
                    onChange={(focusMin) => setTimer({ focusMin })}
                    options={[15, 25, 30, 45, 50].map((m) => ({ value: m, label: `${m}` }))}
                />
            </SettingsRow>
            <SettingsRow label="Descanso" hint="Minutos, tras cada sesión" icon={Coffee}>
                <Segmented<number>
                    label="Minutos de descanso"
                    value={timer.shortBreakMin}
                    onChange={(shortBreakMin) => setTimer({ shortBreakMin })}
                    options={[3, 5, 10].map((m) => ({ value: m, label: `${m}` }))}
                />
            </SettingsRow>
            <SettingsRow label="Descanso largo" hint={`Minutos, cada ${timer.longEvery} sesiones`} icon={Armchair}>
                <Segmented<number>
                    label="Minutos de descanso largo"
                    value={timer.longBreakMin}
                    onChange={(longBreakMin) => setTimer({ longBreakMin })}
                    options={[10, 15, 20, 30].map((m) => ({ value: m, label: `${m}` }))}
                />
                <Segmented<number>
                    label="Sesiones antes del descanso largo"
                    value={timer.longEvery}
                    onChange={(longEvery) => setTimer({ longEvery })}
                    options={[2, 3, 4, 5].map((n) => ({ value: n, label: `×${n}` }))}
                />
            </SettingsRow>
            <SettingsRow label="Empezar sola la siguiente fase" hint="Si no, espera a que pulses reanudar" icon={Repeat}>
                <SettingsSwitch label="Empezar sola la siguiente fase" isSelected={timer.autoStart} onChange={(autoStart) => setTimer({ autoStart })} />
            </SettingsRow>
            <SettingsRow label="No molestar al concentrarte" hint="Se quita al terminar (o al pausar) con el resumen" icon={Moon}>
                <SettingsSwitch label="No molestar al concentrarte" isSelected={timer.dndDuringFocus} onChange={(dndDuringFocus) => setTimer({ dndDuringFocus })} />
            </SettingsRow>
            <SettingsRow label="Sonido al terminar" hint="El tono de las notificaciones" icon={BellRing}>
                <SettingsSwitch label="Sonido al terminar" isSelected={timer.sound} onChange={(sound) => setTimer({ sound })} />
            </SettingsRow>
        </SettingsGroup>
    );
}

/** Escena de la luz al empezar a jugar: "Sin cambios" o una del catálogo del foco */
function HueScenePicker() {
    const hueScene = useSettingsStore((s) => s.gameMode.hueScene);
    const setGameMode = useSettingsStore((s) => s.setGameMode);
    const catalog = useHueStore((s) => s.catalog);
    const scenes = catalog?.scenes ?? [];

    const options = [{ key: null as string | null, name: "Sin cambios", color: null as string | null }, ...scenes.map((s) => ({ key: s.key, name: s.name, color: s.color }))];
    // La elegida puede no estar en el catálogo (luz desconectada ahora o escena borrada)
    const missing = hueScene !== null && !scenes.some((s) => s.key === hueScene);

    return (
        <div className="flex flex-wrap gap-1.5 px-3 pb-3">
            {options.map((o) => {
                const selected = o.key === hueScene;
                return (
                    <Button
                        key={o.key ?? "none"}
                        size="sm"
                        variant={selected ? "secondary" : "ghost"}
                        aria-pressed={selected}
                        onPress={() => setGameMode({ hueScene: o.key })}
                        className="h-7 gap-1.5 px-2.5 text-[11px]"
                    >
                        {o.color && <span className="size-2.5 rounded-full" style={{ background: o.color }} />}
                        {o.name}
                    </Button>
                );
            })}
            {missing && (
                <Chip size="sm" variant="soft" color="warning">
                    {scenes.length === 0 ? "Escena elegida (conecta la luz para verla)" : "La escena elegida ya no existe"}
                </Chip>
            )}
        </div>
    );
}

/** Partida en curso, con la opción de marcarla como "no es un juego" */
function CurrentSession() {
    const session = useGameModeStore((s) => s.session);
    const excluded = useSettingsStore((s) => s.gameMode.excluded);
    const setGameMode = useSettingsStore((s) => s.setGameMode);
    const now = useNow("minute", session !== null);
    if (!session) return null;

    return (
        <SettingsGroup title="Jugando ahora">
            <SettingsRow label={session.game.name} hint={`Jugando desde hace ${formatPlayed(now.getTime() - session.startedAt)}`} icon={Gamepad2}>
                <Button
                    size="sm"
                    variant="ghost"
                    onPress={() => setGameMode({ excluded: [...excluded, { id: session.game.id, name: session.game.name }] })}
                    className="h-7 px-3 text-xs"
                >
                    No es un juego
                </Button>
            </SettingsRow>
        </SettingsGroup>
    );
}

/** Qué hace el dock mientras juegas (antes, su propia sección) */
function GameModeSettings() {
    const s = useSettingsStore((st) => st.gameMode);
    const setGameMode = useSettingsStore((st) => st.setGameMode);
    const hueAvailable = Boolean(window.dockApi?.hue);

    if (!window.dockApi?.gameMode) {
        return (
            <SettingsGroup title="Modo juego">
                <SettingsRow label="Modo juego" hint="Disponible en la versión con Tauri" icon={Gamepad2} isDisabled />
            </SettingsGroup>
        );
    }

    return (
        <>
            <CurrentSession />

            <SettingsGroup title="Modo juego">
                <SettingsRow label="Modo juego" hint="Al jugar a un juego de Steam, Epic o GOG; termina al cerrarlo" icon={Power}>
                    <SettingsSwitch label="Modo juego" isSelected={s.enabled} onChange={(enabled) => setGameMode({ enabled })} />
                </SettingsRow>
                <SettingsRow
                    label="Otras apps en pantalla completa"
                    hint="También cuentan como juego (salvo navegadores, vídeo y presentaciones)"
                    icon={MonitorPlay}
                    isDisabled={!s.enabled}
                >
                    <SettingsSwitch
                        label="Otras apps en pantalla completa"
                        isSelected={s.fullscreen}
                        isDisabled={!s.enabled}
                        onChange={(fullscreen) => setGameMode({ fullscreen })}
                    />
                </SettingsRow>
                <SettingsRow label="No molestar mientras juegas" hint="Calla los avisos; al terminar te dice cuántos llegaron" icon={BellOff} isDisabled={!s.enabled}>
                    <SettingsSwitch label="No molestar mientras juegas" isSelected={s.dnd} isDisabled={!s.enabled} onChange={(dnd) => setGameMode({ dnd })} />
                </SettingsRow>
                {hueAvailable && (
                    <div>
                        <SettingsRow label="Luz Hue" hint="Escena al empezar; al terminar vuelve a como estaba" icon={Lightbulb} isDisabled={!s.enabled} />
                        {s.enabled && <HueScenePicker />}
                    </div>
                )}
                <SettingsRow label="Resumen de la partida" hint="Cuánto jugaste y qué avisos llegaron (partidas de más de 2 min)" icon={ScrollText} isDisabled={!s.enabled}>
                    <SettingsSwitch label="Resumen de la partida" isSelected={s.summary} isDisabled={!s.enabled} onChange={(summary) => setGameMode({ summary })} />
                </SettingsRow>
                <SettingsRow
                    label="Píldoras fluidas mientras juegas"
                    hint="Windows le da preferencia al juego en la CPU y la GPU; el dock pide más durante la partida"
                    icon={Gauge}
                    isDisabled={!s.enabled}
                >
                    <SettingsSwitch label="Píldoras fluidas mientras juegas" isSelected={s.boost} isDisabled={!s.enabled} onChange={(boost) => setGameMode({ boost })} />
                </SettingsRow>
            </SettingsGroup>

            <SettingsGroup title="No son juegos">
                {s.excluded.length === 0 ? (
                    <SettingsRow label="Ninguna app marcada" hint="Las que quites del modo juego aparecen aquí para volver a contarlas" icon={Gamepad2} />
                ) : (
                    s.excluded.map((e) => (
                        <SettingsRow key={e.id} label={e.name} hint="No activa el modo juego" icon={Gamepad2}>
                            <Button
                                isIconOnly
                                size="sm"
                                variant="ghost"
                                aria-label={`Volver a contar ${e.name} como juego`}
                                onPress={() => setGameMode({ excluded: s.excluded.filter((x) => x.id !== e.id) })}
                                className="size-7 min-w-0"
                            >
                                <X className="size-3.5" />
                            </Button>
                        </SettingsRow>
                    ))
                )}
            </SettingsGroup>
        </>
    );
}

/** Concentración: No molestar, Pomodoro y Modo juego en un solo lugar */
export function FocusSection() {
    return (
        <div className="flex flex-col gap-5">
            <DndSettings />
            <PomodoroSettings />
            <GameModeSettings />
        </div>
    );
}
