import { AnimatePresence } from "motion/react";
import * as motion from "motion/react-client";
import type { ReactNode } from "react";

export type PeekAlign = "left" | "center" | "right";

const ALIGN: Record<PeekAlign, string> = {
    left: "left-0 origin-top-left",
    center: "left-1/2 -translate-x-1/2 origin-top",
    right: "right-0 origin-top-right",
};

/**
 * Vista previa de una píldora: tarjeta pequeña debajo de ella al dejar el puntero encima un
 * momento (ver PillContainer). Un clic en la tarjeta abre la píldora entera; los botones de dentro
 * (p. ej. los controles de la música) funcionan sin abrirla.
 */
export function PillPeek({ id, visible, align, onOpen, children }: {
    id: string;
    visible: boolean;
    align: PeekAlign;
    onOpen: () => void;
    children: ReactNode;
}) {
    return (
        <AnimatePresence>
            {visible && (
                <motion.div
                    key="peek"
                    data-interactive
                    data-pill-owner={id}
                    role="tooltip"
                    initial={{ opacity: 0, y: -4, scale: 0.97 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={{ opacity: 0, y: -4, scale: 0.97, transition: { duration: 0.1 } }}
                    transition={{ type: "spring", duration: 0.25, bounce: 0.15 }}
                    onClick={onOpen}
                    // Un hueco transparente arriba une la tarjeta con la píldora: el puntero puede
                    // bajar de una a otra sin "salir" (y sin que se cierre)
                    className={`pill-scope absolute top-full z-30 w-max min-w-52 max-w-72 cursor-pointer pt-2 ${ALIGN[align]}`}
                >
                    <div className="rounded-2xl border border-(--pill-border) bg-(--panel-bg)/95 p-3 text-xs text-pill-fg shadow-xl shadow-black/40 backdrop-blur-xl">
                        {children}
                    </div>
                </motion.div>
            )}
        </AnimatePresence>
    );
}
