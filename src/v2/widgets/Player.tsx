"use client";

import { Music, Pause, Play, SkipBack, SkipForward } from "lucide-react";
import * as motion from "motion/react-client";
import type { MouseEvent, ReactNode } from "react";
import { useDockStore } from "@/features/dock/store/dock.store";
import PillContainer from "../components/Pill";

type MediaCommand = "previous" | "next" | "toggle"; // ajusta a lo que espera tu windows-media.cjs

const send = (command: MediaCommand) => window.dockApi?.mediaCommand(command);

function Cover({ src, className }: { src?: string; className: string }) {
    if (!src) {
        return (
            <div className={`flex shrink-0 items-center justify-center bg-white/10 ${className}`}>
                <Music className="size-1/2 text-white/50" />
            </div>
        );
    }
    
    return (
        <motion.div>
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
                    ? "size-10 bg-white text-black hover:bg-white/90"
                    : "size-9 text-white/80 hover:bg-white/10 hover:text-white"
            }`}
        >
            {children}
        </button>
    );
}

export default function PlayerWidget() {
    const track = useDockStore((s) => s.track);
    const isPlaying = useDockStore((s) => s.isPlaying);

    if (!track) return null;

    return (
        <PillContainer
            id="player"
            autoCloseMs={8000}
            className={isPlaying ? "bg-white/10 border-white/20" : "bg-black/20"}
            compact={<Music className="w-5" />}
            collapsed={
                <div className="flex items-center gap-2">
                    <Cover src={track.coverUrl} className="size-6 rounded-md" />
                    <span className="truncate text-xs">{track.title}</span>
                </div>
            }
            expanded={
                <div className="flex w-64 cursor-default flex-col items-center gap-3">
                    <Cover src={track.coverUrl} className="size-36 rounded-xl" />

                    <div className="w-full min-w-0 text-center">
                        <p className="truncate text-sm font-semibold">{track.title}</p>
                        <p className="truncate text-xs text-white/60">{track.artist}</p>
                        {track.app && (
                            <p className="mt-0.5 truncate text-[10px] uppercase tracking-wide text-white/30">
                                {track.app}
                            </p>
                        )}
                    </div>

                    <div className="flex items-center gap-2">
                        <ControlButton
                            label="Anterior"
                            onClick={() => send("previous")}
                            disabled={!track.canPrevious}
                        >
                            <SkipBack className="size-4" fill="currentColor" />
                        </ControlButton>

                        <ControlButton
                            primary
                            label={isPlaying ? "Pausar" : "Reproducir"}
                            onClick={() => send("toggle")}
                        >
                            {isPlaying ? (
                                <Pause className="size-5" fill="currentColor" />
                            ) : (
                                <Play className="size-5" fill="currentColor" />
                            )}
                        </ControlButton>

                        <ControlButton
                            label="Siguiente"
                            onClick={() => send("next")}
                            disabled={!track.canNext}
                        >
                            <SkipForward className="size-4" fill="currentColor" />
                        </ControlButton>
                    </div>
                </div>
            }
        />
    );
}