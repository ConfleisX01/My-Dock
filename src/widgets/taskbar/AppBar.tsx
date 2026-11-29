import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { AnimatePresence, useMotionValue, useReducedMotion, useSpring, useTransform, type MotionValue } from "motion/react";
import * as motion from "motion/react-client";
import { Plus, Settings } from "lucide-react";
import { Button } from "@heroui/react";
import { useAccent } from "@/components/notification/accent";
import { belongsToApp } from "@/lib/app-badges";
import { activatePinned, launchPinned } from "@/lib/apps";
import { onColor } from "@/lib/color";
import { useDndStore } from "@/stores/dnd.store";
import { useNotificationMetaStore } from "@/stores/notification-meta.store";
import { useNotificationStore } from "@/stores/notification.store";
import { useTrimmedIcon } from "@/lib/icon-trim";
import { useAppsStore } from "@/stores/apps.store";
import { useScreenPanelStore } from "@/stores/screen-panel.store";
import { useWidgetsStore } from "@/stores/widgets.store";
import { useRunningApps } from "@/hooks/useRunningApps";
import type { AppBarMagnify, AppBarSize, PinnedApp, RunningInfo } from "@/types/apps";
import type { DockNotification } from "@/types/notification";

const SIZES: Record<AppBarSize, number> = { sm: 38, md: 46, lg: 56 };

// Lupa: tamaño máximo (bajo el cursor) respecto al normal y alcance, en iconos a cada lado
const MAGNIFY: Record<AppBarMagnify, number> = { off: 1, soft: 1.35, strong: 1.7 };
const MAGNIFY_REACH = 2.5;
const magnifySpring = { mass: 0.1, stiffness: 200, damping: 15 };

/**
 * Hueco de un icono que crece según lo cerca que esté el cursor (`mouseX`, Infinity = fuera de
 * la barra). Cambia de ancho y alto de verdad, no solo de escala: así los vecinos se apartan.
 */
function Magnified({ mouseX, size, scale, children }: {
    mouseX: MotionValue<number>;
    size: number;
    scale: number;
    children: ReactNode;
}) {
    const ref = useRef<HTMLDivElement>(null);
    const reach = size * MAGNIFY_REACH;
    // Distancia del cursor al centro de este icono (se mide en cada movimiento: el icono se mueve)
    const distance = useTransform(mouseX, (x) => {
        const box = ref.current?.getBoundingClientRect();
        return box && Number.isFinite(x) ? x - (box.left + box.width / 2) : Infinity;
    });
    const target = useTransform(distance, [-reach, 0, reach], [size, size * scale, size]); // fuera del alcance: size
    const animated = useSpring(target, magnifySpring);

    return (
        <motion.div ref={ref} className="flex shrink-0 items-end justify-center" style={{ width: animated, height: animated }}>
            {children}
        </motion.div>
    );
}

// Sin lupa (o con "reducir movimiento"): un hueco fijo
function Slot({ size, children }: { size: number; children: ReactNode }) {
    return <div className="flex shrink-0 items-end justify-center" style={{ width: size, height: size }}>{children}</div>;
}
const HIDE_DELAY_MS = 700; // margen para no esconderla al rozar el borde

function AppIcon({ app, size, mouseX, scale }: { app: PinnedApp; size: number; mouseX: MotionValue<number>; scale: number }) {
    const [launches, setLaunches] = useState(0); // cambia en cada clic: reinicia el rebote
    const [failed, setFailed] = useState(0);
    const openPanel = useScreenPanelStore((s) => s.open);
    const icon = useTrimmedIcon(app.icon);
    const running = useAppsStore((s) => s.running[app.target]);
    // Notificaciones de esta app que siguen en la lista (de nueva a vieja)
    const all = useNotificationStore((s) => s.notifications);
    const notifications = useMemo(() => all.filter((n) => belongsToApp(n, app)), [all, app]);

    // Clic: al frente si ya está abierta (como la barra de tareas); el rebote, solo al lanzarla
    const activate = async () => {
        const result = await activatePinned(app);
        if (!result.ok) setFailed((n) => n + 1);
        if (result.action === "launched") setLaunches((n) => n + 1);
    };

    // Clic central: otra instancia aunque ya esté abierta
    const launchNew = async () => {
        setLaunches((n) => n + 1);
        const result = await launchPinned(app);
        if (!result.ok) setFailed((n) => n + 1);
    };

    return (
        <div
            className="group relative flex flex-col items-center"
            // Clic derecho: gestionar la barra (en el contenedor: el Button de HeroUI no reenvía onContextMenu)
            onContextMenu={(e) => {
                e.preventDefault();
                openPanel("apps");
            }}
            // Clic central: nueva instancia (sin el desplazamiento automático de Chromium)
            onMouseDown={(e) => e.button === 1 && e.preventDefault()}
            onAuxClick={(e) => {
                if (e.button !== 1) return;
                e.preventDefault();
                void launchNew();
            }}
        >
            {/* Nombre al pasar el puntero */}
            <span className="pointer-events-none absolute -top-8 whitespace-nowrap rounded-lg border border-(--pill-border) pill-surface px-2 py-0.5 text-[11px] text-(--pill-fg) opacity-0 backdrop-blur-xl transition-opacity duration-150 group-hover:opacity-100">
                {app.name}
            </span>

            <IconSlot size={size} mouseX={mouseX} scale={scale}>
                <Button
                    variant="ghost"
                    isIconOnly
                    aria-label={
                        (running
                            ? `${app.name}, abierta${running.windows > 1 ? ` (${running.windows} ventanas)` : ""}${running.active ? ", en primer plano" : ""}`
                            : `Abrir ${app.name}`) +
                        (notifications.length ? `, ${notifications.length} ${notifications.length === 1 ? "notificación" : "notificaciones"}` : "")
                    }
                    onPress={() => void activate()}
                    className={`size-full min-w-0 rounded-[28%] p-0 hover:bg-pill-fg/10 ${
                        scale > 1 ? "" : "transition-transform duration-200 ease-out hover:-translate-y-1.5 hover:scale-110"
                    }`}
                >
                    <motion.span
                        key={`${launches}-${failed}`}
                        className="flex size-full items-center justify-center"
                        animate={
                            failed && launches === failed
                                ? { x: [0, -5, 5, -4, 4, 0] } // falló: tiembla
                                : launches
                                  ? { y: [0, -12, 0, -5, 0] } // lanzada: rebota
                                  : {}
                        }
                        transition={{ duration: 0.6, ease: "easeOut" }}
                    >
                        {icon ? (
                            <img src={icon} alt="" draggable={false} className="size-[78%] object-contain drop-shadow-md" />
                        ) : (
                            <span className="flex size-[78%] items-center justify-center rounded-[28%] bg-pill-fg/15 text-sm font-semibold text-pill-fg">
                                {app.name.slice(0, 1).toUpperCase()}
                            </span>
                        )}
                    </motion.span>
                </Button>
            </IconSlot>

            <RunningIndicator running={running} />
            <AnimatePresence>
                {notifications.length > 0 && <AppBadge key="badge" notifications={notifications} />}
            </AnimatePresence>
        </div>
    );
}

/**
 * Contador de notificaciones en la esquina del icono, con el color de la app (el de su aviso
 * más reciente). Con No molestar se apaga, como el de la píldora de notificaciones.
 */
function AppBadge({ notifications }: { notifications: DockNotification[] }) {
    const latest = notifications[0];
    const icon = useNotificationMetaStore((s) => (latest.appId ? s.icons[latest.appId] : undefined));
    const accent = useAccent(latest, icon);
    const dnd = useDndStore((s) => s.active);
    const count = notifications.length;

    return (
        <motion.span
            aria-hidden // el número ya va en la etiqueta del botón
            initial={{ scale: 0, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            exit={{ scale: 0, opacity: 0 }}
            transition={{ type: "spring", duration: 0.35, bounce: 0.45 }}
            className={`pointer-events-none absolute -right-1 -top-1 z-10 flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-[10px] font-semibold tabular-nums shadow-md shadow-black/30 ring-2 ring-(--pill-bg) ${dnd ? "bg-pill-fg/25" : ""}`}
            style={dnd ? undefined : { background: accent, color: onColor(accent) }}
        >
            {/* Cambia el número: pequeño rebote para que se note */}
            <motion.span
                key={count}
                initial={{ scale: 1.4 }}
                animate={{ scale: 1 }}
                transition={{ type: "spring", duration: 0.3, bounce: 0.5 }}
                className={dnd ? "text-pill-fg" : undefined}
            >
                {count > 9 ? "9+" : count}
            </motion.span>
        </motion.span>
    );
}

/**
 * Debajo del icono, como en la barra de tareas: un punto por ventana abierta (hasta 3) y, si
 * tiene la ventana activa, una raya más larga con el color de acento.
 */
function RunningIndicator({ running }: { running?: RunningInfo }) {
    const dots = running && !running.active ? Math.min(running.windows, 3) : 0;
    return (
        <span aria-hidden className="pointer-events-none absolute -bottom-1.5 flex h-1 items-center gap-0.5">
            <span
                className={`h-1 rounded-full bg-pill-accent transition-all duration-300 ${
                    running?.active ? "w-4 opacity-100" : "w-0 opacity-0"
                }`}
            />
            {Array.from({ length: dots }, (_, i) => (
                <span key={i} className="size-1 rounded-full bg-pill-fg/55" />
            ))}
        </span>
    );
}

function IconSlot({ size, mouseX, scale, children }: { size: number; mouseX: MotionValue<number>; scale: number; children: ReactNode }) {
    return scale > 1 ? (
        <Magnified mouseX={mouseX} size={size} scale={scale}>{children}</Magnified>
    ) : (
        <Slot size={size}>{children}</Slot>
    );
}

/**
 * Barra de apps fijadas en la parte inferior del monitor del dock: acceso directo a las
 * aplicaciones de uso diario. Se gestiona en Configuración › Apps (o con clic derecho).
 */
export function AppBar() {
    const pinned = useAppsStore((s) => s.pinned);
    const { visible, size, autoHide, magnify } = useAppsStore((s) => s.settings);
    useRunningApps(visible);
    const reducedMotion = useReducedMotion();
    const scale = reducedMotion ? 1 : MAGNIFY[magnify ?? "soft"];
    // Posición X del cursor sobre la barra (Infinity = fuera): la usan los iconos para la lupa
    const mouseX = useMotionValue(Infinity);
    const openPanel = useScreenPanelStore((s) => s.open);
    const [revealed, setRevealed] = useState(false);
    const hideTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

    useEffect(() => () => clearTimeout(hideTimer.current), []);

    if (!visible) return null;

    const px = SIZES[size];
    const expanded = !autoHide || revealed;

    const reveal = () => {
        clearTimeout(hideTimer.current);
        setRevealed(true);
    };
    const scheduleHide = () => {
        clearTimeout(hideTimer.current);
        hideTimer.current = setTimeout(() => setRevealed(false), HIDE_DELAY_MS);
    };

    return (
        <div className="pointer-events-none flex w-full justify-center pb-3">
            <AnimatePresence mode="wait" initial={false}>
                {expanded ? (
                    <motion.div
                        key="bar"
                        data-interactive
                        initial={{ y: 24, opacity: 0, scale: 0.96 }}
                        animate={{ y: 0, opacity: 1, scale: 1 }}
                        exit={{ y: 24, opacity: 0, scale: 0.96 }}
                        transition={{ type: "spring", duration: 0.45, bounce: 0.25 }}
                        onPointerEnter={autoHide ? reveal : undefined}
                        onPointerMove={scale > 1 ? (e) => mouseX.set(e.clientX) : undefined}
                        onPointerLeave={() => {
                            mouseX.set(Infinity);
                            if (autoHide) scheduleHide();
                        }}
                        className="pill-scope pointer-events-auto flex items-end gap-1.5 rounded-[24px] text-(--pill-fg) border border-(--pill-border) pill-surface p-2 shadow-2xl shadow-black/40 backdrop-blur-xl"
                    >
                        {pinned.length === 0 && (
                            <span className="px-3 text-xs text-(--pill-fg) opacity-60">Añade tus apps a la barra</span>
                        )}
                        {pinned.map((app) => (
                            <AppIcon key={app.id} app={app} size={px} mouseX={mouseX} scale={scale} />
                        ))}

                        {pinned.length > 0 && <span aria-hidden className="mx-1 self-stretch border-l border-pill-fg/10" />}
                        {/* Configuración aquí y no arriba: deja más sitio a las píldoras (ver SettingsWidget) */}
                        <IconSlot size={px} mouseX={mouseX} scale={scale}>
                            <Button
                                variant="ghost"
                                isIconOnly
                                aria-label="Configuración"
                                onPress={() => {
                                    useWidgetsStore.getState().close(); // cierra la píldora que estuviera abierta
                                    openPanel();
                                }}
                                className="size-full min-w-0 rounded-[28%] text-(--pill-fg) opacity-60 hover:bg-pill-fg/10 hover:opacity-100"
                            >
                                <Settings className="size-5" />
                            </Button>
                        </IconSlot>
                        <IconSlot size={px} mouseX={mouseX} scale={scale}>
                            <Button
                                variant="ghost"
                                isIconOnly
                                aria-label="Añadir o gestionar apps"
                                onPress={() => openPanel("apps")}
                                className="size-full min-w-0 rounded-[28%] text-(--pill-fg) opacity-60 hover:bg-pill-fg/10 hover:opacity-100"
                            >
                                <Plus className="size-5" />
                            </Button>
                        </IconSlot>
                    </motion.div>
                ) : (
                    // Oculta: una pestaña fina; pasar el puntero muestra la barra
                    <motion.div
                        key="handle"
                        data-interactive
                        initial={{ opacity: 0 }}
                        animate={{ opacity: 1 }}
                        exit={{ opacity: 0 }}
                        onPointerEnter={reveal}
                        className="pointer-events-auto flex h-5 w-44 items-end justify-center pb-0.5"
                    >
                        <span className="h-1.5 w-24 rounded-full border border-(--pill-border) pill-surface backdrop-blur-xl" />
                    </motion.div>
                )}
            </AnimatePresence>
        </div>
    );
}
