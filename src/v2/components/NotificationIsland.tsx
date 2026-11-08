"use client";

import { Bell, Mail, MessageCircle, MessagesSquare, Send, X, type LucideIcon } from "lucide-react";
import { AnimatePresence, MotionConfig, animate, useMotionValue, type MotionValue } from "motion/react";
import * as motion from "motion/react-client";
import { useEffect, useRef, useState, type MouseEvent } from "react";
import { useDockStore } from "@/features/dock/store/dock.store";
import type { DockNotification } from "@/features/dock/types";
import { useSettingsStore } from "../store/settings.store";
import { TOAST_ID, useToastStore } from "../store/toast.store";
import { useWidgetsStore } from "../store/widgets.store";

// ---------------------------------------------------------------------------
// Apariencia por aplicación de origen
// ---------------------------------------------------------------------------

interface AppStyle {
    icon: LucideIcon;
    color: string;
}

const APPS: (AppStyle & { match: RegExp })[] = [
    { match: /whatsapp/i, icon: MessageCircle, color: "#22c55e" },
    { match: /telegram/i, icon: Send, color: "#0ea5e9" },
    { match: /discord|slack|teams/i, icon: MessagesSquare, color: "#6366f1" },
    { match: /mail|gmail|outlook/i, icon: Mail, color: "#ef4444" },
];

const FALLBACK_APP: AppStyle = { icon: Bell, color: "#71717a" };

function resolveApp(source?: string): AppStyle {
    return (source && APPS.find((a) => a.match.test(source))) || FALLBACK_APP;
}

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

const spring = { type: "spring", duration: 0.55, bounce: 0.25 } as const;

const islandMotion = {
    initial: { opacity: 0, y: -28, scale: 0.8, filter: "blur(10px)" },
    animate: { opacity: 1, y: 0, scale: 1, filter: "blur(0px)" },
    exit: {
        opacity: 0,
        y: -20,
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

export default function NotificationIsland() {
    const notification = useToastStore((s) => s.current);
    const seq = useToastStore((s) => s.seq);
    const total = useDockStore((s) => s.notifications.length);
    const dismiss = useDockStore((s) => s.dismissNotification);
    const durationMs = useSettingsStore((s) => s.notifications.durationMs);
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
        if (!visible) return;
        progress.set(1);
        const controls = animate(progress, 0, {
            duration: durationMs / 1000,
            ease: "linear",
            onComplete: () => closeWidget(TOAST_ID),
        });
        timer.current = controls;
        return () => controls.stop();
    }, [visible, seq, durationMs, progress, closeWidget]);

    // Pausa mientras el cursor está encima (también tras un aviso nuevo)
    useEffect(() => {
        if (hovered) timer.current?.pause();
        else timer.current?.play();
    }, [hovered, seq]);

    return (
        <MotionConfig reducedMotion="user">
            <div className="pointer-events-none absolute inset-x-0 top-2 z-20 flex justify-center">
                <AnimatePresence onExitComplete={() => setHovered(false)}>
                    {notification && (
                        <Island
                            key="island"
                            notification={notification}
                            seq={seq}
                            total={total}
                            expanded={expanded}
                            progress={progress}
                            onToggle={() => setExpandedSeq(expanded ? null : seq)}
                            onHoverChange={setHovered}
                            onDismiss={() => {
                                dismiss(notification.id);
                                closeWidget(TOAST_ID);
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
    expanded: boolean;
    progress: MotionValue<number>;
    onToggle: () => void;
    onHoverChange: (hovered: boolean) => void;
    onDismiss: () => void;
    onShowAll: () => void;
}

function Island({
    notification, seq, total, expanded, progress, onToggle, onHoverChange, onDismiss, onShowAll,
}: IslandProps) {
    const app = resolveApp(notification.source);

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
            style={{ borderRadius: expanded ? 24 : 28 }}
            className={`pointer-events-auto relative cursor-pointer overflow-hidden border border-(--pill-border) bg-(--pill-bg) text-(--pill-fg) shadow-2xl shadow-black/40 backdrop-blur-xl ${
                expanded ? "w-[380px]" : "w-[340px]"
            }`}
        >
            <AnimatePresence mode="popLayout" initial={false}>
                <motion.div key={`${expanded ? "e" : "c"}-${seq}`} layout="position" {...contentMotion}>
                    {expanded ? (
                        <ExpandedView
                            notification={notification}
                            app={app}
                            total={total}
                            onDismiss={onDismiss}
                            onShowAll={onShowAll}
                        />
                    ) : (
                        <CompactView notification={notification} app={app} />
                    )}
                </motion.div>
            </AnimatePresence>

            {/* Tiempo restante del aviso */}
            <motion.div
                aria-hidden
                className="absolute inset-x-0 bottom-0 h-0.5 origin-left opacity-70"
                style={{ scaleX: progress, backgroundColor: app.color }}
            />
        </motion.div>
    );
}

function AppIcon({ app, className = "" }: { app: AppStyle; className?: string }) {
    const Icon = app.icon;
    return (
        <div
            className={`flex shrink-0 items-center justify-center text-white ${className}`}
            style={{ backgroundColor: app.color }}
        >
            <Icon className="size-[55%]" />
        </div>
    );
}

function CountBadge({ count }: { count?: number }) {
    if ((count ?? 1) <= 1) return null;
    return (
        <span className="rounded-full bg-white/15 px-1.5 text-[10px] font-medium tabular-nums">×{count}</span>
    );
}

function CompactView({ notification, app }: { notification: DockNotification; app: AppStyle }) {
    return (
        <div className="flex h-[54px] items-center gap-3 pl-2 pr-4">
            <AppIcon app={app} className="size-9 rounded-full" />

            <div className="min-w-0 flex-1 leading-tight">
                <div className="flex items-center gap-1.5">
                    <p className="truncate text-[13px] font-semibold">{notification.title}</p>
                    <CountBadge count={notification.count} />
                </div>
                {notification.message && (
                    <p className="truncate text-xs opacity-60">{notification.message}</p>
                )}
            </div>

            <div className="flex shrink-0 flex-col items-end text-[10px] leading-tight opacity-50">
                <span className="max-w-20 truncate font-medium">{notification.source ?? "Sistema"}</span>
                <span>ahora</span>
            </div>
        </div>
    );
}

interface ExpandedViewProps {
    notification: DockNotification;
    app: AppStyle;
    total: number;
    onDismiss: () => void;
    onShowAll: () => void;
}

function ExpandedView({ notification, app, total, onDismiss, onShowAll }: ExpandedViewProps) {
    // Evita que los botones colapsen la isla
    const action = (fn: () => void) => (e: MouseEvent) => {
        e.stopPropagation();
        fn();
    };

    return (
        <div className="flex flex-col gap-3 p-4">
            {/* Cabecera: app, hora, pendientes, cerrar */}
            <div className="flex items-center gap-2 text-[11px]">
                <AppIcon app={app} className="size-5 rounded-md" />
                <span className="truncate font-medium uppercase tracking-wide opacity-70">
                    {notification.source ?? "Notificación"}
                </span>
                <span className="opacity-40">· ahora</span>
                <div className="flex-1" />
                {total > 1 && (
                    <span className="rounded-full bg-white/10 px-2 py-0.5 tabular-nums opacity-80">
                        +{total - 1} más
                    </span>
                )}
                <button
                    type="button"
                    aria-label="Cerrar"
                    onClick={action(onDismiss)}
                    className="rounded-full p-1 opacity-50 transition hover:bg-white/10 hover:opacity-100"
                >
                    <X className="size-3.5" />
                </button>
            </div>

            {/* Cuerpo */}
            <div className="flex gap-3">
                <div
                    className="flex size-10 shrink-0 items-center justify-center rounded-full text-sm font-semibold text-white shadow-inner"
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
                        <p className="mt-0.5 line-clamp-4 whitespace-pre-line text-sm leading-snug opacity-70">
                            {notification.message}
                        </p>
                    )}
                </div>
            </div>

            {/* Acciones */}
            <div className="grid grid-cols-2 gap-2">
                <button
                    type="button"
                    onClick={action(onDismiss)}
                    className="rounded-full bg-white/10 py-1.5 text-xs font-medium transition-colors hover:bg-white/20"
                >
                    Descartar
                </button>
                <button
                    type="button"
                    onClick={action(onShowAll)}
                    className="rounded-full py-1.5 text-xs font-medium text-white transition hover:brightness-110"
                    style={{ backgroundColor: app.color }}
                >
                    Ver todas
                </button>
            </div>
        </div>
    );
}
