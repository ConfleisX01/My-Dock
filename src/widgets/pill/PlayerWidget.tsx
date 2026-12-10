import { ChevronDown, Music, Pause, Play, SkipBack, SkipForward } from "lucide-react";
import { PlayerPeek } from "./peeks";
import * as motion from "motion/react-client";
import { useState, type MouseEvent, type ReactNode } from "react";
import { useMediaStore } from "@/stores/media.store";
import { PillContainer } from "@/components/PillContainer";
import { useImageColor } from "@/components/notification/accent";
import { Marquee } from "@/components/Marquee";
import { Equalizer } from "@/components/media/Equalizer";
import { PillProgress, TrackProgress } from "@/components/media/TrackProgress";
import { Mixer } from "@/components/media/Mixer";
import { VolumeControl, VolumeHud } from "@/components/media/Volume";
import { useVolumeWheel } from "@/hooks/useVolumeWheel";
import { useSettingsStore } from "@/stores/settings.store";
import { useWidgetsStore } from "@/stores/widgets.store";
import type { MediaCommand } from "@/types/media";

const sendMediaCommand = (command: MediaCommand) => window.dockApi?.mediaCommand(command);

// Contraída, como mucho lo que ocupan 4 píldoras circulares (4 × 40 px + 3 huecos de 8 px): un
// título largo se desplaza en lugar de estirar la píldora. Al contenido le quedan los 184 px menos
// el relleno horizontal de la píldora (px-4) y su borde
const MAX_COLLAPSED_PX = 4 * 40 + 3 * 8;
const COLLAPSED_CONTENT_PX = MAX_COLLAPSED_PX - 2 * 16 - 2;

function Cover({ src, className }: { src?: string; className: string }) {
    if (!src) {
        return (
            <div className={`flex shrink-0 items-center justify-center bg-pill-fg/10 ${className}`}>
                <Music className="size-1/2 text-pill-fg/50" />
            </div>
        );
    }
    
    return (
        // shrink-0 también en el envoltorio: con el ancho limitado debe encogerse el título, no la portada
        <motion.div className="shrink-0">
            <img src={src} alt="" draggable={false} className={`shrink-0 object-cover ${className}`} />
        </motion.div>
    )
}

function ControlButton({
    label, onClick, disabled, primary, children,
}: {
    label: string;
    onClick: () => void;
    disabled?: boolean;
    primary?: boolean;
    children: ReactNode;
}) {
    return (
        <button
            type="button"
            aria-label={label}
            disabled={disabled}
            onClick={(e: MouseEvent) => {
                e.stopPropagation(); // evita que la píldora se cierre
                onClick();
            }}
            className={`flex items-center justify-center rounded-full transition active:scale-90 disabled:opacity-30 ${
                primary
                    ? "size-10 bg-pill-accent text-pill-on-accent shadow-lg shadow-pill-accent/30 hover:brightness-110"
                    : "size-9 text-pill-fg/80 hover:bg-pill-fg/10 hover:text-pill-fg"
            }`}
        >
            {children}
        </button>
    );
}

/** "Volumen por app" plegable al pie de la píldora abierta (solo se piden las sesiones al abrirlo) */
function MixerDisclosure() {
    const [open, setOpen] = useState(false);
    return (
        <div className="flex w-full flex-col gap-2">
            <button
                type="button"
                aria-expanded={open}
                onClick={(e) => {
                    e.stopPropagation();
                    setOpen((v) => !v);
                }}
                className="flex items-center justify-center gap-1 self-center rounded-full px-2 py-0.5 text-[10px] uppercase tracking-wide text-pill-fg/40 outline-none transition hover:bg-pill-fg/10 hover:text-pill-fg/70 focus-visible:ring-2 focus-visible:ring-pill-accent/60"
            >
                Volumen por app
                <ChevronDown className={`size-3 transition-transform ${open ? "rotate-180" : ""}`} />
            </button>
            {open && <Mixer />}
        </div>
    );
}

export function PlayerWidget() {
    const track = useMediaStore((s) => s.track);
    const isPlaying = useMediaStore((s) => s.isPlaying);
    const coverTint = useSettingsStore((s) => s.pills.coverTint);
    // Color de la portada: tiñe la píldora y sustituye al acento del tema (botón de reproducir).
    // Sin portada, o si es casi gris, se queda con los colores del tema
    const tint = useImageColor(coverTint ? track?.coverUrl : undefined);
    const activeId = useWidgetsStore((s) => s.activeId);
    const compactOthers = useSettingsStore((s) => s.pills.compactOthers);
    // La línea de progreso solo cabe en la píldora contraída normal (no en el círculo compacto)
    const showPillProgress = activeId === null || (!compactOthers && activeId !== "player");
    // Rueda sobre la píldora: volumen de Windows (con indicador si está contraída)
    const { onWheel, hud } = useVolumeWheel();
    const isOpen = activeId === "player";

    if (!track) return null;

    return (
        <PillContainer
            id="player"
            peek={<PlayerPeek />}
            label={`Música, ${track.title}${track.artist ? ` de ${track.artist}` : ""}${isPlaying ? "" : " (en pausa)"}`}
            highlight={isPlaying}
            tint={tint}
            overlay={
                <>
                    {showPillProgress && <PillProgress />}
                    {hud && !isOpen && <VolumeHud />}
                </>
            }
            onWheel={onWheel}
            onMiddleClick={() => sendMediaCommand("toggle")}
            compact={<Music className={`w-5 ${tint ? "text-pill-accent" : ""}`} />}
            collapsed={
                <div className="flex items-center gap-2" style={{ maxWidth: COLLAPSED_CONTENT_PX }}>
                    <Cover src={track.coverUrl} className="size-6 rounded-md" />
                    {/* El título se queda con lo que sobra (y se desplaza si no cabe) */}
                    <Marquee text={track.title} className="flex-1 text-xs" />
                    <Equalizer playing={isPlaying} />
                </div>
            }
            expanded={
                <div className="flex w-64 cursor-default flex-col items-center gap-3">
                    <Cover
                        src={track.coverUrl}
                        className={`size-36 rounded-xl ${tint ? "shadow-2xl shadow-pill-accent/40" : ""}`}
                    />

                    <div className="w-full min-w-0 text-center">
                        <Marquee text={track.title} className="text-sm font-semibold" />
                        <p className="truncate text-xs text-pill-fg/60">{track.artist}</p>
                        {track.app && (
                            <p className="mt-0.5 truncate text-[10px] uppercase tracking-wide text-pill-fg/30">
                                {track.app}
                            </p>
                        )}
                    </div>

                    <TrackProgress onSeek={(ms) => sendMediaCommand(`seek ${ms}`)} />
                    <VolumeControl />

                    <div className="flex items-center gap-2">
                        <ControlButton
                            label="Anterior"
                            onClick={() => sendMediaCommand("previous")}
                            disabled={!track.canPrevious}
                        >
                            <SkipBack className="size-4" fill="currentColor" />
                        </ControlButton>

                        <ControlButton
                            primary
                            label={isPlaying ? "Pausar" : "Reproducir"}
                            onClick={() => sendMediaCommand("toggle")}
                        >
                            {isPlaying ? (
                                <Pause className="size-5" fill="currentColor" />
                            ) : (
                                <Play className="size-5" fill="currentColor" />
                            )}
                        </ControlButton>

                        <ControlButton
                            label="Siguiente"
                            onClick={() => sendMediaCommand("next")}
                            disabled={!track.canNext}
                        >
                            <SkipForward className="size-4" fill="currentColor" />
                        </ControlButton>
                    </div>

                    {window.dockApi?.onAudioSessions && <MixerDisclosure />}
                </div>
            }
        />
    );
}