import { useEffect, useState } from "react";
import { AnimatePresence, motion, type Transition } from "motion/react";
import type { MascotMood } from "../mascot/mascot";
import type { MediaTrack } from "../types";
import { Mascot } from "./Mascot";

const TEXT_WIDTH = 200;
const CELEBRATE_MS = 900;

const EXPAND: Transition = {
    type: "spring",
    stiffness: 380,
    damping: 34,
    opacity: { duration: 0.2, delay: 0.08 },
};
const SWAP: Transition = { duration: 0.25, ease: [0.22, 1, 0.36, 1] };

interface DockCollapsedProps {
    mood?: MascotMood;
    pulse?: number;
    isPlaying?: boolean;
    isPeeking?: boolean;
    track: MediaTrack | null;
}

export function DockCollapsed({ mood = "idle", pulse = 0, isPeeking = false, track }: DockCollapsedProps) {
    const trackKey = track ? `${track.title}|${track.artist}` : null;
    const [celebrating, setCelebrating] = useState(false);

    useEffect(() => {
        if (!isPeeking || !trackKey) {
            setCelebrating(false);
            return;
        }

        setCelebrating(true);
        const timer = window.setTimeout(() => setCelebrating(false), CELEBRATE_MS);
        return () => window.clearTimeout(timer);
    }, [isPeeking, trackKey]);

    const effectiveMood: MascotMood = celebrating ? "happy" : mood;

    return (
        <div className="flex items-center justify-between">
            <Mascot key={pulse} mood={effectiveMood} size="sm" />

            <AnimatePresence initial={false}>
                {isPeeking && track && (
                    <motion.div
                        key="peek"
                        initial={{ width: 0, marginLeft: 0, opacity: 0 }}
                        animate={{ width: TEXT_WIDTH, marginLeft: 8, opacity: 1 }}
                        exit={{ width: 0, marginLeft: 0, opacity: 0 }}
                        transition={EXPAND}
                        className="relative h-9 overflow-hidden text-center"
                    >
                        <AnimatePresence initial={false}>
                            <motion.div
                                key={trackKey}
                                initial={{ y: 14, opacity: 0 }}
                                animate={{ y: 0, opacity: 1 }}
                                exit={{ y: -14, opacity: 0 }}
                                transition={SWAP}
                                style={{ width: TEXT_WIDTH }}
                                className="absolute inset-y-0 left-0 flex flex-col justify-center"
                            >
                                <p className="m-0 truncate text-xs font-semibold text-white">{track.title}</p>
                                <p className="m-0 truncate text-[11px] text-white/55">{track.artist}</p>
                            </motion.div>
                        </AnimatePresence>
                    </motion.div>
                )}
            </AnimatePresence>
        </div>
    );
}