import { useEffect, useRef, useState } from "react";
import { motion, useReducedMotion, useSpring, type Variants } from "motion/react";
import type { MascotMood } from "../mascot/mascot";

const SIZES = {
    sm: { w: 38, h: 30, eyeW: 4, eyeH: 10, gap: 8 },
    md: { w: 46, h: 38, eyeW: 5, eyeH: 12, gap: 10 },
} as const;

/** Ojos: cada estado cambia su forma. `custom` = -1 (izquierdo) | 1 (derecho) */
const eyeVariants: Variants = {
    idle: { scaleX: 1, scaleY: 1, rotate: 0, y: 0 },
    listening: { scaleX: 1, scaleY: 1, rotate: 0, y: 0 },
    sleepy: { scaleX: 1.3, scaleY: 0.18, rotate: 0, y: 2 },
    alert: { scaleX: 1.1, scaleY: 1.35, rotate: 0, y: -1 },
    worried: { scaleX: 2, scaleY: 1, rotate: 0, y: -1 },
    happy: { scaleX: 1.5, scaleY: 0.5, rotate: 0, y: 1 },
};

/** Cuerpo: movimiento general. alert/worried/happy ocurren una vez; sleepy/listening en bucle. */
const bodyVariants: Variants = {
    idle: {
        x: 0, y: 0, scale: 1, rotate: 0,
        transition: { type: "spring", stiffness: 300, damping: 22 },
    },
    sleepy: {
        x: 0, y: 0, rotate: 0,
        scale: [1, 1.04, 1], // respiración lenta
        transition: { duration: 4.2, ease: "easeInOut", repeat: Infinity },
    },
    listening: {
        x: 0, scale: 1,
        y: [0, -2.5, 0],
        rotate: [0, -3, 0, 3, 0], // se balancea al ritmo
        transition: { duration: 1.6, ease: "easeInOut", repeat: Infinity },
    },
    alert: {
        x: 0, rotate: 0,
        y: [0, -10, 0, -4, 0],
        scale: [1, 1.1, 1, 1.03, 1],
        transition: { duration: 0.7, ease: "easeOut" },
    },
    worried: {
        y: 0, scale: 1, rotate: 0,
        x: [0, -2, 2, -2, 2, 0], // tiembla
        transition: { duration: 0.5 },
    },
    happy: {
        x: 0, rotate: 0,
        y: [0, -7, 0, -3, 0],
        scale: [1, 1.08, 1],
        transition: { duration: 0.65, ease: "easeOut" },
    },
};

interface MascotProps {
    mood: MascotMood;
    size?: keyof typeof SIZES;
    /** Sin parpadeo ni seguimiento del mouse (para mascotas secundarias, p. ej. en tarjetas) */
    still?: boolean;
}

export function Mascot({ mood, size = "sm", still = false }: MascotProps) {
    const s = SIZES[size];
    const reduceMotion = useReducedMotion();
    const bodyRef = useRef<HTMLDivElement>(null);
    const [blink, setBlink] = useState(false);

    // Dónde mira (se suaviza con un resorte)
    const lookX = useSpring(0, { stiffness: 180, damping: 18 });
    const lookY = useSpring(0, { stiffness: 180, damping: 18 });

    // Parpadeo aleatorio
    useEffect(() => {
        if (still || reduceMotion || mood === "sleepy") return;

        let outer = 0;
        let inner = 0;
        const schedule = () => {
            outer = window.setTimeout(() => {
                setBlink(true);
                inner = window.setTimeout(() => setBlink(false), 110);
                schedule();
            }, 2200 + Math.random() * 3600);
        };
        schedule();

        return () => {
            window.clearTimeout(outer);
            window.clearTimeout(inner);
        };
    }, [mood, still, reduceMotion]);

    // Los ojos siguen al cursor (la ventana reenvía mousemove aunque sea click-through)
    useEffect(() => {
        if (still || reduceMotion || mood === "sleepy") {
            lookX.set(0);
            lookY.set(0);
            return;
        }

        const onMove = (e: MouseEvent) => {
            const el = bodyRef.current;
            if (!el) return;

            const r = el.getBoundingClientRect();
            const dx = e.clientX - (r.left + r.width / 2);
            const dy = e.clientY - (r.top + r.height / 2);
            const dist = Math.hypot(dx, dy) || 1;
            const strength = Math.min(1, dist / 160); // cerca del cursor se mueve menos

            lookX.set((dx / dist) * 3.5 * strength);
            lookY.set((dy / dist) * 2.5 * strength);
        };

        window.addEventListener("mousemove", onMove);
        return () => window.removeEventListener("mousemove", onMove);
    }, [mood, still, reduceMotion, lookX, lookY]);

    return (
        <motion.div
            ref={bodyRef}
            aria-hidden
            className="dock-mascot"
            style={{ width: s.w, height: s.h }}
            variants={bodyVariants}
            animate={reduceMotion ? "idle" : mood}
        >
            <motion.div
                className="flex items-center"
                style={{ gap: s.gap, x: lookX, y: lookY }}
                animate={{ scaleY: blink ? 0.1 : 1 }}
                transition={{ duration: 0.09 }}
            >
                {([-1, 1] as const).map((side) => (
                    <motion.span
                        key={side}
                        custom={side}
                        variants={eyeVariants}
                        animate={mood}
                        transition={{ type: "spring", stiffness: 420, damping: 24 }}
                        style={{
                            display: "block",
                            width: s.eyeW,
                            height: s.eyeH,
                            borderRadius: 999,
                            background: "#0b0b0f",
                        }}
                    />
                ))}
            </motion.div>
        </motion.div>
    );
}