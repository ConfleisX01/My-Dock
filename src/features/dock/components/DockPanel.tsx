import { motion, useReducedMotion } from "motion/react";
import type { ReactNode } from "react";

interface DockPanelProps {
    open: boolean;
    children: ReactNode;
}

/** Panel desplegable debajo de la barra superior. */
export function DockPanel({ open, children }: DockPanelProps) {
    const reduceMotion = useReducedMotion();

    return (
        <motion.div
            initial={false}
            animate={{
                height: open ? "auto" : 0,
                opacity: open ? 1 : 0,
                marginTop: open ? 12 : 0,
                y: open ? 0 : -6,
            }}
            transition={reduceMotion
                ? { duration: 0.15, ease: "easeOut" }
                : { type: "spring", stiffness: 340, damping: 32, mass: 0.7 }}
            aria-hidden={!open}
            inert={!open}
            className="w-full overflow-hidden"
        >
            <div className="space-y-2">{children}</div>
        </motion.div>
    );
}
