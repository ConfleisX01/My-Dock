import { motion, useReducedMotion } from "motion/react";
import type { ReactNode } from "react";

const MARGIN = 8;

/**
 * Lo que abre un botón de la barra: justo debajo de ella, centrado en el botón y sin salirse de la
 * pantalla ni del sitio de la barra en la ventana del escritorio (su alto). Aparece desde el botón
 * (crece desde ese punto) y se va más deprisa
 */
export function Panel({ x, top, width, label, children }: { x: number; top: number; width: number; label: string; children: ReactNode }) {
    const reduce = useReducedMotion();
    const left = Math.round(Math.min(Math.max(x - width / 2, MARGIN), window.innerWidth - width - MARGIN));
    return (
        <motion.div
            data-interactive
            role="dialog"
            aria-label={label}
            initial={reduce ? { opacity: 0 } : { opacity: 0, y: -10, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={reduce ? { opacity: 0 } : { opacity: 0, y: -6, scale: 0.98, transition: { duration: 0.13 } }}
            transition={{ type: "spring", stiffness: 520, damping: 38, mass: 0.7 }}
            style={{ left, top, width, transformOrigin: `${Math.round(x - left)}px 0px` }}
            className="pill-scope pill-surface frost-panel absolute flex max-h-[calc(100%-var(--bar-h)-24px)] flex-col overflow-hidden rounded-[22px] border border-(--pill-border) text-(--pill-fg) shadow-2xl shadow-black/45 backdrop-blur-xl"
        >
            {children}
        </motion.div>
    );
}

/** Un título pequeño de sección dentro de un menú */
export function PanelTitle({ children, end }: { children: ReactNode; end?: ReactNode }) {
    return (
        <div className="flex items-center justify-between gap-2 px-1 pb-1.5">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-pill-fg/50">{children}</p>
            {end}
        </div>
    );
}

/** Una fila que se puede pulsar dentro de un menú */
export function PanelRow({ onPress, active = false, children, label }: { onPress?: () => void; active?: boolean; children: ReactNode; label?: string }) {
    return (
        <button
            type="button"
            aria-label={label}
            aria-pressed={onPress ? active : undefined}
            onClick={onPress}
            disabled={!onPress}
            className={`flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-[13px] transition-colors ${
                onPress ? "hover:bg-pill-fg/10" : "cursor-default"
            } ${active ? "bg-pill-fg/10" : ""}`}
        >
            {children}
        </button>
    );
}
