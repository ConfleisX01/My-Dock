import type { TargetAndTransition, Transition } from "motion/react";
import type { MovementKind } from "@/lib/bank-movements";

// Colores y entradas de la tarjeta del banco por tipo de movimiento (las animaciones, en effects.tsx)

export const GREEN = "#6ee7b7";
export const ROSE = "251,113,133"; // rose-400
export const AMBER = "252,211,77"; // amber-300

/** El color de cada tipo: halo, barra de tiempo y brillos */
export const ACCENT: Partial<Record<MovementKind, string>> = {
    charge: `rgb(${ROSE})`,
    verify: `rgb(${AMBER})`,
    declined: "rgb(248,113,113)",
    received: GREEN,
    refund: GREEN,
    yield: GREEN,
};

type Enter = { initial: TargetAndTransition; transition: Transition };

// La opacidad, sin resorte (rebotaría por encima de 1)
const fade = { opacity: { duration: 0.2, ease: "easeOut" } } as const;

/** Cómo entra la tarjeta: de golpe lo urgente, suave lo que te llega, normal lo demás */
export function entranceOf(kind: MovementKind): Enter {
    switch (kind) {
        case "charge":
        case "declined":
            return { initial: { opacity: 0, scale: 1.14, y: 0 }, transition: { type: "spring", stiffness: 520, damping: 17, ...fade } };
        case "received":
        case "refund":
        case "yield":
            return { initial: { opacity: 0, scale: 0.96, y: 46 }, transition: { type: "spring", stiffness: 170, damping: 21, ...fade } };
        default:
            return { initial: { opacity: 0, scale: 0.92, y: 18 }, transition: { type: "spring", stiffness: 360, damping: 30, ...fade } };
    }
}

