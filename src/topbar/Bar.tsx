import { useRef, useState, type ReactNode, type WheelEvent } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { Camera, Cctv, ChevronDown, Cpu, Lightbulb, LoaderCircle, MemoryStick, Mic, Package, Plus, Power, Settings, Sparkles, Wallet } from "lucide-react";
import { VolumeIcon } from "@/components/media/Volume";
import { batteryLabel } from "@/hooks/useSystemFeeds";
import { MODE_LABEL, aiReady } from "@/lib/ai-script";
import type { FinanceView } from "@/lib/desktop-widgets";
import type { TrackedPackage } from "@/lib/packages";
import { barDate, barTime, nextDesktop, percent, type TopBarPanel } from "@/lib/topbar";
import { useHueStore } from "@/stores/hue.store";
import { useMediaStore } from "@/stores/media.store";
import { usePrivacyStore } from "@/stores/privacy.store";
import type { TopBarSettings } from "@/stores/settings.store";
import { useSystemStore } from "@/stores/system.store";
import type { AiScriptState } from "@/types/ai";
import type { BatteryState, TrayClick, TrayIconInfo } from "@/types/taskbar";
import type { DesktopsState, TopBarStatus } from "@/types/topbar";
import { BatteryIcon } from "@/widgets/taskbar/SystemItems";
import { TrayButton } from "@/widgets/taskbar/TrayItems";
import { NetworkIcon } from "./QuickPanel";

const SPRING = { type: "spring", stiffness: 560, damping: 38, mass: 0.6 } as const;
const ITEM = { initial: { opacity: 0, scale: 0.7 }, animate: { opacity: 1, scale: 1 }, exit: { opacity: 0, scale: 0.7, transition: { duration: 0.12 } } };

const action = (what: "search" | "overview" | "desktop" | "desktop-new", index?: number) => void window.dockApi?.topbar?.action(what, index);

interface BarProps {
    height: number;
    settings: TopBarSettings;
    status: TopBarStatus | null;
    open: TopBarPanel | null;
    onToggle: (panel: TopBarPanel, anchor: HTMLElement) => void;
    now: Date;
    packages: TrackedPackage[];
    finance: FinanceView;
    cameraReady: boolean;
    notifications: number;
    /** Los iconos de la bandeja de Windows (null: no se pueden leer) */
    tray: TrayIconInfo[] | null;
    onTrayClick: (key: string, click: TrayClick) => void;
    /** La batería (null mientras no se sepa): solo si el equipo tiene */
    battery: BatteryState | null;
    /** El botón de la IA local (null: oculto) */
    ai: AiBarState | null;
}

export interface AiBarState {
    state: AiScriptState | null;
    /** Terminó sin que vieras su menú: el punto (ámbar si salió mal) */
    fresh: "ok" | "error" | null;
    /** La mitad de la izquierda: preguntar ya (y abrir el menú para verlo) */
    onAsk: (anchor: HTMLElement) => void;
}

/**
 * La tira de la barra superior, como la de GNOME: a la izquierda Actividades y los escritorios, en
 * el centro la fecha y la hora, a la derecha los módulos del dock, los iconos en segundo plano y el
 * sistema (con la configuración del dock). Entra deslizándose desde arriba; lo que aparece o se va
 * lo hace encogiéndose, y el resalte del botón abierto se desliza de uno a otro
 */
export function Bar({ height, settings, status, open, onToggle, now, packages, finance, cameraReady, notifications, tray, onTrayClick, battery, ai }: BarProps) {
    const reduce = useReducedMotion();
    const volume = useMediaStore((s) => s.volume);
    const hueStatus = useHueStore((s) => s.status);
    const hueOn = useHueStore((s) => s.state?.power ?? false);
    const hueColor = useHueStore((s) => s.state?.color ?? null);
    const mic = usePrivacyStore((s) => s.microphone.length > 0);
    const cam = usePrivacyStore((s) => s.camera.length > 0);
    const keyboard = status?.keyboard;
    const current = keyboard?.layouts.find((l) => l.id === keyboard.current);

    const showHue = settings.hue && (hueStatus === "connected" || hueStatus === "searching");
    const showKeyboard = settings.keyboard && !!keyboard && keyboard.layouts.length > 1;

    const button = (panel: TopBarPanel, label: string, children: ReactNode, className = "") => (
        <BarButton key={panel} panel={panel} open={open === panel} onToggle={onToggle} label={label} className={className}>
            {children}
        </BarButton>
    );

    return (
        <motion.div
            data-interactive
            initial={reduce ? { opacity: 0 } : { y: -height, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            transition={{ type: "spring", stiffness: 320, damping: 34 }}
            style={{ height }}
            // Solo el borde de abajo: sin el anillo de luz del cristal (--pill-rim) ni sus brillos por
            // dentro (--pill-glass-shadow), que la despegaban del borde de arriba del monitor
            className="pill-scope pill-surface relative grid w-full grid-cols-[1fr_auto_1fr] items-center border-b border-(--pill-border) px-1.5 text-(--pill-fg) backdrop-blur-xl [--pill-glass-shadow:0_0_#0000] [--pill-rim:none]"
        >
            {/* Izquierda */}
            <div className="flex min-w-0 items-center gap-1">
                <PlainButton label="Actividades: abre el buscador del dock" onPress={() => action("search")}>
                    <span className="font-semibold">Actividades</span>
                </PlainButton>
                {settings.workspaces && status && <Workspaces desktops={status.desktops} />}
            </div>

            {/* Centro: la hora (y el punto de los avisos) */}
            <div className="flex justify-center">
                {button(
                    "clock",
                    `${barDate(now)}, ${barTime(now, false)}. Calendario y avisos`,
                    <>
                        {settings.date && <span>{barDate(now)}</span>}
                        <span className="font-semibold tabular-nums">{barTime(now, settings.seconds)}</span>
                        <AnimatePresence>
                            {notifications > 0 && <motion.span key="dot" {...ITEM} className="size-1.5 rounded-full bg-pill-accent" aria-label={`${notifications} avisos`} />}
                        </AnimatePresence>
                    </>,
                    "px-3.5"
                )}
            </div>

            {/* Derecha: lo del dock, el sistema y los ajustes rápidos */}
            <div className="flex min-w-0 items-center justify-end gap-0.5">
                <AnimatePresence initial={false}>
                    {settings.packages && packages.length > 0 &&
                        button("packages", `${packages.length} paquetes`, (
                            <>
                                <Package className="size-4" />
                                <span className="tabular-nums">{packages.length}</span>
                            </>
                        ))}
                    {settings.expenses &&
                        button("expenses", `Gastos de ${finance.month}: ${finance.spent}`, (
                            <>
                                <Wallet className="size-4" />
                                <span className="tabular-nums">{finance.spent}</span>
                            </>
                        ))}
                    {showHue &&
                        button("hue", hueOn ? "Foco Hue encendido" : "Foco Hue", (
                            <Lightbulb className="size-4 transition-colors" style={hueOn && hueColor ? { color: hueColor } : undefined} fill={hueOn ? "currentColor" : "none"} fillOpacity={0.35} />
                        ))}
                    {settings.camera && cameraReady && button("camera", "Cámara de la entrada", <Cctv className="size-4" />)}
                    {settings.stats && button("stats", "Monitor del sistema", <Stats />)}
                    {(mic || cam) &&
                        button("privacy", `En uso: ${[cam && "la cámara", mic && "el micrófono"].filter(Boolean).join(" y ")}`, (
                            <span className="flex items-center gap-1 rounded-full bg-orange-500 px-1.5 py-0.5 text-white">
                                {cam && <Camera className="size-3.5" />}
                                {mic && <Mic className="size-3.5" />}
                            </span>
                        ), "px-1.5")}
                    {showKeyboard &&
                        button("keyboard", `Teclado: ${current?.language ?? current?.short ?? ""}`, <span className="font-semibold">{current?.short ?? "??"}</span>)}
                    {ai && <AiButton key="ai" ai={ai} open={open === "ai"} onToggle={onToggle} />}
                    {settings.tray && <TraySection key="tray" icons={tray} inline={settings.trayInline} open={open === "tray"} onToggle={onToggle} onClick={onTrayClick} />}
                </AnimatePresence>
                {/* El grupo del sistema, en una sola píldora partida en dos: la configuración del dock
                    y los ajustes rápidos (girar la rueda encima cambia el volumen) */}
                <div role="group" aria-label="Sistema" className="flex shrink-0 items-center">
                    <button
                        type="button"
                        aria-label="Configuración del dock"
                        title="Configuración del dock"
                        onClick={() => void window.dockApi?.settings?.open()}
                        className="flex h-[calc(var(--bar-h)-8px)] shrink-0 items-center rounded-l-full pl-3 pr-1.5 transition-colors duration-150 hover:bg-pill-fg/10"
                    >
                        <Settings className="size-4" />
                    </button>
                    <BarButton
                        panel="quick"
                        open={open === "quick"}
                        onToggle={onToggle}
                        label={`Ajustes rápidos: red, volumen${battery?.present ? `, ${batteryLabel(battery).toLowerCase()}` : ""} y apagar`}
                        onWheel={(e) => e.deltaY !== 0 && window.dockApi?.mediaCommand(e.deltaY < 0 ? "volume +2" : "volume -2")}
                        className="gap-2.5 pl-1.5 pr-3"
                        shape="rounded-r-full"
                    >
                        <NetworkIcon network={status?.network ?? null} className="size-4" />
                        <VolumeIcon volume={volume} className="size-4" />
                        {battery?.present && (
                            <span className="flex items-center gap-1">
                                <BatteryIcon battery={battery} className="size-4" />
                                {battery.percent != null && <span className="text-[12px] tabular-nums">{battery.percent}%</span>}
                            </span>
                        )}
                        <Power className="size-4" />
                    </BarButton>
                </div>
            </div>
        </motion.div>
    );
}

function BarButton({ panel, open, onToggle, label, className = "", shape = "rounded-full", onWheel, children }: {
    panel: TopBarPanel;
    open: boolean;
    onToggle: (panel: TopBarPanel, anchor: HTMLElement) => void;
    label: string;
    className?: string;
    /** Sus esquinas (y las del resalte): la mitad de una píldora partida lleva solo las de un lado */
    shape?: string;
    onWheel?: (e: WheelEvent<HTMLButtonElement>) => void;
    children: ReactNode;
}) {
    return (
        <motion.button
            layout="position"
            {...ITEM}
            type="button"
            aria-label={label}
            title={label}
            aria-expanded={open}
            aria-haspopup="dialog"
            onClick={(e) => onToggle(panel, e.currentTarget)}
            onWheel={onWheel}
            className={`relative isolate flex h-[calc(var(--bar-h)-8px)] shrink-0 items-center gap-1.5 ${shape} px-2.5 text-[13px] font-medium transition-colors duration-150 ${open ? "" : "hover:bg-pill-fg/10"} ${className}`}
        >
            {/* El resalte del abierto: se desliza al botón que se abra después */}
            {open && <motion.span layoutId="topbar-open" transition={SPRING} className={`absolute inset-0 -z-10 ${shape} bg-pill-fg/18`} />}
            {children}
        </motion.button>
    );
}

function PlainButton({ label, onPress, className = "px-3", children }: { label: string; onPress: () => void; className?: string; children: ReactNode }) {
    return (
        <button
            type="button"
            aria-label={label}
            title={label}
            onClick={onPress}
            className={`flex h-[calc(var(--bar-h)-8px)] shrink-0 items-center rounded-full text-[13px] transition-colors duration-150 hover:bg-pill-fg/10 ${className}`}
        >
            {children}
        </button>
    );
}

/**
 * La IA local, en una píldora partida en dos: la chispa le pregunta ya con el último modo (y abre
 * el menú para ver cómo va) y la flecha abre el menú sin preguntar. Mientras piensa, gira; lo que
 * terminó sin que miraras el menú deja un punto
 */
function AiButton({ ai, open, onToggle }: { ai: AiBarState; open: boolean; onToggle: (panel: TopBarPanel, anchor: HTMLElement) => void }) {
    const group = useRef<HTMLDivElement>(null);
    const { state } = ai;
    const run = state?.run;
    const running = !!run?.running;
    const label = run?.running
        ? `La IA local está pensando (${MODE_LABEL[run.mode]}): ver cómo va`
        : state && aiReady(state)
          ? `IA local: preguntar ahora (${MODE_LABEL[state.mode]})`
          : "IA local: configurarla";
    return (
        <motion.div ref={group} layout="position" {...ITEM} role="group" aria-label="IA local" className="flex shrink-0 items-center">
            <button
                type="button"
                aria-label={label}
                title={label}
                onClick={() => group.current && ai.onAsk(group.current)}
                className="flex h-[calc(var(--bar-h)-8px)] shrink-0 items-center rounded-l-full pl-2.5 pr-1 transition-colors duration-150 hover:bg-pill-fg/10"
            >
                <span className="relative flex">
                    {running ? <LoaderCircle className="size-4 animate-spin text-pill-accent" /> : <Sparkles className="size-4" />}
                    <AnimatePresence>
                        {ai.fresh && !running && (
                            <motion.span
                                key="dot"
                                {...ITEM}
                                aria-hidden
                                className={`absolute -right-1 -top-0.5 size-1.5 rounded-full ${ai.fresh === "error" ? "bg-amber-400" : "bg-pill-accent"}`}
                            />
                        )}
                    </AnimatePresence>
                </span>
            </button>
            <BarButton
                panel="ai"
                open={open}
                onToggle={(panel, anchor) => onToggle(panel, group.current ?? anchor)}
                label={ai.fresh ? "La IA local respondió: ver la respuesta" : "El menú de la IA local"}
                className="pl-1 pr-2"
                shape="rounded-r-full"
            >
                <ChevronDown className={`size-4 transition-transform duration-200 ${open ? "rotate-180" : ""}`} />
            </BarButton>
        </motion.div>
    );
}

/**
 * Los iconos en segundo plano: un botón que despliega la lista de todos (con su nombre y sus
 * opciones: ModulePanels, TrayPanel), con los primeros en pequeño. Con `inline`, además, los que
 * Windows tiene a la vista, sueltos como en su barra
 */
function TraySection({ icons, inline, open, onToggle, onClick }: {
    icons: TrayIconInfo[] | null;
    inline: boolean;
    open: boolean;
    onToggle: (panel: TopBarPanel, anchor: HTMLElement) => void;
    onClick: (key: string, click: TrayClick) => void;
}) {
    const shown = icons?.filter((i) => !i.hidden && !i.system) ?? [];
    const preview = inline ? [] : shown.filter((i) => i.icon).slice(0, 3);
    const chevron = <ChevronDown className={`size-4 transition-transform duration-200 ${open ? "rotate-180" : ""}`} />;
    return (
        <motion.div layout="position" {...ITEM} role="group" aria-label="Iconos en segundo plano" className="flex shrink-0 items-center">
            <AnimatePresence initial={false}>
                {(inline ? shown : []).map((icon) => (
                    <motion.div key={icon.key} layout="position" {...ITEM} className="flex">
                        <TrayButton
                            icon={icon}
                            tip={null}
                            onClick={onClick}
                            className="h-[calc(var(--bar-h)-8px)] w-[calc(var(--bar-h)-6px)] rounded-full"
                            iconClassName="size-4"
                        />
                    </motion.div>
                ))}
            </AnimatePresence>
            {icons ? (
                <BarButton panel="tray" open={open} onToggle={onToggle} label="Iconos en segundo plano" className={preview.length ? "gap-1.5 pl-2.5 pr-1.5" : "px-1.5"}>
                    {preview.length > 0 && (
                        <span aria-hidden className="flex items-center gap-1">
                            {preview.map((icon) => (
                                <img key={icon.key} src={icon.icon!} alt="" draggable={false} className="size-[15px] object-contain" />
                            ))}
                        </span>
                    )}
                    {chevron}
                </BarButton>
            ) : (
                <PlainButton label="Bandeja de Windows" onPress={() => window.dockApi?.taskbar?.peek("tray")} className="px-1.5">
                    {chevron}
                </PlainButton>
            )}
        </motion.div>
    );
}

/**
 * Los escritorios virtuales como los de GNOME: un punto por escritorio y el que se ve, alargado.
 * Pulsar un punto va a ese escritorio, pulsar el resto abre la vista de tareas y la rueda pasa de
 * uno a otro. Con el puntero encima aparece el botón para crear otro
 */
function Workspaces({ desktops }: { desktops: DesktopsState }) {
    const [hover, setHover] = useState(false);
    const count = Math.max(1, desktops.count);
    return (
        <div
            role="group"
            aria-label="Escritorios: pulsa para ver todas las ventanas"
            onClick={() => action("overview")}
            onWheel={(e) => {
                const next = nextDesktop(desktops.current, count, e.deltaY);
                if (next !== null) action("desktop", next);
            }}
            onMouseEnter={() => setHover(true)}
            onMouseLeave={() => setHover(false)}
            className="flex h-[calc(var(--bar-h)-8px)] cursor-pointer items-center gap-1.5 rounded-full px-3 transition-colors duration-150 hover:bg-pill-fg/10"
        >
            {Array.from({ length: count }, (_, i) => {
                const active = i === desktops.current;
                const name = desktops.names[i];
                return (
                    <motion.button
                        key={i}
                        type="button"
                        aria-label={`Escritorio ${i + 1}${name ? `: ${name}` : ""}`}
                        aria-current={active}
                        onClick={(e) => {
                            e.stopPropagation();
                            if (!active) action("desktop", i);
                        }}
                        initial={false}
                        animate={{ width: active ? 30 : 8, opacity: active ? 1 : 0.5 }}
                        transition={SPRING}
                        className="h-2 rounded-full bg-(--pill-fg)"
                    />
                );
            })}
            <AnimatePresence>
                {hover && (
                    <motion.button
                        key="new"
                        type="button"
                        aria-label="Nuevo escritorio"
                        title="Nuevo escritorio"
                        onClick={(e) => {
                            e.stopPropagation();
                            action("desktop-new");
                        }}
                        initial={{ opacity: 0, width: 0 }}
                        animate={{ opacity: 1, width: 16 }}
                        exit={{ opacity: 0, width: 0 }}
                        transition={SPRING}
                        className="flex h-4 items-center justify-center overflow-hidden rounded-full text-pill-fg/70 hover:text-pill-fg"
                    >
                        <Plus className="size-3.5 shrink-0" />
                    </motion.button>
                )}
            </AnimatePresence>
        </div>
    );
}

/** CPU y memoria en la barra (la red, en su menú) */
function Stats() {
    const last = useSystemStore((s) => s.history[s.history.length - 1]);
    const cpu = last?.cpu ?? null;
    const ram = last ? percent(last.ram.used, last.ram.total) : null;
    return (
        <span className="flex items-center gap-2 tabular-nums">
            <span className="flex items-center gap-1">
                <Cpu className="size-3.5 text-pill-fg/70" />
                <span className="w-[3.2ch] text-right">{cpu === null ? "--" : `${Math.round(cpu)}%`}</span>
            </span>
            <span className="flex items-center gap-1">
                <MemoryStick className="size-3.5 text-pill-fg/70" />
                <span className="w-[3.2ch] text-right">{ram === null ? "--" : `${ram}%`}</span>
            </span>
        </span>
    );
}
