import { motion } from "motion/react";
import { Button } from "@/components/ui/button";
import { Mascot } from "../components/Mascot";
import { variantToMood } from "../mascot/mascot";
import type { DockNotification } from "../types";
import { notificationBadgeVariants, notificationVariants } from "./notification.variants";

interface NotificationCardProps {
    notification: DockNotification;
    onDismiss?: (id: string) => void;
    onOpen?: (id: string) => void;
}

const SWIPE_DISTANCE = 90;
const SWIPE_VELOCITY = 600;

/** Tarjeta de vidrio compacta. Entra con un resorte, sale deslizándose y se descarta arrastrándola. */
export function NotificationCard({ notification, onDismiss, onOpen }: NotificationCardProps) {
    const { id, variant, title, source, message, count = 1 } = notification;
    const dot = notificationBadgeVariants({ variant });

    return (
        <motion.div
            layout
            initial={{ opacity: 0, y: -14, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, x: 90, scale: 0.96, transition: { duration: 0.2 } }}
            transition={{ type: "spring", stiffness: 420, damping: 32 }}
            drag="x"
            dragConstraints={{ left: 0, right: 0 }}
            dragElastic={0.3}
            dragSnapToOrigin
            onDragEnd={(_, info) => {
                if (Math.abs(info.offset.x) > SWIPE_DISTANCE || Math.abs(info.velocity.x) > SWIPE_VELOCITY) {
                    onDismiss?.(id);
                }
            }}
            className={notificationVariants({ variant })}
        >
            {/* Resplandor del color de la variante, desde la esquina superior izquierda */}
            <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 -z-10 bg-[radial-gradient(120%_160%_at_0%_0%,rgb(var(--card-accent)/0.28),transparent_60%)]"
            />

            {/* Filo superior */}
            <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-x-4 top-0 h-px bg-gradient-to-r from-transparent via-white/40 to-transparent"
            />

            <div className="flex items-center gap-3 px-3 py-2.5">
                <Mascot mood={variantToMood(variant)} size="md" still />

                <div className="min-w-0 flex-1">
                    <div className="flex min-w-0 items-center gap-2">
                        {/* Punto de estado: el halo late 3 veces al llegar y se detiene (no queda animado para siempre) */}
                        <span className="relative flex size-2.5 shrink-0">
                            <span
                                className={`${dot} absolute inline-flex size-full animate-[ping_1s_cubic-bezier(0,0,0.2,1)_3] opacity-60`}
                            />
                            <span className={`${dot} relative inline-flex size-full shadow-[0_0_10px_currentColor]`} />
                        </span>

                        <p className="m-0 min-w-0 truncate text-sm font-semibold text-white">{title}</p>

                        {count > 1 && (
                            <motion.span
                                key={count}
                                initial={{ scale: 0.5, opacity: 0 }}
                                animate={{ scale: 1, opacity: 1 }}
                                transition={{ type: "spring", stiffness: 500, damping: 18 }}
                                className="shrink-0 rounded-full bg-white/15 px-1.5 text-[10px] font-semibold text-white/80"
                            >
                                ×{count}
                            </motion.span>
                        )}

                        <span className="shrink-0 text-xs font-medium text-white/50">· {source}</span>
                    </div>

                    {message && (
                        <p className="m-0 mt-0.5 line-clamp-2 text-xs leading-relaxed text-white/70">{message}</p>
                    )}
                </div>

                <div className="flex shrink-0 items-center gap-1.5">
                    <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        title="Cerrar"
                        onClick={() => onDismiss?.(id)}
                        className="h-7 rounded-full px-3 text-xs text-white/60 hover:bg-white/15 hover:text-white"
                    >
                        Cerrar
                    </Button>
                    <Button
                        type="button"
                        size="sm"
                        title="Ver"
                        onClick={() => onOpen?.(id)}
                        className="h-7 rounded-full bg-white/90 px-3 text-xs font-semibold text-zinc-900 hover:bg-white"
                    >
                        Ver
                    </Button>
                </div>
            </div>
        </motion.div>
    );
}