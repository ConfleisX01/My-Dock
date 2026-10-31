"use client";

import * as motion from "motion/react-client";
import { useCallback, useEffect, useRef, type ReactNode } from "react";
import { useWidgetsStore } from "../store/widgets.store";

interface PillProps {
    id: string;

    collapsed: ReactNode;
    expanded: ReactNode;

    compact?: ReactNode;
    autoCloseMs?: number;
    className?: string;
}

const spring = { type: "spring", duration: 0.5, bounce: 0.2 } as const;

export default function PillContainer({
    id, collapsed, expanded, compact, className = "", autoCloseMs = 3000,
}: PillProps) {
    const isOpen = useWidgetsStore((s) => s.activeId === id);
    const otherOpen = useWidgetsStore((s) => s.activeId !== null && s.activeId !== id)
    const toggle = useWidgetsStore((s) => s.toggle);
    const close = useWidgetsStore((s) => s.close);

    const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

    const clearTimer = useCallback(() => {
        if (timer.current) {
            clearTimeout(timer.current);
            timer.current = null;
        }
    }, []);

    const startTimer = useCallback(() => {
        clearTimer();
        if (autoCloseMs) timer.current = setTimeout(() => close(id), autoCloseMs);
    }, [autoCloseMs, clearTimer, close, id]);

    useEffect(() => {
        if (isOpen) startTimer();
        else clearTimer();
        return clearTimer;
    }, [isOpen, startTimer, clearTimer]);

    if (otherOpen && !compact) return null;

    return (
        <motion.div
            data-interactive
            layout
            onClick={() => toggle(id)}
            onMouseEnter={clearTimer}
            onMouseLeave={() => isOpen && startTimer()}
            transition={{ layout: spring }}
            style={{ borderRadius: isOpen ? 20 : 100 }}
            className={`bg-black/50 border border-neutral-800 text-white cursor-pointer overflow-hidden ${isOpen ? "p-4 w-fit" : "px-3 py-2 h-fit"
                } ${otherOpen ? "opacity-60" : ""} ${className}`}
        >
            <motion.div layout="position" className="flex items-center gap-2">
                {isOpen ? expanded : otherOpen ? compact : collapsed}
            </motion.div>
        </motion.div>
    );

}