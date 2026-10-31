import { AnimatePresence, motion, useReducedMotion, type Transition } from "motion/react";
import { Music2, Pause, Play, SkipBack, SkipForward } from "lucide-react";

import type { MediaTrack } from "../types";

const EASE: Transition = { duration: 0.25, ease: [0.22, 1, 0.36, 1] };

interface MediaPlayerWidgetProps {
    track: MediaTrack | null;
    isPlaying?: boolean;
    onPrevious?: () => void;
    onPlayPause?: () => void;
    onNext?: () => void;
}

function Equalizer() {
    const reduceMotion = useReducedMotion();

    return (
        <div
            aria-hidden="true"
            className="absolute inset-x-0 bottom-0 flex h-6 items-end justify-center gap-0.5 bg-gradient-to-t from-black/55 to-transparent pb-1"
        >
            {[0, 0.15, 0.3, 0.45].map((delay) => (
                <motion.span
                    key={delay}
                    className="h-3 w-0.5 origin-bottom rounded-full bg-white"
                    animate={reduceMotion ? { scaleY: 0.6 } : { scaleY: [0.3, 1, 0.3] }}
                    transition={
                        reduceMotion ? undefined : { duration: 0.9, repeat: Infinity, ease: "easeInOut", delay }
                    }
                />
            ))}
        </div>
    );
}

export function MediaPlayerWidget({
    track,
    isPlaying = false,
    onPrevious,
    onPlayPause,
    onNext,
}: MediaPlayerWidgetProps) {
    const coverUrl = track?.coverUrl;
    const trackKey = track ? `${track.title}|${track.artist}` : "";

    return (
        <AnimatePresence>
            {track && (
                <motion.section
                    key="player"
                    initial={{ opacity: 0, scale: 0.96, filter: "blur(6px)" }}
                    animate={{ opacity: 1, scale: 1, filter: "blur(0px)" }}
                    exit={{ opacity: 0, scale: 0.96, filter: "blur(6px)" }}
                    transition={EASE}
                    className="
                        relative isolate flex w-80 items-center gap-3
                        overflow-hidden rounded-2xl p-2.5 text-white
                        bg-slate-950/30 ring-1 ring-inset ring-white/15
                        shadow-[inset_0_1px_0_rgba(255,255,255,0.18),0_8px_24px_-12px_rgba(0,0,0,0.6)]
                    "
                >
                    {/* Ambiente: la portada ampliada y desenfocada tiñe el widget con los colores de la canción */}
                    <div aria-hidden="true" className="pointer-events-none absolute inset-0 -z-10 overflow-hidden">
                        <AnimatePresence initial={false}>
                            {coverUrl ? (
                                <motion.div
                                    key={coverUrl}
                                    initial={{ opacity: 0 }}
                                    animate={{ opacity: isPlaying ? 0.6 : 0.3 }}
                                    exit={{ opacity: 0 }}
                                    transition={{ duration: 0.6 }}
                                    className="absolute inset-0 scale-150"
                                >
                                    <img src={coverUrl} alt="" className="size-full object-cover blur-2xl saturate-150" />
                                </motion.div>
                            ) : (
                                <div
                                    key="fallback"
                                    className="absolute inset-0 bg-[radial-gradient(ellipse_at_0%_0%,rgba(139,92,246,0.35),transparent_65%)]"
                                />
                            )}
                        </AnimatePresence>
                    </div>

                    {/* Velo oscuro: garantiza que el texto se lea con cualquier portada */}
                    <div aria-hidden="true" className="pointer-events-none absolute inset-0 -z-10 bg-slate-650/40" />

                    {/* Brillo especular */}
                    <div
                        aria-hidden="true"
                        className="pointer-events-none absolute inset-0 -z-10 bg-[radial-gradient(120%_100%_at_0%_0%,rgba(255,255,255,0.18),transparent_55%)]"
                    />

                    {/* Filo superior */}
                    <div
                        aria-hidden="true"
                        className="pointer-events-none absolute inset-x-5 top-0 h-px bg-gradient-to-r from-transparent via-white/40 to-transparent"
                    />

                    {/* Portada */}
                    <div className="relative size-11 shrink-0 overflow-hidden rounded-xl bg-white/10 shadow-lg shadow-black/30 ring-1 ring-white/20">
                        <AnimatePresence initial={false}>
                            {coverUrl ? (
                                <motion.img
                                    key={coverUrl}
                                    src={coverUrl}
                                    alt=""
                                    initial={{ opacity: 0, scale: 1.15 }}
                                    animate={{ opacity: 1, scale: 1 }}
                                    exit={{ opacity: 0 }}
                                    transition={{ duration: 0.35 }}
                                    className={`absolute inset-0 size-full object-cover transition-[filter] duration-300 ${isPlaying ? "" : "saturate-50"
                                        }`}
                                />
                            ) : (
                                <div key="placeholder" className="flex size-full items-center justify-center">
                                    <Music2 className="size-4 text-white/70" />
                                </div>
                            )}
                        </AnimatePresence>

                        {isPlaying && <Equalizer />}
                    </div>

                    <div className="relative h-9 min-w-0 flex-1 overflow-hidden">
                        <AnimatePresence initial={false}>
                            <motion.div
                                key={trackKey}
                                initial={{ y: 14, opacity: 0 }}
                                animate={{ y: 0, opacity: 1 }}
                                exit={{ y: -14, opacity: 0 }}
                                transition={EASE}
                                className="absolute inset-0 flex flex-col justify-center"
                            >
                                <p className="m-0 truncate text-[13px] font-semibold leading-tight text-white">
                                    {track.title}
                                </p>
                                <p className="m-0 mt-0.5 truncate text-xs text-white/60">{track.artist}</p>
                            </motion.div>
                        </AnimatePresence>
                    </div>

                    {/* Controles */}
                    <div className="flex shrink-0 items-center gap-0.5">
                        <button
                            type="button"
                            aria-label="Canción anterior"
                            onClick={onPrevious}
                            disabled={track.canPrevious === false}
                            className="
                                flex size-8 items-center justify-center rounded-full
                                text-white/70 transition-all duration-200
                                hover:bg-white/15 hover:text-white active:scale-90
                                disabled:cursor-not-allowed disabled:opacity-30
                            "
                        >
                            <SkipBack className="size-4" fill="currentColor" />
                        </button>

                        <button
                            type="button"
                            aria-label={isPlaying ? "Pausar" : "Reproducir"}
                            onClick={onPlayPause}
                            className="
                                flex size-9 items-center justify-center rounded-full
                                bg-white text-zinc-900
                                shadow-[0_6px_18px_-4px_rgba(255,255,255,0.4)]
                                transition-all duration-200
                                hover:scale-105 hover:shadow-[0_8px_22px_-4px_rgba(255,255,255,0.55)]
                                active:scale-95
                            "
                        >
                            <AnimatePresence initial={false} mode="wait">
                                <motion.span
                                    key={isPlaying ? "pause" : "play"}
                                    initial={{ scale: 0.4, rotate: -45, opacity: 0 }}
                                    animate={{ scale: 1, rotate: 0, opacity: 1 }}
                                    exit={{ scale: 0.4, rotate: 45, opacity: 0 }}
                                    transition={{ duration: 0.14 }}
                                    className="flex"
                                >
                                    {isPlaying ? (
                                        <Pause className="size-4" fill="currentColor" />
                                    ) : (
                                        <Play className="ml-0.5 size-4" fill="currentColor" />
                                    )}
                                </motion.span>
                            </AnimatePresence>
                        </button>

                        <button
                            type="button"
                            aria-label="Siguiente canción"
                            onClick={onNext}
                            disabled={track.canNext === false}
                            className="
                                flex size-8 items-center justify-center rounded-full
                                text-white/70 transition-all duration-200
                                hover:bg-white/15 hover:text-white active:scale-90
                                disabled:cursor-not-allowed disabled:opacity-30
                            "
                        >
                            <SkipForward className="size-4" fill="currentColor" />
                        </button>
                    </div>
                </motion.section>
            )}
        </AnimatePresence>
    );
}