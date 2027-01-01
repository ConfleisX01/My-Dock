import { createContext, useContext, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { AnimatePresence, useMotionValue, useReducedMotion, useSpring, useTransform, type MotionValue } from "motion/react";
import * as motion from "motion/react-client";
import { ChevronDown, ChevronLeft, ChevronRight, ChevronUp, FolderOpen, LayoutGrid, Minus, Pin, Search, Settings, Trash2, X, type LucideIcon } from "lucide-react";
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
import type { RecycleBinState } from "@/hooks/useSystemFeeds";
import type { AppBarMagnify, OpenWindow, PinnedApp, RunningInfo, WindowAction } from "@/types/apps";
import { barRadius, SIZES } from "./bar-size";
import { DesktopStrip, TaskbarBattery, TaskbarClock } from "./SystemItems";
import { justDragged, useReorder } from "./useReorder";
import { usePreview } from "./usePreview";
import { onPointerIn, onPointerOut } from "@/lib/pointer-out";
import { OBSERVE_SKIP } from "@/lib/observe";
import { WindowPreviews } from "./WindowPreviews";
import { TrayInline, TrayOverflow } from "./TrayItems";
import type { DockNotification } from "@/types/notification";
import type { ScreenSection } from "@/stores/screen-panel.store";
import type { BatteryState, TaskbarAlign, TaskbarEdge, TrayClick, TrayIconInfo } from "@/types/taskbar";


/** Radio de los hombros del notch (px) */
const NOTCH_R = 16;

/** Hombro del notch: un cuadrado junto a la barra con un cuarto de círculo recortado */
interface Shoulder {
    top?: number;
    bottom?: number;
    left?: number;
    right?: number;
    /** Centro del recorte (posición CSS dentro del cuadrado) */
    at: string;
}

/**
 * Clases de cada borde (literales: Tailwind solo genera las que ve escritas). La barra crece y
 * se anima hacia dentro de la pantalla; el nombre de la app sale por el lado de dentro.
 */
const EDGES = {
    bottom: {
        vertical: false,
        wrap: "flex-row items-end pb-2",
        bar: "flex-row items-end",
        slot: "items-end justify-center",
        tip: "-top-8",
        // Los puntos de las abiertas: dentro de su hueco, junto al borde de la pantalla
        indicator: "bottom-0.5 h-1 flex-row",
        separator: "mx-0.5 w-px self-center",
        separatorAxis: "height" as "width" | "height",
        handle: "h-5 w-44 items-end justify-center pb-0.5",
        handleBar: "h-1.5 w-24",
        enter: { y: 24 },
        bounce: { y: [0, -12, 0, -5, 0] },
        popover: "bottom-full mb-3",
        preview: "bottom-full pb-3", // relleno, no margen: el hueco hasta el icono también es suyo
        trayIcon: ChevronUp as LucideIcon, // la bandeja asoma por el lado de dentro
        // Lupa: el icono crece desde el borde sin mover nada (el hueco y la barra no cambian). Lo
        // que sale de él (rótulo, menús, vistas previas) se aparta lo que crece; la franja de
        // encima cuenta como de la barra mientras el puntero está en ella
        origin: "50% 100%",
        away: (px: number): CSSProperties => ({ marginBottom: px }),
        awayPad: (px: number): CSSProperties => ({ paddingBottom: px }),
        tipAway: (px: number): CSSProperties => ({ marginTop: -px }),
        zone: "inset-x-0 bottom-full",
        zoneAxis: "height" as "width" | "height",
        // Forma notch: pegada al borde, redondeada solo por dentro y con "hombros" curvos
        flushWrap: "flex-row items-end",
        notchBar: "rounded-t-[22px] rounded-b-none border border-b-0",
        shoulders: [{ bottom: 0, left: -NOTCH_R, at: "0 0" }, { bottom: 0, right: -NOTCH_R, at: "100% 0" }] as Shoulder[],
    },
    top: {
        vertical: false,
        wrap: "flex-row items-start pt-2",
        bar: "flex-row items-start",
        slot: "items-start justify-center",
        tip: "top-full mt-2",
        indicator: "top-0.5 h-1 flex-row",
        separator: "mx-0.5 w-px self-center",
        separatorAxis: "height" as "width" | "height",
        handle: "h-5 w-44 items-start justify-center pt-0.5",
        handleBar: "h-1.5 w-24",
        enter: { y: -24 },
        bounce: { y: [0, 12, 0, 5, 0] },
        popover: "top-full mt-3",
        preview: "top-full pt-3",
        trayIcon: ChevronDown as LucideIcon,
        origin: "50% 0%",
        away: (px: number): CSSProperties => ({ marginTop: px }),
        awayPad: (px: number): CSSProperties => ({ paddingTop: px }),
        tipAway: (px: number): CSSProperties => ({ marginTop: 8 + px }),
        zone: "inset-x-0 top-full",
        zoneAxis: "height" as "width" | "height",
        flushWrap: "flex-row items-start",
        notchBar: "rounded-b-[22px] rounded-t-none border border-t-0",
        shoulders: [{ top: 0, left: -NOTCH_R, at: "0 100%" }, { top: 0, right: -NOTCH_R, at: "100% 100%" }] as Shoulder[],
    },
    left: {
        vertical: true,
        wrap: "flex-col items-start pl-2",
        bar: "flex-col items-start",
        slot: "items-center justify-start",
        tip: "left-full top-1/2 ml-3 -translate-y-1/2",
        indicator: "left-0.5 top-1/2 w-1 -translate-y-1/2 flex-col",
        separator: "my-0.5 h-px self-center",
        separatorAxis: "width" as "width" | "height",
        handle: "h-44 w-5 items-center justify-start pl-0.5",
        handleBar: "h-24 w-1.5",
        enter: { x: -24 },
        bounce: { x: [0, 12, 0, 5, 0] },
        popover: "left-full ml-3",
        preview: "left-full pl-3",
        trayIcon: ChevronRight as LucideIcon,
        origin: "0% 50%",
        away: (px: number): CSSProperties => ({ marginLeft: px }),
        awayPad: (px: number): CSSProperties => ({ paddingLeft: px }),
        tipAway: (px: number): CSSProperties => ({ marginLeft: 12 + px }),
        zone: "inset-y-0 left-full",
        zoneAxis: "width" as "width" | "height",
        flushWrap: "flex-col items-start",
        notchBar: "rounded-r-[22px] rounded-l-none border border-l-0",
        shoulders: [{ left: 0, top: -NOTCH_R, at: "100% 0" }, { left: 0, bottom: -NOTCH_R, at: "100% 100%" }] as Shoulder[],
    },
    right: {
        vertical: true,
        wrap: "flex-col items-end pr-2",
        bar: "flex-col items-end",
        slot: "items-center justify-end",
        tip: "right-full top-1/2 mr-3 -translate-y-1/2",
        indicator: "right-0.5 top-1/2 w-1 -translate-y-1/2 flex-col",
        separator: "my-0.5 h-px self-center",
        separatorAxis: "width" as "width" | "height",
        handle: "h-44 w-5 items-center justify-end pr-0.5",
        handleBar: "h-24 w-1.5",
        enter: { x: 24 },
        bounce: { x: [0, -12, 0, -5, 0] },
        popover: "right-full mr-3",
        preview: "right-full pr-3",
        trayIcon: ChevronLeft as LucideIcon,
        origin: "100% 50%",
        away: (px: number): CSSProperties => ({ marginRight: px }),
        awayPad: (px: number): CSSProperties => ({ paddingRight: px }),
        tipAway: (px: number): CSSProperties => ({ marginRight: 12 + px }),
        zone: "inset-y-0 right-full",
        zoneAxis: "width" as "width" | "height",
        flushWrap: "flex-col items-end",
        notchBar: "rounded-l-[22px] rounded-r-none border border-r-0",
        shoulders: [{ right: 0, top: -NOTCH_R, at: "0 0" }, { right: 0, bottom: -NOTCH_R, at: "0 100%" }] as Shoulder[],
    },
} satisfies Record<TaskbarEdge, unknown>;

type EdgeLayout = (typeof EDGES)[TaskbarEdge];

const ALIGN: Record<TaskbarAlign, string> = { start: "justify-start", center: "justify-center", end: "justify-end" };

// Menús de los iconos a lo largo de la barra: centrados en el icono, salvo con los iconos
// pegados a un extremo (no cabrían)
const POPOVER_ALONG: Record<"horizontal" | "vertical", Record<TaskbarAlign, string>> = {
    horizontal: { start: "left-0", center: "left-1/2 -translate-x-1/2", end: "right-0" },
    vertical: { start: "top-0", center: "top-1/2 -translate-y-1/2", end: "bottom-0" },
};

interface BarContext {
    layout: EdgeLayout;
    align: TaskbarAlign;
    openPanel: (section?: ScreenSection) => void;
    /** Ventanas abiertas de cada app fijada (por su target en minúsculas; solo la barra de tareas) */
    pinnedWindows: Map<string, OpenWindow[]>;
    /** Se está arrastrando un icono: nada de vistas previas */
    dragging: boolean;
    /** Dónde caerían los archivos que se arrastran ("pin:<id>", "group:<id>", "bar" o null) */
    dropOver: string | null;
    /** Lo que sobresale un icono con la lupa al máximo (px): lo que se apartan rótulos y menús */
    lift: number;
}

/** El dock abre su panel directamente; la barra de tareas (otra ventana) se lo pide a Rust */
const openInDock = (section?: ScreenSection) => {
    useWidgetsStore.getState().close(); // cierra la píldora que estuviera abierta
    useScreenPanelStore.getState().open(section);
};

const NO_WINDOWS = new Map<string, OpenWindow[]>();
const Bar = createContext<BarContext>({ layout: EDGES.bottom, align: "center", openPanel: openInDock, pinnedWindows: NO_WINDOWS, dragging: false, dropOver: null, lift: 0 });

/** Vistas previas de las ventanas de un icono, hacia dentro de la pantalla */
function Previews({ windows, name, icon, onDone }: { windows: OpenWindow[]; name: string; icon: string | null; onDone: () => void }) {
    const { layout, align, lift } = useContext(Bar);
    const along = POPOVER_ALONG[layout.vertical ? "vertical" : "horizontal"][align];
    return (
        <WindowPreviews
            windows={windows}
            name={name}
            icon={icon}
            vertical={layout.vertical}
            position={`${layout.preview} ${along}`}
            style={layout.awayPad(12 + lift)}
            onDone={onDone}
        />
    );
}

// Lupa: tamaño máximo (bajo el cursor) respecto al normal y alcance, en iconos a cada lado
const MAGNIFY: Record<AppBarMagnify, number> = { off: 1, soft: 1.35, strong: 1.7 };
const MAGNIFY_REACH = 2.5;
const magnifySpring = { mass: 0.1, stiffness: 200, damping: 15 };

/**
 * Hueco de un icono que crece según lo cerca que esté el cursor (`mouseX`: su posición a lo largo
 * de la barra, Infinity = fuera). Cambia de ancho y alto de verdad, no solo de escala: así los
 * vecinos se apartan.
 */
function Magnified({ mouseX, size, scale, children }: {
    mouseX: MotionValue<number>;
    size: number;
    scale: number;
    children: ReactNode;
}) {
    const { layout } = useContext(Bar);
    const ref = useRef<HTMLDivElement>(null);
    const reach = size * MAGNIFY_REACH;
    // Distancia del cursor al centro de este hueco (no se mueve: solo crece el icono)
    const distance = useTransform(mouseX, (pos) => {
        const box = ref.current?.getBoundingClientRect();
        if (!box || !Number.isFinite(pos)) return Infinity;
        return layout.vertical ? pos - (box.top + box.height / 2) : pos - (box.left + box.width / 2);
    });
    const target = useTransform(distance, [-reach, 0, reach], [1, scale, 1]); // fuera del alcance: tamaño normal
    const grow = useSpring(target, magnifySpring);
    // El más grande, por encima de sus vecinos
    const zIndex = useTransform(grow, (g) => Math.round(g * 100));

    return (
        <div ref={ref} className={`flex shrink-0 ${layout.slot}`} style={{ width: size, height: size }}>
            {/* Crece en cada fotograma sin mover la barra ni sus zonas de clic (ver lib/observe) */}
            <motion.div {...OBSERVE_SKIP} className="relative flex size-full" style={{ scale: grow, zIndex, transformOrigin: layout.origin }}>
                {children}
            </motion.div>
        </div>
    );
}

// Sin lupa (o con "reducir movimiento"): un hueco fijo
function Slot({ size, children }: { size: number; children: ReactNode }) {
    const { layout } = useContext(Bar);
    return <div className={`flex shrink-0 ${layout.slot}`} style={{ width: size, height: size }}>{children}</div>;
}
const HIDE_DELAY_MS = 700; // margen para no esconderla al rozar el borde

function AppIcon({ app, size, mouseX, scale }: { app: PinnedApp; size: number; mouseX: MotionValue<number>; scale: number }) {
    const [launches, setLaunches] = useState(0); // cambia en cada clic: reinicia el rebote
    const [failed, setFailed] = useState(0);
    const { layout, openPanel, pinnedWindows, dragging, dropOver, lift } = useContext(Bar);
    const dropping = dropOver === `pin:${app.id}`;
    const icon = useTrimmedIcon(app.icon);
    const running = useAppsStore((s) => s.running[app.target]);
    const windows = pinnedWindows.get(app.target.toLowerCase()) ?? [];
    const preview = usePreview(windows.length > 0 && !dragging);
    // Notificaciones de esta app que siguen en la lista (de nueva a vieja)
    const all = useNotificationStore((s) => s.notifications);
    const notifications = useMemo(() => all.filter((n) => belongsToApp(n, app)), [all, app]);

    // Clic: al frente si ya está abierta (como la barra de tareas); el rebote, solo al lanzarla
    const activate = async () => {
        if (justDragged()) return; // el clic de soltar tras arrastrarla
        preview.close();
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
            data-drop={`pin:${app.id}`}
            onPointerEnter={preview.enter}
            onPointerLeave={preview.leave}
            // Clic derecho: gestionar la barra (en el contenedor: el Button de HeroUI no reenvía onContextMenu)
            onContextMenu={(e) => {
                e.preventDefault();
                openPanel("bar");
            }}
            // Clic central: nueva instancia (sin el desplazamiento automático de Chromium)
            onMouseDown={(e) => e.button === 1 && e.preventDefault()}
            onAuxClick={(e) => {
                if (e.button !== 1) return;
                e.preventDefault();
                void launchNew();
            }}
        >
            {/* Nombre al pasar el puntero (con ventanas abiertas, las vistas previas ya lo dicen) */}
            {!preview.open && (
                <span style={layout.tipAway(lift)} className={`pointer-events-none absolute z-20 ${layout.tip} whitespace-nowrap rounded-lg border border-(--pill-border) pill-surface px-2 py-0.5 text-[11px] text-(--pill-fg) opacity-0 backdrop-blur-xl transition-opacity duration-150 group-hover:opacity-100 group-hover:delay-200`}>
                    {app.name}
                </span>
            )}
            {preview.open && <Previews windows={windows} name={app.name} icon={icon} onDone={preview.close} />}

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
                    className={`size-full min-w-0 rounded-[18%] p-0 transition-colors ${running?.active ? FOCUSED : "hover:bg-pill-fg/10"} ${dropping ? DROP_RING : ""}`}
                >
                    <motion.span
                        key={`${launches}-${failed}`}
                        className="flex size-full items-center justify-center"
                        animate={
                            failed && launches === failed
                                ? { x: [0, -5, 5, -4, 4, 0] } // falló: tiembla
                                : launches
                                  ? layout.bounce // lanzada: rebota
                                  : {}
                        }
                        transition={{ duration: 0.6, ease: "easeOut" }}
                    >
                        {icon ? (
                            <img src={icon} alt="" draggable={false} className="size-[72%] object-contain drop-shadow-sm" />
                        ) : (
                            <span className="flex size-[72%] items-center justify-center rounded-[22%] bg-pill-fg/15 text-sm font-semibold text-pill-fg">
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

/** Ventanas abiertas de una app sin fijar (en el orden en que se abrió la primera) */
interface OpenGroup {
    group: string;
    name: string;
    iconUrl: string | null;
    windows: OpenWindow[];
}

function groupWindows(windows: OpenWindow[]): OpenGroup[] {
    const groups = new Map<string, OpenGroup>();
    for (const w of windows) {
        if (w.pinned) continue; // ya cuenta en el icono de su app fijada
        const found = groups.get(w.group);
        if (found) found.windows.push(w);
        else groups.set(w.group, { group: w.group, name: w.name, iconUrl: w.iconUrl, windows: [w] });
    }
    return [...groups.values()];
}

const windowAction = (action: WindowAction, hwnd: string) => void window.dockApi?.windowAction?.(action, hwnd);

const MENU_CLOSE_MS = 400;

/** Icono sobre el que se soltarían los archivos que se arrastran */
const DROP_RING = "scale-110 bg-pill-fg/15 ring-2 ring-pill-accent"; // margen para pasar del icono al menú sin que se cierre
/** La app en primer plano: su hueco resaltado, como en el dock de Ubuntu */
const FOCUSED = "bg-pill-fg/18 hover:bg-pill-fg/24";

interface MenuItem {
    key: string;
    label: string;
    icon?: ReactNode;
    hint?: string;
    active?: boolean;
    danger?: boolean;
    onPress: () => void;
    /** Botón de cerrar al final de la fila (lista de ventanas) */
    onClose?: () => void;
}

/** Menú que sale de un icono hacia dentro de la pantalla */
function BarMenu({ title, items }: { title: string; items: MenuItem[] }) {
    const { layout, align, lift } = useContext(Bar);
    const along = POPOVER_ALONG[layout.vertical ? "vertical" : "horizontal"][align];

    return (
        // El posicionado (con translate) fuera del motion.div: su animación de escala lo pisaría
        <div data-no-drag data-popover style={layout.away(12 + lift)} className={`absolute z-30 ${layout.popover} ${along}`}>
            <motion.div
                data-interactive
                initial={{ opacity: 0, scale: 0.95 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.95 }}
                transition={{ duration: 0.15 }}
                className="pill-scope relative flex w-64 flex-col gap-0.5 rounded-2xl border border-(--pill-border) pill-surface p-1.5 text-(--pill-fg) shadow-2xl shadow-black/40 backdrop-blur-xl"
            >
                <p className="truncate px-2 pb-1 pt-0.5 text-[10px] font-medium uppercase tracking-wide opacity-50">{title}</p>
                <div className="flex max-h-72 flex-col gap-0.5 overflow-y-auto" onWheel={(e) => e.stopPropagation()}>
                    {items.map((item) => (
                        <div
                            key={item.key}
                            className={`group/item flex items-center rounded-lg transition-colors hover:bg-pill-fg/10 ${item.active ? "bg-pill-fg/10" : ""}`}
                        >
                            <button
                                type="button"
                                onClick={(e) => {
                                    e.stopPropagation();
                                    item.onPress();
                                }}
                                className={`flex min-w-0 flex-1 items-center gap-2 px-2 py-1.5 text-left text-xs ${item.danger ? "text-red-400" : ""}`}
                            >
                                {item.icon && <span className="flex size-4 shrink-0 items-center justify-center opacity-70">{item.icon}</span>}
                                <span className="truncate">{item.label}</span>
                                {item.hint && <span className="ml-auto shrink-0 text-[10px] opacity-40">{item.hint}</span>}
                            </button>
                            {item.onClose && (
                                <button
                                    type="button"
                                    aria-label={`Cerrar ${item.label}`}
                                    onClick={(e) => {
                                        e.stopPropagation();
                                        item.onClose?.();
                                    }}
                                    className="mr-1 flex size-6 shrink-0 items-center justify-center rounded-md opacity-0 transition hover:bg-red-500/80 hover:text-white group-hover/item:opacity-70"
                                >
                                    <X className="size-3.5" />
                                </button>
                            )}
                        </div>
                    ))}
                </div>
            </motion.div>
        </div>
    );
}

/**
 * App abierta que no está fijada: como en la barra de tareas de Windows. Clic: con una ventana,
 * al frente (o minimizarla si ya lo está); con varias, la lista para elegir. Clic derecho:
 * fijarla o cerrar sus ventanas.
 */
function OpenAppIcon({ group, size, mouseX, scale }: { group: OpenGroup; size: number; mouseX: MotionValue<number>; scale: number }) {
    const { layout, dragging, dropOver, lift } = useContext(Bar);
    const dropping = dropOver === `group:${group.group}`;
    const [requested, setMenu] = useState<"windows" | "actions" | null>(null);
    const closeTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
    const icon = useTrimmedIcon(group.iconUrl);
    const { windows } = group;
    const active = windows.some((w) => w.active);
    const single = windows.length === 1;
    const label = single ? windows[0].title || group.name : group.name;
    // Notificaciones de la app (por su nombre: sin fijar no hay destino con el que compararlas)
    const all = useNotificationStore((s) => s.notifications);
    const notifications = useMemo(() => all.filter((n) => belongsToApp(n, { target: "", name: group.name })), [all, group.name]);

    // Si se cierran ventanas hasta quedar una, la lista ya no hace falta
    const menu = single && requested === "windows" ? null : requested;
    const preview = usePreview(!menu && !dragging);

    useEffect(() => () => clearTimeout(closeTimer.current), []);
    // Fuera de la barra sin pointerleave: el menú se cierra igual
    useEffect(
        () =>
            onPointerOut(() => {
                clearTimeout(closeTimer.current);
                closeTimer.current = setTimeout(() => setMenu(null), MENU_CLOSE_MS);
            }),
        []
    );

    const press = () => {
        if (justDragged()) return;
        preview.close();
        if (single) windowAction("activate", windows[0].hwnd);
        else setMenu((m) => (m === "windows" ? null : "windows"));
    };

    const items: MenuItem[] =
        menu === "windows"
            ? windows.map((w) => ({
                  key: w.hwnd,
                  label: w.title || group.name,
                  hint: w.minimized ? "minimizada" : undefined,
                  active: w.active,
                  onPress: () => {
                      windowAction("activate", w.hwnd);
                      setMenu(null);
                  },
                  onClose: () => windowAction("close", w.hwnd),
              }))
            : [
                  {
                      key: "pin",
                      label: "Fijar en la barra",
                      icon: <Pin className="size-3.5" />,
                      onPress: () => {
                          void window.dockApi?.pinWindow?.(windows[0].hwnd);
                          setMenu(null);
                      },
                  },
                  {
                      key: "minimize",
                      label: single ? "Minimizar" : "Minimizar todas",
                      icon: <Minus className="size-3.5" />,
                      onPress: () => {
                          windows.forEach((w) => windowAction("minimize", w.hwnd));
                          setMenu(null);
                      },
                  },
                  {
                      key: "close",
                      label: single ? "Cerrar ventana" : `Cerrar las ${windows.length} ventanas`,
                      icon: <X className="size-3.5" />,
                      danger: true,
                      onPress: () => {
                          windows.forEach((w) => windowAction("close", w.hwnd));
                          setMenu(null);
                      },
                  },
              ];

    return (
        <div
            className="group relative flex flex-col items-center"
            data-drop={`group:${group.group}`}
            onContextMenu={(e) => {
                e.preventDefault();
                setMenu((m) => (m === "actions" ? null : "actions"));
            }}
            onPointerEnter={() => {
                clearTimeout(closeTimer.current);
                preview.enter();
            }}
            onPointerLeave={() => {
                clearTimeout(closeTimer.current);
                closeTimer.current = setTimeout(() => setMenu(null), MENU_CLOSE_MS);
                preview.leave();
            }}
        >
            {preview.open && <Previews windows={windows} name={group.name} icon={icon} onDone={preview.close} />}
            {!menu && !preview.open && (
                <span style={layout.tipAway(lift)} className={`pointer-events-none absolute z-20 ${layout.tip} max-w-72 truncate whitespace-nowrap rounded-lg border border-(--pill-border) pill-surface px-2 py-0.5 text-[11px] text-(--pill-fg) opacity-0 backdrop-blur-xl transition-opacity duration-150 group-hover:opacity-100 group-hover:delay-200`}>
                    {label}
                </span>
            )}

            <IconSlot size={size} mouseX={mouseX} scale={scale}>
                <Button
                    variant="ghost"
                    isIconOnly
                    aria-label={
                        `${group.name}, ${single ? "1 ventana" : `${windows.length} ventanas`}${active ? ", en primer plano" : ""}` +
                        (notifications.length ? `, ${notifications.length} ${notifications.length === 1 ? "notificación" : "notificaciones"}` : "")
                    }
                    aria-haspopup={single ? undefined : "menu"}
                    onPress={press}
                    className={`size-full min-w-0 rounded-[18%] p-0 transition-colors ${active ? FOCUSED : "hover:bg-pill-fg/10"} ${dropping ? DROP_RING : ""}`}
                >
                    <span className="flex size-full items-center justify-center">
                        {icon ? (
                            <img src={icon} alt="" draggable={false} className="size-[72%] object-contain drop-shadow-sm" />
                        ) : (
                            <span className="flex size-[72%] items-center justify-center rounded-[22%] bg-pill-fg/15 text-sm font-semibold text-pill-fg">
                                {group.name.slice(0, 1).toUpperCase()}
                            </span>
                        )}
                    </span>
                </Button>
            </IconSlot>

            <RunningIndicator running={{ windows: windows.length, active }} />
            <AnimatePresence>
                {notifications.length > 0 && !menu && <AppBadge key="badge" notifications={notifications} />}
            </AnimatePresence>
            <AnimatePresence>{menu && <BarMenu key={menu} title={group.name} items={items} />}</AnimatePresence>
        </div>
    );
}

/** Botón de sistema de la barra de tareas (Inicio, bandeja) con su nombre al pasar el puntero */
function SystemButton({ label, size, mouseX, scale, onPress, children }: {
    label: string;
    size: number;
    mouseX: MotionValue<number>;
    scale: number;
    onPress: () => void;
    children: ReactNode;
}) {
    const { layout, lift } = useContext(Bar);
    return (
        <div className="group relative flex flex-col items-center">
            <span style={layout.tipAway(lift)} className={`pointer-events-none absolute z-20 ${layout.tip} whitespace-nowrap rounded-lg border border-(--pill-border) pill-surface px-2 py-0.5 text-[11px] text-(--pill-fg) opacity-0 backdrop-blur-xl transition-opacity duration-150 group-hover:opacity-100 group-hover:delay-200`}>
                {label}
            </span>
            <IconSlot size={size} mouseX={mouseX} scale={scale}>
                <Button
                    variant="ghost"
                    isIconOnly
                    aria-label={label}
                    onPress={onPress}
                    className="size-full min-w-0 rounded-[18%] text-(--pill-fg) opacity-80 transition hover:bg-pill-fg/10 hover:opacity-100"
                >
                    {children}
                </Button>
            </IconSlot>
        </div>
    );
}

/**
 * Debajo del icono y dentro de su hueco, como en el dock de Ubuntu: un punto con el color de acento
 * por ventana abierta (hasta 4). La que está en primer plano lleva además el hueco resaltado.
 */
function RunningIndicator({ running }: { running?: RunningInfo }) {
    const { layout } = useContext(Bar);
    const dots = Math.min(running?.windows ?? 0, 4);
    return (
        <span aria-hidden className={`pointer-events-none absolute flex items-center gap-[3px] ${layout.indicator}`}>
            <AnimatePresence initial={false}>
                {Array.from({ length: dots }, (_, i) => (
                    <motion.span
                        key={i}
                        initial={{ scale: 0, opacity: 0 }}
                        animate={{ scale: 1, opacity: 1 }}
                        exit={{ scale: 0, opacity: 0 }}
                        transition={{ type: "spring", duration: 0.3, bounce: 0.3 }}
                        className="size-1 rounded-full bg-pill-accent"
                    />
                ))}
            </AnimatePresence>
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

/** Lo que solo tiene la barra de tareas: botones de sistema y batería */
export interface TaskbarSystem {
    onStart: () => void;
    onSearch: () => void;
    onTray: () => void;
    onClock: () => void;
    onDesktop: () => void;
    onBattery: () => void;
    battery: BatteryState | null;
    /** Iconos de la bandeja de Windows (null: no se pueden leer; la flecha hace asomar la de Windows) */
    trayIcons: TrayIconInfo[] | null;
    onTrayClick: (key: string, click: TrayClick) => void;
    /** La papelera, al final (null: no se enseña) */
    recycleBin: RecycleBinState | null;
    onRecycleBin: (what: "open" | "empty") => void;
    /** Win+1…9 (solo la barra principal): posición desde 0 y si iba con Mayús */
    onNumber?: (callback: (index: number, shift: boolean) => void) => () => void;
    /**
     * La barra superior está en este monitor: ya tiene el reloj, Actividades (el buscador), la
     * bandeja, la batería y la configuración, así que aquí solo van las apps, la papelera e Inicio,
     * como en el dock de Ubuntu
     */
    topBarHere?: boolean;
}

const reorderPinned = (ids: string[]) => useAppsStore.getState().reorder(ids);

/**
 * La bandeja en la barra: los iconos que Windows tiene a la vista y, en la flecha, los ocultos.
 * Si no se pueden leer (o está desactivado), la flecha hace asomar la bandeja de Windows.
 */
function TrayArea({ system, size, mouseX, scale }: { system: TaskbarSystem; size: number; mouseX: MotionValue<number>; scale: number }) {
    const { layout, align, lift } = useContext(Bar);
    const show = useAppsStore((s) => s.settings.tray);
    const [open, setOpen] = useState(false);
    const closeTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
    useEffect(() => () => clearTimeout(closeTimer.current), []);
    useEffect(
        () =>
            onPointerOut(() => {
                clearTimeout(closeTimer.current);
                closeTimer.current = setTimeout(() => setOpen(false), MENU_CLOSE_MS);
            }),
        []
    );

    const icons = show && system.trayIcons?.length ? system.trayIcons : null;
    // En la flecha: los ocultos de Windows (bajo la barra superior la bandeja va arriba, no aquí)
    const tucked = (i: TrayIconInfo) => i.hidden;
    const along = POPOVER_ALONG[layout.vertical ? "vertical" : "horizontal"][align];
    const click = (key: string, c: TrayClick) => {
        setOpen(false);
        system.onTrayClick(key, c);
    };

    return (
        <>
            <div
                className="relative flex"
                onPointerEnter={() => clearTimeout(closeTimer.current)}
                onPointerLeave={() => {
                    clearTimeout(closeTimer.current);
                    closeTimer.current = setTimeout(() => setOpen(false), MENU_CLOSE_MS);
                }}
            >
                <SystemButton
                    label={icons ? "Iconos ocultos" : "Bandeja del sistema"}
                    size={size}
                    mouseX={mouseX}
                    scale={scale}
                    onPress={icons ? () => setOpen((o) => !o) : system.onTray}
                >
                    <layout.trayIcon className="size-5" />
                </SystemButton>
                <AnimatePresence>
                    {open && icons && (
                        <TrayOverflow
                            key="tray"
                            icons={icons.filter(tucked)}
                            position={`${layout.popover} ${along}`}
                            style={layout.away(12 + lift)}
                            onClick={click}
                            onWindows={() => {
                                setOpen(false);
                                system.onTray();
                            }}
                        />
                    )}
                </AnimatePresence>
            </div>
            {icons && <TrayInline icons={icons.filter((i) => !tucked(i))} vertical={layout.vertical} tip={layout.tip} onClick={click} />}
        </>
    );
}

/**
 * La papelera, al final como en el dock de Ubuntu, con el icono de Windows (vacía o llena). Clic:
 * abrirla; clic derecho: abrirla o vaciarla (lo confirma Windows)
 */
function RecycleBinButton({ bin, size, mouseX, scale, glyph, onAction }: {
    bin: RecycleBinState;
    size: number;
    mouseX: MotionValue<number>;
    scale: number;
    glyph: CSSProperties;
    onAction: (what: "open" | "empty") => void;
}) {
    const { layout, lift } = useContext(Bar);
    const [menu, setMenu] = useState(false);
    const closeTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
    useEffect(() => () => clearTimeout(closeTimer.current), []);
    // Fuera de la barra sin pointerleave: el menú se cierra igual
    useEffect(
        () =>
            onPointerOut(() => {
                clearTimeout(closeTimer.current);
                closeTimer.current = setTimeout(() => setMenu(false), MENU_CLOSE_MS);
            }),
        []
    );

    const label = bin.full === null ? "Papelera" : bin.full ? "Papelera: tiene archivos" : "Papelera: vacía";
    const act = (what: "open" | "empty") => {
        setMenu(false);
        onAction(what);
    };
    const items: MenuItem[] = [
        { key: "open", label: "Abrir la papelera", icon: <FolderOpen className="size-3.5" />, onPress: () => act("open") },
        // Vacía no hay nada que vaciar
        ...(bin.full === false ? [] : [{ key: "empty", label: "Vaciar la papelera…", icon: <Trash2 className="size-3.5" />, danger: true, onPress: () => act("empty") }]),
    ];

    return (
        <div
            className="group relative flex flex-col items-center"
            onContextMenu={(e) => {
                e.preventDefault();
                setMenu((m) => !m);
            }}
            onPointerEnter={() => clearTimeout(closeTimer.current)}
            onPointerLeave={() => {
                clearTimeout(closeTimer.current);
                closeTimer.current = setTimeout(() => setMenu(false), MENU_CLOSE_MS);
            }}
        >
            {!menu && (
                <span style={layout.tipAway(lift)} className={`pointer-events-none absolute z-20 ${layout.tip} whitespace-nowrap rounded-lg border border-(--pill-border) pill-surface px-2 py-0.5 text-[11px] text-(--pill-fg) opacity-0 backdrop-blur-xl transition-opacity duration-150 group-hover:opacity-100 group-hover:delay-200`}>
                    {label}
                </span>
            )}
            <IconSlot size={size} mouseX={mouseX} scale={scale}>
                <Button
                    variant="ghost"
                    isIconOnly
                    aria-label={label}
                    onPress={() => act("open")}
                    className="size-full min-w-0 rounded-[18%] p-0 transition-colors hover:bg-pill-fg/10"
                >
                    {bin.icon ? (
                        <img src={bin.icon} alt="" draggable={false} className="size-[72%] object-contain drop-shadow-sm" />
                    ) : (
                        <Trash2 style={glyph} className="text-(--pill-fg) opacity-80" />
                    )}
                </Button>
            </IconSlot>
            <AnimatePresence>{menu && <BarMenu key="bin" title="Papelera" items={items} />}</AnimatePresence>
        </div>
    );
}

/** Envoltorio de un icono que se puede arrastrar para cambiarlo de sitio */
function Draggable({ id, reorder, children }: { id: string; reorder: ReturnType<typeof useReorder>; children: ReactNode }) {
    return (
        <motion.div
            ref={reorder.register(id)}
            layout={reorder.dragging ? "position" : false} // los vecinos se apartan con suavidad
            transition={{ type: "spring", duration: 0.3, bounce: 0.15 }}
            onPointerDownCapture={reorder.start(id)}
            className={`flex shrink-0 ${reorder.dragging === id ? "z-10 opacity-60" : ""}`}
        >
            {children}
        </motion.div>
    );
}

/**
 * Barra de apps fijadas: acceso directo a las aplicaciones de uso diario. Se gestiona en
 * Configuración › Barra de apps (o con clic derecho). Vive en la parte inferior del monitor del dock o,
 * como barra de tareas, en su propia ventana en el borde que se elija (`edge` y `align`). Con la
 * forma del dock de Ubuntu: huecos que llenan la barra, puntos de las abiertas dentro de ellos, una
 * raya fina entre las fijadas y las demás y, al final, la papelera y Mostrar aplicaciones (Inicio).
 */
export function AppBar({ edge = "bottom", align = "center", className = "w-full", openPanel = openInDock, windows, system, onReorder = reorderPinned, covered = false, dropOver = null }: {
    edge?: TaskbarEdge;
    align?: TaskbarAlign;
    className?: string;
    openPanel?: (section?: ScreenSection) => void;
    /** Ventanas abiertas (solo la barra de tareas): las apps sin fijar salen tras las fijadas */
    windows?: OpenWindow[];
    /** Inicio, búsqueda, bandeja, reloj, batería y mostrar escritorio (solo la barra de tareas) */
    system?: TaskbarSystem;
    /** Nuevo orden de las apps fijadas tras arrastrar una (la barra de tareas se lo pasa al dock) */
    onReorder?: (ids: string[]) => void;
    /** Una ventana la tapa (barra de tareas con "apartarse"): se esconde como con la ocultación automática */
    covered?: boolean;
    /** Archivos arrastrados encima: dónde caerían (ver BarContext) */
    dropOver?: string | null;
}) {
    const layout = EDGES[edge];
    const pinned = useAppsStore((s) => s.pinned);
    const { visible, size, autoHide, magnify, search, clock, battery: showBattery, desktop, shape, startAt } = useAppsStore((s) => s.settings);
    const notch = shape === "notch";
    useRunningApps(visible);
    const reducedMotion = useReducedMotion();
    const scale = reducedMotion ? 1 : MAGNIFY[magnify ?? "soft"];
    // Posición del cursor a lo largo de la barra (Infinity = fuera): la usan los iconos para la lupa
    const mouseX = useMotionValue(Infinity);
    const [revealed, setRevealed] = useState(false);
    const hideTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

    // Fijadas: el orden se guarda. Abiertas sin fijar: el que se les dé dura mientras sigan abiertas
    const byId = useMemo(() => new Map(pinned.map((a) => [a.id, a])), [pinned]);
    const pinnedKeys = useMemo(() => pinned.map((a) => a.id), [pinned]);
    const pinnedDrag = useReorder(pinnedKeys, layout.vertical, onReorder);
    const [openOrder, setOpenOrder] = useState<string[]>([]);
    const open = useMemo(() => {
        const rank = new Map(openOrder.map((k, i) => [k, i]));
        return groupWindows(windows ?? []).sort((a, b) => (rank.get(a.group) ?? 1e9) - (rank.get(b.group) ?? 1e9));
    }, [windows, openOrder]);
    const byGroup = useMemo(() => new Map(open.map((g) => [g.group, g])), [open]);
    const openKeys = useMemo(() => open.map((g) => g.group), [open]);
    const openDrag = useReorder(openKeys, layout.vertical, setOpenOrder);

    // Ventanas de las apps fijadas, para sus vistas previas
    const pinnedWindows = useMemo(() => {
        const map = new Map<string, OpenWindow[]>();
        for (const w of windows ?? []) {
            if (!w.pinned) continue;
            const key = w.pinned.toLowerCase();
            map.set(key, [...(map.get(key) ?? []), w]);
        }
        return map;
    }, [windows]);
    const dragging = !!(pinnedDrag.dragging || openDrag.dragging);
    const lift = reducedMotion ? 0 : Math.round(SIZES[size] * (MAGNIFY[magnify ?? "soft"] - 1));
    const context = useMemo(
        () => ({ layout, align, openPanel, pinnedWindows, dragging, dropOver, lift }),
        [layout, align, openPanel, pinnedWindows, dragging, dropOver, lift]
    );
    // Puntero en la barra: la franja donde crecen los iconos también es suya (si no, el ratón la
    // atravesaría hacia la ventana de debajo y la lupa se cerraría)
    const [hovering, setHovering] = useState(false);

    // Win+1…9: la app en esa posición de la barra (fijadas y luego abiertas, en el orden que se ve)
    const targets = useRef<{ pinned: PinnedApp[]; open: OpenGroup[] }>({ pinned: [], open: [] });
    useEffect(() => {
        targets.current = {
            pinned: pinnedDrag.order.flatMap((id) => byId.get(id) ?? []),
            open: openDrag.order.flatMap((key) => byGroup.get(key) ?? []),
        };
    });
    const subscribeNumber = system?.onNumber;
    useEffect(() => {
        if (!subscribeNumber) return;
        return subscribeNumber((index, shift) => {
            const { pinned: apps, open: groups } = targets.current;
            const app = apps[index];
            if (app) {
                void (shift ? launchPinned(app) : activatePinned(app));
                return;
            }
            // Abierta sin fijar: con varias ventanas, cada pulsación pasa a la siguiente
            const group = groups[index - apps.length];
            if (!group || shift) return;
            const at = group.windows.findIndex((w) => w.active);
            windowAction("activate", group.windows[(at + 1) % group.windows.length].hwnd);
        });
    }, [subscribeNumber]);

    useEffect(() => () => clearTimeout(hideTimer.current), []);
    // El puntero salió de la barra aunque no llegara pointerleave (click-through): sin esto,
    // con la ocultación automática se quedaba abierta hasta volver a pasar por encima
    useEffect(() => {
        const offOut = onPointerOut(() => {
            mouseX.set(Infinity);
            setHovering(false);
            clearTimeout(hideTimer.current);
            hideTimer.current = setTimeout(() => setRevealed(false), HIDE_DELAY_MS);
        });
        // De vuelta (p. ej. la barra apareció bajo el puntero quieto): no se esconde
        const offIn = onPointerIn(() => clearTimeout(hideTimer.current));
        return () => {
            offOut();
            offIn();
        };
    }, [mouseX]);

    if (!visible) return null;

    const px = SIZES[size];
    // Escondida (queda la pestaña) con la ocultación automática o mientras una ventana la tapa;
    // con el puntero encima se queda a la vista
    const expanded = !(autoHide || covered) || revealed || dropOver !== null;

    const reveal = () => {
        clearTimeout(hideTimer.current);
        setRevealed(true);
    };
    const scheduleHide = () => {
        clearTimeout(hideTimer.current);
        hideTimer.current = setTimeout(() => setRevealed(false), HIDE_DELAY_MS);
    };

    // Una raya fina de casi todo el alto entre las fijadas y las demás, como en el dock de Ubuntu
    const separator = (
        <span aria-hidden className={`${layout.separator} shrink-0 rounded-full bg-pill-fg/20`} style={{ [layout.separatorAxis]: Math.round(px * 0.75) }} />
    );
    // Los iconos de dibujo (Inicio, Buscar, Configuración, la papelera sin el suyo), grandes como los de las apps
    const glyph = { width: Math.round(px * 0.52), height: Math.round(px * 0.52) };
    // La barra superior en este monitor: lo que no son apps va arriba
    const upTop = !!system?.topBarHere;
    const battery = system?.battery?.present && showBattery ? system.battery : null;
    // Bajo la barra superior, su reloj y Actividades sustituyen a los de la barra
    const showSearch = search && !system?.topBarHere;
    const showClock = clock && !system?.topBarHere;
    // Inicio al final (a la derecha o abajo), como «Mostrar aplicaciones» en Ubuntu
    const startLast = startAt !== "start";
    const startButton = system && (
        <SystemButton label="Inicio" size={px} mouseX={mouseX} scale={scale} onPress={system.onStart}>
            <LayoutGrid style={glyph} />
        </SystemButton>
    );
    const searchButton = system && showSearch && (
        <SystemButton label="Buscar" size={px} mouseX={mouseX} scale={scale} onPress={system.onSearch}>
            <Search style={glyph} />
        </SystemButton>
    );

    return (
        <Bar.Provider value={context}>
        <div className={`pointer-events-none flex ${notch ? layout.flushWrap : layout.wrap} ${ALIGN[align]} ${layout.vertical ? "py-3" : "px-3"} ${className}`}>
            <AnimatePresence mode="wait" initial={false}>
                {expanded ? (
                    <motion.div
                        key="bar"
                        data-interactive
                        data-drop="bar"
                        initial={{ ...layout.enter, opacity: 0, scale: 0.96 }}
                        animate={{ x: 0, y: 0, opacity: 1, scale: 1 }}
                        // Salida corta y sin rebote: con mode="wait" la pestaña no aparece hasta que
                        // la barra se ha ido, y mientras sale sigue recibiendo clics
                        exit={{ ...layout.enter, opacity: 0, scale: 0.96, transition: { duration: 0.18, ease: [0.4, 0, 1, 1] } }}
                        transition={{ type: "spring", duration: 0.45, bounce: 0.25 }}
                        onPointerEnter={() => {
                            reveal();
                            setHovering(true);
                        }}
                        onPointerMove={
                            scale > 1
                                ? (e) => {
                                      // Sobre un menú o las vistas previas la lupa se queda quieta (si no, se mueven)
                                      if ((e.target as Element).closest("[data-popover]")) return;
                                      mouseX.set(layout.vertical ? e.clientY : e.clientX);
                                  }
                                : undefined
                        }
                        onPointerLeave={() => {
                            mouseX.set(Infinity);
                            setHovering(false);
                            scheduleHide();
                        }}
                        // Casi sin relleno, como el dock de Ubuntu; en notch, algo más a lo largo para que
                        // el hueco resaltado de los extremos no se salga de sus esquinas redondas (el
                        // grosor no cambia: barThickness)
                        className={`pill-scope pointer-events-auto relative flex ${layout.bar} gap-2 ${notch ? layout.notchBar : "border"} text-(--pill-fg) border-(--pill-border) pill-surface ${
                            notch ? (layout.vertical ? "px-0.5 py-2" : "px-2 py-0.5") : "p-0.5"
                        } shadow-2xl shadow-black/40 backdrop-blur-xl ${
                            dropOver === "bar" ? "ring-2 ring-pill-accent" : ""
                        }`}
                        style={notch ? undefined : { borderRadius: barRadius(size) }}
                    >
                        {hovering && lift > 0 && (
                            <span aria-hidden data-interactive className={`pointer-events-none absolute ${layout.zone}`} style={{ [layout.zoneAxis]: lift }} />
                        )}
                        {notch &&
                            layout.shoulders.map(({ at, ...place }) => (
                                <span
                                    key={at}
                                    aria-hidden
                                    className="pointer-events-none absolute"
                                    style={{
                                        ...place,
                                        width: NOTCH_R,
                                        height: NOTCH_R,
                                        background: `radial-gradient(circle at ${at}, transparent ${NOTCH_R - 0.5}px, var(--pill-bg) ${NOTCH_R}px)`,
                                    }}
                                />
                            ))}
                        {system && !startLast && (
                            <>
                                {startButton}
                                {searchButton}
                                {separator}
                            </>
                        )}
                        {pinned.length === 0 && open.length === 0 && (
                            // Sin botón de añadir: el aviso lleva a Configuración › Barra de apps
                            <button
                                type="button"
                                onClick={() => openPanel("bar")}
                                className="self-center rounded-lg px-3 py-1.5 text-xs text-(--pill-fg) opacity-60 transition hover:bg-pill-fg/10 hover:opacity-100"
                            >
                                Añade tus apps a la barra
                            </button>
                        )}
                        {pinnedDrag.order.map((id) => {
                            const app = byId.get(id);
                            return app ? (
                                <Draggable key={id} id={id} reorder={pinnedDrag}>
                                    <AppIcon app={app} size={px} mouseX={mouseX} scale={scale} />
                                </Draggable>
                            ) : null;
                        })}
                        {pinned.length > 0 && open.length > 0 && separator}
                        {openDrag.order.map((key) => {
                            const group = byGroup.get(key);
                            return group ? (
                                <Draggable key={key} id={key} reorder={openDrag}>
                                    <OpenAppIcon group={group} size={px} mouseX={mouseX} scale={scale} />
                                </Draggable>
                            ) : null;
                        })}

                        {/* Configuración: en el dock y donde no hay barra superior (bajo ella va en sus
                            ajustes rápidos). Las apps se añaden en Configuración › Barra de apps */}
                        {!upTop && (
                            <>
                                {pinned.length + open.length > 0 && separator}
                                <SystemButton label="Configuración" size={px} mouseX={mouseX} scale={scale} onPress={() => openPanel()}>
                                    <Settings style={glyph} />
                                </SystemButton>
                            </>
                        )}

                        {system && (
                            <>
                                {/* La bandeja, la batería y el reloj: bajo la barra superior van arriba */}
                                {!upTop && (
                                    <>
                                        {separator}
                                        <TrayArea system={system} size={px} mouseX={mouseX} scale={scale} />
                                        {battery && <TaskbarBattery vertical={layout.vertical} tip={layout.tip} size={px} battery={battery} onPress={system.onBattery} />}
                                        {showClock && <TaskbarClock vertical={layout.vertical} tip={layout.tip} size={px} onPress={system.onClock} />}
                                        {(system.recycleBin || startLast) && separator}
                                    </>
                                )}
                                {/* Al final, como en el dock de Ubuntu: la papelera y Mostrar aplicaciones */}
                                {system.recycleBin && (
                                    <RecycleBinButton bin={system.recycleBin} size={px} mouseX={mouseX} scale={scale} glyph={glyph} onAction={system.onRecycleBin} />
                                )}
                                {startLast && (
                                    <>
                                        {searchButton}
                                        {startButton}
                                    </>
                                )}
                                {desktop && <DesktopStrip vertical={layout.vertical} tip={layout.tip} onPress={system.onDesktop} />}
                            </>
                        )}
                    </motion.div>
                ) : (
                    // Oculta: una pestaña fina; pasar el puntero muestra la barra
                    <motion.div
                        key="handle"
                        data-interactive
                        data-drop="bar"
                        initial={{ opacity: 0 }}
                        animate={{ opacity: 1 }}
                        // Rápido: con mode="wait" la barra no entra hasta que la pestaña ha salido
                        exit={{ opacity: 0, transition: { duration: 0.08 } }}
                        onPointerEnter={reveal}
                        className={`pointer-events-auto flex ${layout.handle}`}
                    >
                        <span className={`relative ${layout.handleBar} rounded-full border border-(--pill-border) pill-surface backdrop-blur-xl`} />
                    </motion.div>
                )}
            </AnimatePresence>
        </div>
        </Bar.Provider>
    );
}
