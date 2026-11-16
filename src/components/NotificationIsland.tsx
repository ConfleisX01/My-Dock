import { ExternalLink, Flag, X } from "lucide-react";
import { AnimatePresence, MotionConfig, animate, useMotionValue, type MotionValue } from "motion/react";
import * as motion from "motion/react-client";
import { useEffect, useRef, useState, type MouseEvent } from "react";
import { Button } from "@heroui/react";
import { AppAvatar } from "@/components/notification/AppAvatar";
import { IslandSurface } from "@/components/notification/IslandSurface";
import { formatAgo, useAccent } from "@/components/notification/accent";
import { openNotificationApp } from "@/lib/notifications";
import { useNotificationMetaStore } from "@/stores/notification-meta.store";
import { useNotificationStore } from "@/stores/notification.store";
import { useSettingsStore, type NotificationEffect } from "@/stores/settings.store";
import { TOAST_ID, useToastStore } from "@/stores/toast.store";
import { useWidgetsStore } from "@/stores/widgets.store";
import type { DockNotification } from "@/types/notification";

function initials(name: string) {
    return name.trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join("").toUpperCase() || "?";
}

// Color estable por remitente: el mismo nombre siempre tiene el mismo degradado
function avatarGradient(name: string) {
    let hash = 0;
    for (const ch of name) hash = (hash * 31 + ch.charCodeAt(0)) | 0;
    const hue = Math.abs(hash) % 360;
    return `linear-gradient(135deg, hsl(${hue} 75% 58%), hsl(${(hue + 40) % 360} 70% 40%))`;
}

// ---------------------------------------------------------------------------
// Animaciones
// ---------------------------------------------------------------------------

const spring = { type: "spring", duration: 0.6, bounce: 0.3 } as const;

// Cae desde arriba con rebote y se aclara
const islandMotion = {
    initial: { opacity: 0, y: -48, scale: 0.6, filter: "blur(12px)" },
    animate: { opacity: 1, y: 0, scale: 1, filter: "blur(0px)" },
    exit: {
        opacity: 0,
        y: -24,
        scale: 0.85,
        filter: "blur(8px)",
        transition: { duration: 0.22, ease: [0.4, 0, 1, 1] },
    },
} as const;

// Cambio de contenido (compacto <-> expandido, o aviso nuevo encima de otro)
const contentMotion = {
    initial: { opacity: 0, filter: "blur(4px)" },
    animate: { opacity: 1, filter: "blur(0px)", transition: { duration: 0.25, delay: 0.08 } },
    exit: { opacity: 0, filter: "blur(4px)", transition: { duration: 0.12 } },
} as const;

// ---------------------------------------------------------------------------
// Isla conectada a los stores
// ---------------------------------------------------------------------------

export function NotificationIsland() {
    const notification = useToastStore((s) => s.current);
    const sticky = useToastStore((s) => s.sticky);
    const seq = useToastStore((s) => s.seq);
    const total = useNotificationStore((s) => s.notifications.length);
    const dismiss = useNotificationStore((s) => s.dismissNotification);
    const durationMs = useSettingsStore((s) => s.notifications.durationMs);
    const effect = useSettingsStore((s) => s.notifications.effect);
    const openWidget = useWidgetsStore((s) => s.open);
    const closeWidget = useWidgetsStore((s) => s.close);

    // Se guarda el seq expandido para que cada aviso nuevo empiece compacto sin un efecto extra
    const [expandedSeq, setExpandedSeq] = useState<number | null>(null);
    const [hovered, setHovered] = useState(false);
    const expanded = expandedSeq === seq;

    // 1 -> 0 durante la vida del aviso: alimenta la barra y dispara el cierre
    const progress = useMotionValue(1);
    const timer = useRef<ReturnType<typeof animate> | null>(null);
    const visible = notification !== null;

    useEffect(() => {
        if (!visible || sticky) return; // la prioridad espera a que la atiendas
        progress.set(1);
        const controls = animate(progress, 0, {
            duration: durationMs / 1000,
            ease: "linear",
            onComplete: () => closeWidget(TOAST_ID),
        });
        timer.current = controls;
        return () => controls.stop();
    }, [visible, sticky, seq, durationMs, progress, closeWidget]);

    // Pausa mientras el cursor está encima (también tras un aviso nuevo)
    useEffect(() => {
        if (hovered) timer.current?.pause();
        else timer.current?.play();
    }, [hovered, seq]);

    const close = () => closeWidget(TOAST_ID);

    return (
        <MotionConfig reducedMotion="user">
            <div className="pointer-events-none absolute inset-x-0 top-3 z-20 flex justify-center">
                <AnimatePresence onExitComplete={() => setHovered(false)}>
                    {notification && (
                        <Island
                            key="island"
                            notification={notification}
                            seq={seq}
                            total={total}
                            effect={effect}
                            sticky={sticky}
                            expanded={expanded}
                            progress={progress}
                            onToggle={() => setExpandedSeq(expanded ? null : seq)}
                            onHoverChange={setHovered}
                            onDismiss={() => {
                                dismiss(notification.id);
                                close();
                            }}
                            onOpen={() => {
                                openNotificationApp(notification);
                                close();
                            }}
                            onShowAll={() => openWidget("notifications")}
                        />
                    )}
                </AnimatePresence>
            </div>
        </MotionConfig>
    );
}

// ---------------------------------------------------------------------------
// Presentación
// ---------------------------------------------------------------------------

interface IslandProps {
    notification: DockNotification;
    seq: number;
    total: number;
    effect: NotificationEffect;
    sticky: boolean;
    expanded: boolean;
    progress: MotionValue<number>;
    onToggle: () => void;
    onHoverChange: (hovered: boolean) => void;
    onDismiss: () => void;
    onOpen: () => void;
    onShowAll: () => void;
}

function Island({
    notification, seq, total, effect, sticky, expanded, progress, onToggle, onHoverChange, onDismiss, onOpen, onShowAll,
}: IslandProps) {
    const icon = useNotificationMetaStore((s) => (notification.appId ? s.icons[notification.appId] : undefined));
    const accent = useAccent(notification, icon);

    return (
        <motion.div
            data-interactive
            layout
            {...islandMotion}
            transition={{ ...spring, layout: spring }}
            whileTap={expanded ? undefined : { scale: 0.97 }}
            onClick={onToggle}
            onMouseEnter={() => onHoverChange(true)}
            onMouseLeave={() => onHoverChange(false)}
            style={{ borderRadius: expanded ? 26 : 34 }}
            className={`pointer-events-auto relative isolate cursor-pointer text-white shadow-2xl shadow-black/50 ${
                expanded ? "w-[420px]" : "w-[380px]"
            }`}
        >
            <IslandSurface accent={accent} effect={effect} sticky={sticky} replayKey={seq}>
                <AnimatePresence mode="popLayout" initial={false}>
                    <motion.div key={`${expanded ? "e" : "c"}-${seq}`} layout="position" {...contentMotion}>
                        {expanded ? (
                            <ExpandedView
                                notification={notification}
                                icon={icon}
                                accent={accent}
                                sticky={sticky}
                                total={total}
                                onDismiss={onDismiss}
                                onOpen={onOpen}
                                onShowAll={onShowAll}
                            />
                        ) : (
                            <CompactView notification={notification} icon={icon} accent={accent} sticky={sticky} seq={seq} />
                        )}
                    </motion.div>
                </AnimatePresence>

                {/* Tiempo restante del aviso (la prioridad no caduca) */}
                {!sticky && (
                    <motion.div
                        aria-hidden
                        className="absolute inset-x-0 bottom-0 h-[3px] origin-left"
                        style={{ scaleX: progress, background: `linear-gradient(90deg, transparent, ${accent})` }}
                    />
                )}
            </IslandSurface>
        </motion.div>
    );
}

function CountBadge({ count }: { count?: number }) {
    if ((count ?? 1) <= 1) return null;
    return (
        <span className="rounded-full bg-white/15 px-1.5 text-[10px] font-medium tabular-nums">×{count}</span>
    );
}

function PriorityBadge({ accent }: { accent: string }) {
    return (
        <span
            className="flex items-center gap-1 rounded-full px-1.5 py-px text-[9px] font-semibold uppercase tracking-wide"
            style={{ background: `color-mix(in srgb, ${accent} 30%, transparent)` }}
        >
            <Flag className="size-2.5" />
            Prioridad
        </span>
    );
}

interface ViewProps {
    notification: DockNotification;
    icon?: string;
    accent: string;
    sticky: boolean;
}

function CompactView({ notification, icon, accent, sticky, seq }: ViewProps & { seq: number }) {
    return (
        <div className="flex h-16 items-center gap-3 pl-3 pr-5">
            <AppAvatar key={seq} icon={icon} source={notification.source} accent={accent} size={40} pop />

            <div className="min-w-0 flex-1 leading-tight">
                <div className="flex items-center gap-1.5">
                    <p className="truncate text-sm font-semibold">{notification.title}</p>
                    <CountBadge count={notification.count} />
                </div>
                {notification.message && <p className="mt-0.5 truncate text-xs text-white/65">{notification.message}</p>}
            </div>

            <div className="flex shrink-0 flex-col items-end gap-1 text-[10px] leading-tight">
                {sticky ? (
                    <PriorityBadge accent={accent} />
                ) : (
                    <span className="max-w-24 truncate font-semibold" style={{ color: accent }}>
                        {notification.source ?? "Sistema"}
                    </span>
                )}
                <span className="text-white/45">{formatAgo(notification.receivedAt)}</span>
            </div>
        </div>
    );
}

function ExpandedView({ notification, icon, accent, sticky, total, onDismiss, onOpen, onShowAll }: ViewProps & {
    total: number;
    onDismiss: () => void;
    onOpen: () => void;
    onShowAll: () => void;
}) {
    // Evita que los clics en los botones colapsen la isla
    const stop = (e: MouseEvent) => e.stopPropagation();
    const canOpen = !!notification.appId;

    return (
        <div className="flex flex-col gap-3 p-4">
            {/* Cabecera: app, hora, pendientes, cerrar */}
            <div className="flex items-center gap-2 text-[11px]">
                <AppAvatar icon={icon} source={notification.source} accent={accent} size={20} />
                <span className="truncate font-semibold uppercase tracking-wide" style={{ color: accent }}>
                    {notification.source ?? "Notificación"}
                </span>
                <span className="text-white/40">· {formatAgo(notification.receivedAt)}</span>
                {sticky && <PriorityBadge accent={accent} />}
                <div className="flex-1" />
                {total > 1 && (
                    <span className="rounded-full bg-white/10 px-2 py-0.5 tabular-nums text-white/80">+{total - 1} más</span>
                )}
                <div onClick={stop}>
                    <Button
                        isIconOnly
                        variant="ghost"
                        size="sm"
                        aria-label="Cerrar"
                        onPress={onDismiss}
                        className="size-6 min-w-0 rounded-full text-white/50 hover:bg-white/10 hover:text-white"
                    >
                        <X className="size-3.5" />
                    </Button>
                </div>
            </div>

            {/* Cuerpo */}
            <div className="flex gap-3">
                <div
                    className="flex size-11 shrink-0 items-center justify-center rounded-full text-sm font-semibold text-white shadow-inner"
                    style={{ backgroundImage: avatarGradient(notification.title) }}
                >
                    {initials(notification.title)}
                </div>
                <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                        <h2 className="truncate text-base font-semibold leading-tight">{notification.title}</h2>
                        <CountBadge count={notification.count} />
                    </div>
                    {notification.message && (
                        <p className="mt-0.5 line-clamp-4 whitespace-pre-line text-sm leading-snug text-white/70">
                            {notification.message}
                        </p>
                    )}
                </div>
            </div>

            {/* Acciones */}
            <div className={`grid gap-2 ${canOpen ? "grid-cols-3" : "grid-cols-2"}`} onClick={stop}>
                <Button
                    variant="ghost"
                    size="sm"
                    fullWidth
                    onPress={onDismiss}
                    className="h-8 rounded-full bg-white/10 text-xs text-white hover:bg-white/20"
                >
                    Descartar
                </Button>
                <Button
                    variant="ghost"
                    size="sm"
                    fullWidth
                    onPress={onShowAll}
                    className="h-8 rounded-full bg-white/10 text-xs text-white hover:bg-white/20"
                >
                    Ver todas
                </Button>
                {canOpen && (
                    <Button
                        variant="ghost"
                        size="sm"
                        fullWidth
                        onPress={onOpen}
                        className="h-8 gap-1.5 rounded-full text-xs font-semibold text-black hover:brightness-110"
                        style={{ backgroundColor: accent }}
                    >
                        <ExternalLink className="size-3.5" />
                        Abrir
                    </Button>
                )}
            </div>
        </div>
    );
}
