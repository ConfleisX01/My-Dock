import { cn } from "cn";
import { motion, useReducedMotion } from "motion/react";
import { useEffect, useState, type ReactNode } from "react";

interface DockShellProps {
    expanded: boolean;
    onExpand: () => void;
    onHoverChange?: (hovering: boolean) => void;
    collapsedContent: ReactNode;
    children: ReactNode;
    peeking?: boolean;
}

export function DockShell({
    expanded,
    onExpand,
    onHoverChange,
    collapsedContent,
    children,
    peeking = false,
}: DockShellProps) {
    const reduceMotion = useReducedMotion();
    const [viewportWidth, setViewportWidth] = useState(() => window.innerWidth);

    useEffect(() => {
        const updateViewportWidth = () => setViewportWidth(window.innerWidth);
        window.addEventListener("resize", updateViewportWidth);
        return () => window.removeEventListener("resize", updateViewportWidth);
    }, []);

    const spring = reduceMotion
        ? { type: "tween" as const, duration: 0.16, ease: "easeOut" as const }
        : { type: "spring" as const, stiffness: 300, damping: 30, mass: 0.82 };

    return (
        <motion.div
            data-interactive
            data-expanded={expanded}
            onMouseEnter={() => onHoverChange?.(true)}
            onMouseLeave={() => onHoverChange?.(false)}
            onClick={() => {
                if (!expanded) onExpand();
            }}
            initial={false}
            animate={{
                // Ambas medidas usan px para evitar cambios de unidad durante la interpolacion.
                width: expanded ? Math.round(viewportWidth * (2 / 3)) : peeking ? 320 : 208,
                height: expanded ? "auto" : 48,
                padding: expanded ? 12 : 8,
            }}
            transition={spring}
            whileHover={!expanded && !reduceMotion ? { scale: 1.025 } : undefined}
            whileTap={!expanded && !reduceMotion ? { scale: 0.985 } : undefined}
            className={cn(
                "relative isolate flex min-h-12 max-h-[80vh] flex-col items-center justify-center overflow-hidden rounded-b-3xl bg-black select-none",
                !expanded && "cursor-pointer"
            )}
            style={{ transformOrigin: "top center" }}
        >
            <motion.div
                animate={{ opacity: expanded ? 1 : 0, y: expanded ? 0 : -8, scale: expanded ? 1 : 0.985 }}
                transition={{ ...spring, opacity: { duration: 0.18, delay: expanded ? 0.08 : 0 } }}
                className={cn("z-10 flex w-full flex-col", expanded ? "relative" : "pointer-events-none absolute inset-0")}
                aria-hidden={!expanded}
                inert={!expanded}
            >
                {children}
            </motion.div>

            <motion.div
                animate={{ opacity: expanded ? 0 : 1, y: expanded ? -6 : 0, scale: expanded ? 0.97 : 1 }}
                transition={{ ...spring, opacity: { duration: 0.16, delay: expanded ? 0 : 0.08 } }}
                className={cn("z-10 flex items-center gap-2", !expanded ? "relative" : "pointer-events-none absolute")}
                aria-hidden={expanded}
                inert={expanded}
            >
                {collapsedContent}
            </motion.div>
        </motion.div>
    );
}
