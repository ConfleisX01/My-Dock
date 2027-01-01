import { createElement, type CSSProperties } from "react";
import { Sparkles } from "lucide-react";
import { motion } from "motion/react";
import { AI_LOOK } from "@/lib/ai-look";
import { CATEGORY_LABEL } from "@/lib/ai-notifications";
import type { AiAlert } from "@/types/ai";

// La tarjeta de un aviso de la IA local (POST /api/notify), en la ventana de las tarjetas del
// monitor del dock (AlertApp), junto a las del banco y los paquetes: oscura, con el brillo del color
// de su categoría, quién lo sugiere y lo seguro que está. Con botón si la IA dijo qué abrir;
// sin él, el ratón la atraviesa y se va sola

export type AiCardAction = "open" | "dismiss";

const fade = { opacity: { duration: 0.2, ease: "easeOut" } } as const;
const time = (ms: number) => new Date(ms).toLocaleTimeString("es-MX", { hour: "numeric", minute: "2-digit" });

function surface(rgb: string): CSSProperties {
    return {
        background: [
            `radial-gradient(120% 90% at 100% 0%, rgba(${rgb},.34), transparent 60%)`,
            `radial-gradient(90% 70% at 0% 100%, rgba(${rgb},.16), transparent 65%)`,
            "linear-gradient(150deg, #25252d 0%, #17171c 55%, #0f0f13 100%)",
        ].join(", "),
        boxShadow: `0 34px 90px -24px rgba(${rgb},.5), 0 14px 34px -14px rgba(0,0,0,.6), inset 0 1px 0 rgba(255,255,255,.09)`,
    };
}

export function AiCard({ alert, onAction }: { alert: AiAlert; onAction: (action: AiCardAction) => void }) {
    const n = alert.notification;
    const look = AI_LOOK[n.category] ?? AI_LOOK.otro;
    const urgent = n.priority === "alta";
    const enter = urgent
        ? { initial: { opacity: 0, scale: 1.1, y: 0 }, transition: { type: "spring", stiffness: 480, damping: 19, ...fade } as const }
        : { initial: { opacity: 0, scale: 0.94, y: 26 }, transition: { type: "spring", stiffness: 300, damping: 26, ...fade } as const };
    const confidence = typeof n.confidence === "number" ? Math.round(n.confidence * 100) : null;

    return (
        <motion.div
            initial={enter.initial}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: -10, transition: { duration: 0.25, ease: "easeIn" } }}
            transition={enter.transition}
            className="relative"
            role="alert"
        >
            {urgent && <Rings rgb={look.rgb} />}
            <div className="relative w-[380px] overflow-hidden rounded-[30px] p-5 text-white ring-1 ring-white/12 select-none" style={surface(look.rgb)}>
                {/* Un brillo que cruza la tarjeta al entrar */}
                <motion.span
                    aria-hidden
                    className="pointer-events-none absolute inset-y-0 -left-1/2 w-1/2 -skew-x-12"
                    style={{ background: "linear-gradient(90deg, transparent, rgba(255,255,255,.09), transparent)" }}
                    initial={{ x: "0%" }}
                    animate={{ x: "420%" }}
                    transition={{ delay: 0.35, duration: 1.1, ease: "easeInOut" }}
                />

                <header className="relative flex items-center gap-3">
                    <span className="flex size-10 shrink-0 items-center justify-center rounded-[13px]" style={{ background: `rgba(${look.rgb},.18)`, color: `rgb(${look.rgb})`, boxShadow: `inset 0 0 0 1px rgba(${look.rgb},.35)` }}>
                        {createElement(look.icon, { className: "size-5", strokeWidth: 2.2 })}
                    </span>
                    <div className="min-w-0 flex-1 leading-tight">
                        <p className="flex items-center gap-1.5 truncate text-[13px] font-semibold text-white/90">
                            <Sparkles className="size-3.5 shrink-0" strokeWidth={2.4} style={{ color: `rgb(${look.rgb})` }} />
                            IA local{n.model ? ` · ${n.model}` : ""}
                        </p>
                        <p className="truncate text-[12px] text-white/55">{n.test ? "Prueba · no es real" : `Sugerencia · ${time(n.receivedAt)}`}</p>
                    </div>
                    <span
                        className="flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-2.5 py-1 text-[11px] font-semibold"
                        style={urgent ? { background: `rgb(${look.rgb})`, color: "#111114" } : { background: "rgba(255,255,255,.1)", color: "rgba(255,255,255,.85)" }}
                    >
                        {urgent ? "Importante" : CATEGORY_LABEL[n.category]}
                    </span>
                </header>

                <h2 className="relative mt-4 line-clamp-3 text-[19px] font-semibold leading-snug tracking-tight">{n.title}</h2>
                <p className="relative mt-1.5 line-clamp-6 text-[14px] leading-relaxed text-white/75">{n.message}</p>

                {confidence !== null && (
                    <div className="relative mt-4 flex items-center gap-2.5 text-[11px] font-medium text-white/55">
                        <span className="h-1 flex-1 overflow-hidden rounded-full bg-white/10">
                            <motion.span
                                className="block h-full rounded-full"
                                style={{ background: `rgb(${look.rgb})` }}
                                initial={{ width: 0 }}
                                animate={{ width: `${confidence}%` }}
                                transition={{ delay: 0.3, duration: 0.7, ease: "easeOut" }}
                            />
                        </span>
                        <span className="tabular-nums">Seguro al {confidence} %</span>
                    </div>
                )}

                {alert.interactive && n.action && (
                    <div className="relative mt-4 grid grid-cols-2 gap-2">
                        <button
                            type="button"
                            data-interactive
                            onClick={() => onAction("dismiss")}
                            className="min-h-11 rounded-[14px] bg-white/10 px-3 text-[14px] font-semibold text-white transition-[background-color,transform] hover:bg-white/16 active:scale-[0.97]"
                        >
                            Ahora no
                        </button>
                        <button
                            type="button"
                            data-interactive
                            onClick={() => onAction("open")}
                            className="min-h-11 truncate rounded-[14px] px-3 text-[14px] font-semibold text-[#111114] transition-[filter,transform] hover:brightness-110 active:scale-[0.97]"
                            style={{ background: `rgb(${look.rgb})` }}
                        >
                            {n.action.label}
                        </button>
                    </div>
                )}

                {/* Cuánto le queda en pantalla */}
                <div className="absolute inset-x-0 bottom-0 h-[3px] bg-white/8">
                    <motion.div
                        className="h-full origin-left"
                        style={{ background: `rgba(${look.rgb},.8)` }}
                        initial={{ scaleX: 1 }}
                        animate={{ scaleX: 0 }}
                        transition={{ duration: alert.durationMs / 1000, ease: "linear" }}
                    />
                </div>
            </div>
        </motion.div>
    );
}

/** Dos ondas del color de la categoría que salen del borde (los de prioridad alta) */
function Rings({ rgb }: { rgb: string }) {
    return (
        <>
            {[0.4, 0.85].map((delay) => (
                <motion.span
                    key={delay}
                    aria-hidden
                    className="pointer-events-none absolute inset-0 rounded-[30px]"
                    style={{ boxShadow: `0 0 0 2px rgba(${rgb},.85), 0 0 28px rgba(${rgb},.4)` }}
                    initial={{ opacity: 0, scale: 1 }}
                    animate={{ opacity: [0.9, 0], scale: [1, 1.08] }}
                    transition={{ duration: 1.1, delay, repeat: 2, ease: "easeOut" }}
                />
            ))}
        </>
    );
}
