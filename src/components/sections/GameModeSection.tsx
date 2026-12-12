import { BellOff, Gamepad2, Lightbulb, MonitorPlay, Power, ScrollText, X } from "lucide-react";
import { Button, Chip } from "@heroui/react";
import { useNow } from "@/hooks/useNow";
import { formatPlayed } from "@/lib/game-mode";
import { useGameModeStore } from "@/stores/game-mode.store";
import { useHueStore } from "@/stores/hue.store";
import { useSettingsStore } from "@/stores/settings.store";
import { SectionHeader } from "./SectionHeader";
import { SettingsGroup, SettingsRow, SettingsSwitch } from "./SettingsControls";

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
        <SettingsGroup title="Ahora">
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

export function GameModeSection() {
    const s = useSettingsStore((st) => st.gameMode);
    const setGameMode = useSettingsStore((st) => st.setGameMode);
    const hueAvailable = Boolean(window.dockApi?.hue);

    if (!window.dockApi?.gameMode) {
        return (
            <div className="flex flex-col gap-4">
                <SectionHeader title="Modo juego" description="Qué hace el dock mientras juegas" />
                <p className="py-10 text-center text-xs text-pill-fg/40">Disponible en la versión con Tauri</p>
            </div>
        );
    }

    return (
        <div className="flex flex-col gap-4">
            <SectionHeader title="Modo juego" description="Qué hace el dock mientras juegas" />

            <CurrentSession />

            <SettingsGroup title="Detección">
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
            </SettingsGroup>

            <SettingsGroup title="Mientras juegas">
                <SettingsRow label="No molestar" hint="Calla los avisos; al terminar te dice cuántos llegaron" icon={BellOff} isDisabled={!s.enabled}>
                    <SettingsSwitch label="No molestar mientras juegas" isSelected={s.dnd} isDisabled={!s.enabled} onChange={(dnd) => setGameMode({ dnd })} />
                </SettingsRow>
                {hueAvailable && (
                    <>
                        <SettingsRow label="Luz Hue" hint="Escena al empezar; al terminar vuelve a como estaba" icon={Lightbulb} isDisabled={!s.enabled} />
                        {s.enabled && <HueScenePicker />}
                    </>
                )}
            </SettingsGroup>

            <SettingsGroup title="Al terminar">
                <SettingsRow label="Resumen de la partida" hint="Cuánto jugaste y qué avisos llegaron (partidas de más de 2 min)" icon={ScrollText} isDisabled={!s.enabled}>
                    <SettingsSwitch label="Resumen de la partida" isSelected={s.summary} isDisabled={!s.enabled} onChange={(summary) => setGameMode({ summary })} />
                </SettingsRow>
            </SettingsGroup>

            {s.excluded.length > 0 && (
                <SettingsGroup title="No son juegos">
                    {s.excluded.map((e) => (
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
                    ))}
                </SettingsGroup>
            )}
        </div>
    );
}
