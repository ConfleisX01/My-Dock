import { ExternalLink, Flag, X } from "lucide-react";
import { AnimatePresence, MotionConfig, animate, useMotionValue, type MotionValue, type PanInfo } from "motion/react";
import * as motion from "motion/react-client";
import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type MouseEvent } from "react";
import { Button } from "@heroui/react";
import { AppAvatar } from "@/components/notification/AppAvatar";
import { IslandSurface } from "@/components/notification/IslandSurface";
import { useAccent } from "@/components/notification/accent";
import { TimeAgo } from "@/components/TimeAgo";
import { OBSERVE_SKIP } from "@/lib/observe";
import { canOpenNotification, openNotificationApp } from "@/lib/notifications";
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

// Hacia dónde se fue el aviso: al deslizarlo, la salida sigue el gesto
type ExitDirection = "up" | "left" | "right" | null;

const exitEase = { duration: 0.22, ease: [0.4, 0, 1, 1] } as const;

// Cae desde arriba con rebote y se aclara; sale hacia arriba, o hacia el lado al que se lanzó
const islandVariants = {
    initial: { opacity: 0, x: 0, y: -48, scale: 0.6, filter: "blur(12px)" },
    visible: { opacity: 1, x: 0, y: 0, scale: 1, filter: "blur(0px)" },
    exit: (direction: ExitDirection) =>
        direction === "left" || direction === "right"
            ? { opacity: 0, x: direction === "left" ? -360 : 360, filter: "blur(4px)", transition: exitEase }
            : {
                  opacity: 0,
                  y: direction === "up" ? -120 : -24,
                  scale: direction === "up" ? 0.9 : 0.85,
                  filter: "blur(8px)",
                  transition: exitEase,
              },
};

// Cola: tarjetas que asoman por debajo y cuánto duran los avisos que vuelven de ella
const MAX_GHOSTS = 2;
const QUEUED_FACTOR = 0.6;
const QUEUED_MIN_MS = 2500;

// Deslizar: distancia (px) o velocidad (px/s) a partir de la que el gesto cuenta
const SWIPE_DISTANCE = 48;
const SWIPE_VELOCITY = 450;

function swipeDirection({ offset, velocity }: PanInfo): ExitDirection {
    if (offset.y < -SWIPE_DISTANCE || velocity.y < -SWIPE_VELOCITY) return "up";
    if (Math.abs(offset.x) > SWIPE_DISTANCE * 2 || Math.abs(velocity.x) > SWIPE_VELOCITY) {
        return offset.x < 0 ? "left" : "right";
    }
    return null;
}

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
    const queue = useToastStore((s) => s.queue);
    const fromQueue = useToastStore((s) => s.fromQueue);
    const total = useNotificationStore((s) => s.notifications.length);
    const dismiss = useNotificationStore((s) => s.dismissNotification);
    const durationMs = useSettingsStore((s) => s.notifications.durationMs);
    const effect = useSettingsStore((s) => s.notifications.effect);
    const openWidget = useWidgetsStore((s) => s.open);
    const closeWidget = useWidgetsStore((s) => s.close);

    // Se guarda el seq expandido para que cada aviso nuevo empiece compacto sin un efecto extra
    const [expandedSeq, setExpandedSeq] = useState<number | null>(null);
    const [hovered, setHovered] = useState(false);
    const [focusedIn, setFocusedIn] = useState(false); // navegando con el teclado dentro de la isla
    const [exitDirection, setExitDirection] = useState<ExitDirection>(null);
    const expanded = expandedSeq === seq;
    const paused = hovered || focusedIn;

    // 1 -> 0 durante la vida del aviso: alimenta la barra y dispara el cierre
    const progress = useMotionValue(1);
    const timer = useRef<ReturnType<typeof animate> | null>(null);
    const pausedRef = useRef(paused);
    const visible = notification !== null;

    useEffect(() => {
        pausedRef.current = paused;
    });

    // Cierra la isla, o pasa al siguiente aviso de la cola si queda alguno
    const advance = useCallback(() => {
        const lookup = (id: string) => useNotificationStore.getState().notifications.find((n) => n.id === id);
        if (!useToastStore.getState().next(lookup)) closeWidget(TOAST_ID);
    }, [closeWidget]);

    useEffect(() => {
        if (!visible || sticky) return; // la prioridad espera a que la atiendas
        progress.set(1);
        // Los que vuelven de la cola ya se vieron un momento: duran menos
        const ms = fromQueue ? Math.max(QUEUED_MIN_MS, durationMs * QUEUED_FACTOR) : durationMs;
        const controls = animate(progress, 0, {
            duration: ms / 1000,
            ease: "linear",
            onComplete: advance,
        });
        // Se reinicia también al cambiar la duración o la prioridad: si el puntero sigue encima,
        // empieza en pausa (si no, el aviso se iba con el cursor encima)
        if (pausedRef.current) controls.pause();
        timer.current = controls;
        return () => controls.stop();
    }, [visible, sticky, seq, fromQueue, durationMs, progress, advance]);

    // Pausa mientras el cursor está encima o tiene el foco (también tras un aviso nuevo)
    useEffect(() => {
        if (paused) timer.current?.pause();
        else timer.current?.play();
    }, [paused, seq]);

    // Ocultar todo (Escape, deslizar hacia arriba, abrir la app): la cola también se va. Los avisos
    // siguen en el historial
    const close = () => closeWidget(TOAST_ID);

    return (
        <MotionConfig reducedMotion="user">
            {/* top-14 (56 px): debajo de la barra de píldoras, a la misma altura que la isla de actividad */}
            <div className="pointer-events-none absolute inset-x-0 top-14 z-20 flex justify-center">
                {/* Lectores de pantalla: anuncia cada aviso que llega sin moverle el foco a nadie */}
                <p className="sr-only" aria-live="polite">
                    {notification &&
                        `${notification.source ?? "Notificación"}: ${notification.title}${notification.message ? `. ${notification.message}` : ""}`}
                </p>
                <div className="relative">
                    {/* Avisos en cola asomando por debajo (con la isla expandida se tapan: ahí se cuentan) */}
                    <AnimatePresence>
                        {notification &&
                            !expanded &&
                            queue.slice(0, MAX_GHOSTS).map((q, i) => (
                                <QueuedCard key={q.notification.id} notification={q.notification} depth={i + 1} />
                            ))}
                    </AnimatePresence>
                    <AnimatePresence
                        custom={exitDirection} // el aviso que sale ya no recibe props: se le pasa aquí
                        onExitComplete={() => {
                            setHovered(false);
                            setFocusedIn(false);
                            setExitDirection(null);
                        }}
                    >
                        {notification && (
                            <Island
                                key="island"
                                notification={notification}
                                seq={seq}
                                total={total}
                                queued={queue.length}
                                effect={effect}
                                sticky={sticky}
                                expanded={expanded}
                                progress={progress}
                                onToggle={() => setExpandedSeq(expanded ? null : seq)}
                                onHoverChange={setHovered}
                                onFocusChange={setFocusedIn}
                                onClose={close}
                                // Descartar este aviso: si hay más en cola, pasa al siguiente
                                onDismiss={() => {
                                    dismiss(notification.id);
                                    advance();
                                }}
                                // Arriba: se oculta todo (sigue en la lista) · a un lado: se descarta este
                                onSwipe={(direction) => {
                                    if (direction === "up") {
                                        setExitDirection("up");
                                        close();
                                        return;
                                    }
                                    dismiss(notification.id);
                                    // Último de la cola: sale hacia ese lado; si no, vuelve con el siguiente
                                    if (useToastStore.getState().queue.length === 0) setExitDirection(direction);
                                    advance();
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
    queued: number; // avisos en cola detrás de este
    effect: NotificationEffect;
    sticky: boolean;
    expanded: boolean;
    progress: MotionValue<number>;
    onToggle: () => void;
    onHoverChange: (hovered: boolean) => void;
    onFocusChange: (focused: boolean) => void;
    onClose: () => void;
    onDismiss: () => void;
    onSwipe: (direction: Exclude<ExitDirection, null>) => void;
    onOpen: () => void;
    onShowAll: () => void;
}

function Island({
    notification, seq, total, queued, effect, sticky, expanded, progress, onToggle, onHoverChange, onFocusChange, onClose, onDismiss, onSwipe, onOpen, onShowAll,
}: IslandProps) {
    // Tras arrastrar, el navegador dispara igualmente un clic al soltar: no debe expandirla
    const dragged = useRef(false);
    const icon = useNotificationMetaStore((s) => (notification.appId ? s.icons[notification.appId] : undefined));
    const accent = useAccent(notification, icon);

    const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
        if (e.key === "Escape") {
            e.preventDefault(); // useKeyboardFocus no debe salir además del modo teclado
            onClose();
        } else if (e.key === "Delete" && e.target === e.currentTarget) {
            e.preventDefault(); // Supr: lo mismo que deslizarla a un lado
            onDismiss();
        } else if ((e.key === "Enter" || e.key === " ") && e.target === e.currentTarget) {
            e.preventDefault(); // solo sobre la isla, no sobre sus botones
            onToggle();
        }
    };

    return (
        <motion.div
            data-interactive
            layout
            variants={islandVariants}
            initial="initial"
            animate="visible"
            exit="exit"
            transition={{ ...spring, layout: spring }}
            whileTap={expanded ? undefined : { scale: 0.97 }}
            // Deslizar: hacia arriba la oculta, a un lado la descarta. Con elasticidad para que
            // se note el tirón; si no llega al umbral, vuelve a su sitio
            drag
            dragDirectionLock
            dragSnapToOrigin
            dragConstraints={{ top: 0, bottom: 0, left: 0, right: 0 }}
            dragElastic={{ top: 0.6, bottom: 0.08, left: 0.5, right: 0.5 }}
            whileDrag={{ scale: 0.98, cursor: "grabbing" }}
            // Se reinicia al pulsar: si se soltó fuera de la isla no hubo clic que la consumiera
            onPointerDown={() => {
                dragged.current = false;
            }}
            onDragStart={() => {
                dragged.current = true;
            }}
            onDragEnd={(_e, info) => {
                const direction = swipeDirection(info);
                if (direction) onSwipe(direction);
            }}
            onClick={() => {
                if (dragged.current) {
                    dragged.current = false;
                    return;
                }
                onToggle();
            }}
            onKeyDown={onKeyDown}
            onMouseEnter={() => onHoverChange(true)}
            onMouseLeave={() => onHoverChange(false)}
            onFocus={() => onFocusChange(true)}
            onBlur={(e) => !e.currentTarget.contains(e.relatedTarget) && onFocusChange(false)}
            // Compacta es un botón (Enter la expande); expandida, un grupo con sus acciones
            role={expanded ? "group" : "button"}
            tabIndex={0}
            aria-expanded={expanded}
            aria-label={`Notificación de ${notification.source ?? "Sistema"}: ${notification.title}`}
            style={{ borderRadius: expanded ? 26 : 34 }}
            className={`pointer-events-auto relative isolate cursor-pointer text-white shadow-2xl shadow-black/50 outline-none focus-visible:ring-2 focus-visible:ring-white/70 focus-visible:ring-offset-2 focus-visible:ring-offset-transparent ${
                expanded ? "w-[420px]" : "w-[380px]"
            }`}
        >
            <IslandSurface accent={accent} effect={effect} sticky={sticky} replayKey={seq}>
                <AnimatePresence mode="popLayout" initial={false}>
                    <motion.div key={`${expanded ? "e" : "c"}-${seq}`} layout="position" {...contentMotion}>
                        {expanded ? (
                            <ExpandedView
                                queued={queued}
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
                        {...OBSERVE_SKIP} // cambia en cada fotograma sin mover la isla
                        className="absolute inset-x-0 bottom-0 h-[3px] origin-left"
                        style={{ scaleX: progress, background: `linear-gradient(90deg, transparent, ${accent})` }}
                    />
                )}
            </IslandSurface>
        </motion.div>
    );
}

/**
 * Aviso en cola: el borde inferior de una tarjeta con el color de su app, asomando por debajo de
 * la isla. Cuanto más atrás (depth), más estrecha, más baja y más tenue.
 */
function QueuedCard({ notification, depth }: { notification: DockNotification; depth: number }) {
    const icon = useNotificationMetaStore((s) => (notification.appId ? s.icons[notification.appId] : undefined));
    const accent = useAccent(notification, icon);

    return (
        <motion.div
            aria-hidden
            initial={{ opacity: 0, y: 0, scaleX: 1 }}
            animate={{ opacity: depth === 1 ? 0.8 : 0.5, y: depth * 7, scaleX: 1 - depth * 0.05 }}
            exit={{ opacity: 0, y: 0, transition: { duration: 0.15 } }}
            transition={spring}
            className="pointer-events-none absolute inset-x-0 top-0 h-[67px] rounded-[34px] border shadow-lg shadow-black/40"
            style={{
                zIndex: -depth,
                background: `color-mix(in srgb, ${accent} 16%, rgb(9 9 11 / 0.94))`,
                borderColor: `color-mix(in srgb, ${accent} 35%, transparent)`,
            }}
        />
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
                <span className="text-white/45"><TimeAgo at={notification.receivedAt} /></span>
            </div>
        </div>
    );
}

function ExpandedView({ notification, icon, accent, sticky, total, queued, onDismiss, onOpen, onShowAll }: ViewProps & {
    queued: number;
    total: number;
    onDismiss: () => void;
    onOpen: () => void;
    onShowAll: () => void;
}) {
    // Evita que los clics en los botones colapsen la isla
    const stop = (e: MouseEvent) => e.stopPropagation();
    const canOpen = canOpenNotification(notification);

    return (
        <div className="flex flex-col gap-3 p-4">
            {/* Cabecera: app, hora, pendientes, cerrar */}
            <div className="flex items-center gap-2 text-[11px]">
                <AppAvatar icon={icon} source={notification.source} accent={accent} size={20} />
                <span className="truncate font-semibold uppercase tracking-wide" style={{ color: accent }}>
                    {notification.source ?? "Notificación"}
                </span>
                <span className="text-white/40">· <TimeAgo at={notification.receivedAt} /></span>
                {sticky && <PriorityBadge accent={accent} />}
                <div className="flex-1" />
                {/* La cola importa más (van a aparecer a continuación); si no hay, el resto del historial */}
                {queued > 0 ? (
                    <span
                        className="rounded-full px-2 py-0.5 tabular-nums text-white/90"
                        style={{ background: `color-mix(in srgb, ${accent} 25%, transparent)` }}
                    >
                        {queued} en cola
                    </span>
                ) : (
                    total > 1 && (
                        <span className="rounded-full bg-white/10 px-2 py-0.5 tabular-nums text-white/80">+{total - 1} más</span>
                    )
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
