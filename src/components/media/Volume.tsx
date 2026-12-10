import { useEffect, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";
import { Volume, Volume1, Volume2, VolumeX } from "lucide-react";
import { useMediaStore } from "@/stores/media.store";
import type { MediaCommand, MediaVolume } from "@/types/media";

const send = (command: MediaCommand) => window.dockApi?.mediaCommand(command);

const clamp = (n: number) => Math.min(100, Math.max(0, Math.round(n)));

export function VolumeIcon({ volume, className }: { volume: MediaVolume | null; className: string }) {
    if (!volume || volume.muted || volume.level === 0) return <VolumeX className={className} />;
    if (volume.level < 34) return <Volume className={className} />;
    if (volume.level < 67) return <Volume1 className={className} />;
    return <Volume2 className={className} />;
}

/** Indicador sobre la píldora contraída mientras se gira la rueda. */
export function VolumeHud() {
    const volume = useMediaStore((s) => s.volume);
    const level = volume?.muted ? 0 : volume?.level ?? 0;

    return (
        <div
            role="status"
            aria-label={volume ? `Volumen ${volume.muted ? "silenciado" : `${volume.level} %`}` : "Volumen"}
            className="pointer-events-none absolute inset-0 flex items-center gap-2 rounded-[inherit] bg-(--pill-bg) px-4 backdrop-blur-md"
        >
            <VolumeIcon volume={volume} className="size-4 shrink-0" />
            <div className="h-1 min-w-12 flex-1 overflow-hidden rounded-full bg-pill-fg/15">
                <div className="h-full origin-left rounded-full bg-pill-accent transition-transform duration-150" style={{ transform: `scaleX(${level / 100})` }} />
            </div>
            <span className="w-8 shrink-0 text-right text-[11px] tabular-nums">{volume ? `${level}%` : "--"}</span>
        </div>
    );
}

/** Barra de nivel 0-100: clic para fijarlo, flechas de 5 en 5. `level` ya tiene en cuenta el silencio. */
export function LevelBar({ level, muted, label, onChange }: {
    level: number;
    muted: boolean;
    label: string;
    onChange: (level: number) => void;
}) {
    const onClick = (e: MouseEvent<HTMLDivElement>) => {
        e.stopPropagation();
        const rect = e.currentTarget.getBoundingClientRect();
        onChange(clamp(((e.clientX - rect.left) / rect.width) * 100));
    };

    const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
        const step = e.key === "ArrowRight" || e.key === "ArrowUp" ? 5 : e.key === "ArrowLeft" || e.key === "ArrowDown" ? -5 : 0;
        if (!step) return;
        e.preventDefault();
        onChange(clamp(level + step));
    };

    return (
        <div
            role="slider"
            tabIndex={0}
            aria-label={label}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={level}
            aria-valuetext={muted ? "Silenciado" : `${level} %`}
            onClick={onClick}
            onKeyDown={onKeyDown}
            className="group flex h-3 flex-1 cursor-pointer items-center rounded-full outline-none focus-visible:ring-2 focus-visible:ring-pill-accent/60"
        >
            <div className="h-1 w-full overflow-hidden rounded-full bg-pill-fg/15 transition-[height] group-hover:h-1.5">
                <div className="h-full origin-left rounded-full bg-pill-fg/70 transition-transform duration-150" style={{ transform: `scaleX(${level / 100})` }} />
            </div>
        </div>
    );
}

/** Botón redondo de silencio con el icono del nivel */
export function MuteButton({ volume, label, onPress, children }: {
    volume: MediaVolume | null;
    label?: string;
    onPress: () => void;
    children?: ReactNode;
}) {
    return (
        <button
            type="button"
            aria-label={label ?? (volume?.muted ? "Quitar silencio" : "Silenciar")}
            aria-pressed={volume?.muted ?? false}
            onClick={(e) => {
                e.stopPropagation();
                onPress();
            }}
            className="flex size-7 shrink-0 items-center justify-center rounded-full text-pill-fg/70 outline-none transition hover:bg-pill-fg/10 hover:text-pill-fg focus-visible:ring-2 focus-visible:ring-pill-accent/60"
        >
            {children ?? <VolumeIcon volume={volume} className="size-4" />}
        </button>
    );
}

/** Volumen en la píldora abierta: botón de silencio y barra (clic, flechas o rueda). */
export function VolumeControl() {
    const volume = useMediaStore((s) => s.volume);
    const level = volume?.muted ? 0 : volume?.level ?? 0;

    // El volumen se puede haber cambiado desde Windows: se lee al abrir la píldora
    useEffect(() => send("volume-get"), []);

    const setLevel = (target: number) => {
        useMediaStore.getState().setVolume({ level: target, muted: false });
        send(`volume-set ${target}`);
    };

    return (
        <div className="flex w-full items-center gap-2">
            <MuteButton
                volume={volume}
                onPress={() => {
                    if (volume) useMediaStore.getState().setVolume({ ...volume, muted: !volume.muted });
                    send("mute");
                }}
            />
            <LevelBar level={level} muted={volume?.muted ?? false} label="Volumen" onChange={setLevel} />
            <span className="w-8 shrink-0 text-right text-[10px] tabular-nums text-pill-fg/45">{volume ? `${level}%` : "--"}</span>
        </div>
    );
}
