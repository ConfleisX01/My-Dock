import { useContext, useEffect, useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from "react";
import * as motion from "motion/react-client";
import type { LucideIcon } from "lucide-react";
import {
    Activity, ArrowRight, Bell, CalendarDays, ClipboardList, Clock, CloudSun, Component, Eye, GripVertical, Layers, Lightbulb, Lock, Minimize2,
    Music, Package, Rocket, Settings, ShieldCheck, Timer, Wallet,
} from "lucide-react";
import { Button } from "@heroui/react";
import { cn } from "cn";
import { useScreenPanelStore, type ScreenSection } from "@/stores/screen-panel.store";
import { DEFAULT_PILLS, pillOnDesktop, useSettingsStore, type OthersEffect } from "@/stores/settings.store";
import { LOCKED_PILLS, placePillInLayout, type PillLayoutItem, type PillZone } from "@/widgets/pill-layout";
import { MovedHints } from "./settings-context";
import { PageActions, ResetButton, Segmented, SettingsGroup, SettingsRow, SettingsSwitch } from "./SettingsControls";

const META: Record<string, { label: string; hint: string; icon: LucideIcon }> = {
    clock: { label: "Reloj", hint: "Hora actual", icon: Clock },
    calendar: { label: "Calendario", hint: "Fecha y eventos", icon: CalendarDays },
    weather: { label: "Clima", hint: "Temperatura y pronóstico", icon: CloudSun },
    player: { label: "Reproductor", hint: "Música en reproducción", icon: Music },
    launcher: { label: "Lanzador", hint: "Juegos y aplicaciones", icon: Rocket },
    productivity: { label: "Productividad", hint: "Tareas, notas y recordatorios", icon: Component },
    clipboard: { label: "Portapapeles", hint: "Historial de lo copiado", icon: ClipboardList },
    system: { label: "Monitor del sistema", hint: "CPU, memoria, GPU y red; oculta, no mide nada", icon: Activity },
    hue: { label: "Luz Hue", hint: "Solo aparece mientras el foco está conectado por Bluetooth", icon: Lightbulb },
    privacy: { label: "Privacidad", hint: "Solo aparece con el micrófono o la cámara en uso", icon: ShieldCheck },
    packages: { label: "Paquetes", hint: "Solo aparece mientras algo va en camino", icon: Package },
    expenses: { label: "Gastos", hint: "Lo gastado en el mes; solo aparece si hay movimientos", icon: Wallet },
    notifications: { label: "Notificaciones", hint: "Historial de avisos", icon: Bell },
    settings: { label: "Configuración", hint: "En la barra de apps; arriba solo si la ocultas", icon: Settings },
};

const meta = (id: string) => META[id] ?? { label: id, hint: "", icon: Component };

const ZONES: { zone: PillZone; title: string }[] = [
    { zone: "left", title: "Izquierda" },
    { zone: "right", title: "Derecha" },
];

// Lo que estaba aquí y ahora tiene su sitio (se ve hasta que visitas la página una vez)
const MOVED: { label: string; to: string; section: ScreenSection }[] = [
    { label: "Foco Hue", to: "Widgets › Foco Hue", section: "hue" },
    { label: "Pomodoro", to: "Avisos › Concentración", section: "focus" },
    { label: "Historial del portapapeles", to: "Widgets › Portapapeles", section: "clipboard" },
    { label: "Actividades en vivo", to: "Avisos › Actividades en vivo", section: "activities" },
    { label: "Animaciones", to: "Aspecto › Apariencia", section: "appearance" },
];

const DRAG_THRESHOLD_PX = 5; // menos que esto es un clic, no un arrastre

interface Drag {
    id: string;
    from: PillZone;
    zone: PillZone;
    index: number; // posición dentro de `zone`, sin contar la que se arrastra
}

/** La posición `index` de `zone` (contando las demás de esa zona), como «delante de tal» o «al final» */
function slotAt(layout: PillLayoutItem[], id: string, zone: PillZone, index: number): [string | null, "before" | "after"] {
    const others = layout.filter((p) => p.zone === zone && p.id !== id);
    return index < others.length ? [others[index].id, "before"] : [null, "after"];
}

const placeAt = (layout: PillLayoutItem[], id: string, zone: PillZone, index: number) =>
    placePillInLayout(layout, id, zone, ...slotAt(layout, id, zone, index));

/**
 * Arrastrar con el puntero para ordenar y cambiar de lado. Con eventos de puntero y no con el
 * arrastre HTML5: en Windows la ventana del dock tiene el drop de archivos de Tauri, que lo anula
 * (igual que la barra de apps, ver widgets/taskbar/useReorder.ts).
 */
function usePillDrag(layout: PillLayoutItem[]) {
    const [drag, setDrag] = useState<Drag | null>(null);
    const rows = useRef(new Map<string, HTMLElement>());
    const zones = useRef(new Map<PillZone, HTMLElement>());

    const registerRow = (id: string) => (node: HTMLElement | null) => {
        if (node) rows.current.set(id, node);
        else rows.current.delete(id);
    };
    const registerZone = (zone: PillZone) => (node: HTMLElement | null) => {
        if (node) zones.current.set(zone, node);
        else zones.current.delete(zone);
    };

    const start = (id: string, from: PillZone) => (e: ReactPointerEvent) => {
        if (e.button !== 0 || (e.target as Element).closest("[data-no-drag]")) return;
        const origin = { x: e.clientX, y: e.clientY };
        let current: Drag | null = null;

        const move = (ev: PointerEvent) => {
            if (!current && Math.hypot(ev.clientX - origin.x, ev.clientY - origin.y) < DRAG_THRESHOLD_PX) return;
            // Lado: la columna más cercana al puntero
            let zone: PillZone = from;
            let best = Infinity;
            for (const [z, node] of zones.current) {
                const box = node.getBoundingClientRect();
                const distance = ev.clientX < box.left ? box.left - ev.clientX : ev.clientX > box.right ? ev.clientX - box.right : 0;
                if (distance < best) {
                    best = distance;
                    zone = z;
                }
            }
            // Hueco: detrás de las que tienen su centro por encima del puntero
            let index = 0;
            for (const p of layout) {
                if (p.zone !== zone || p.id === id) continue;
                const box = rows.current.get(p.id)?.getBoundingClientRect();
                if (box && ev.clientY > box.top + box.height / 2) index++;
            }
            if (current && current.zone === zone && current.index === index) return;
            current = { id, from, zone, index };
            setDrag(current);
        };

        const end = (ev: PointerEvent) => {
            window.removeEventListener("pointermove", move, true);
            window.removeEventListener("pointerup", end, true);
            window.removeEventListener("pointercancel", end, true);
            if (current && ev.type === "pointerup") {
                const { pillLayout, placePill } = useSettingsStore.getState();
                placePill(current.id, current.zone, ...slotAt(pillLayout, current.id, current.zone, current.index));
            }
            setDrag(null);
        };

        window.addEventListener("pointermove", move, true);
        window.addEventListener("pointerup", end, true);
        window.addEventListener("pointercancel", end, true);
    };

    // Mientras se arrastra se ve dónde quedaría (los vecinos se apartan); al soltar se guarda
    const shown = drag ? placeAt(layout, drag.id, drag.zone, drag.index) : layout;
    return { drag, shown, start, registerRow, registerZone };
}

// Barra del dock en miniatura con la distribución elegida
function LayoutPreview({ items }: { items: PillLayoutItem[] }) {
    const desktop = useSettingsStore((s) => s.desktopWidgets);
    const zone = (z: PillZone) =>
        items
            .filter((i) => i.zone === z && i.visible && !pillOnDesktop(desktop, i.id))
            .map((i) => {
                const { label, icon: Icon } = meta(i.id);
                return (
                    <motion.span
                        layout="position"
                        key={i.id}
                        title={label}
                        className="relative flex size-8 items-center justify-center rounded-full border border-(--pill-border) pill-surface text-(--pill-fg)"
                    >
                        <Icon className="size-3.75" />
                    </motion.span>
                );
            });

    return (
        <SettingsGroup title="Vista previa">
            <div className="flex items-center justify-between gap-4 rounded-xl bg-[linear-gradient(135deg,#1e293b,#0f172a)] px-3.5 py-3">
                <div className="flex min-h-8 items-center gap-1.5">{zone("left")}</div>
                <div className="flex min-h-8 items-center gap-1.5">{zone("right")}</div>
            </div>
        </SettingsGroup>
    );
}

function OrderAndSide() {
    const layout = useSettingsStore((s) => s.pillLayout);
    const movePill = useSettingsStore((s) => s.movePill);
    const setPillZone = useSettingsStore((s) => s.setPillZone);
    const setPillVisible = useSettingsStore((s) => s.setPillVisible);
    const desktop = useSettingsStore((s) => s.desktopWidgets);
    const { drag, shown, start, registerRow, registerZone } = usePillDrag(layout);
    const handles = useRef(new Map<string, HTMLButtonElement>());
    // Al pasarla de lado con el teclado la fila cambia de lista: el foco vuelve a su asa
    const refocus = useRef<string | null>(null);

    useEffect(() => {
        if (!refocus.current) return;
        handles.current.get(refocus.current)?.focus();
        refocus.current = null;
    }, [layout]);

    const onHandleKey = (item: PillLayoutItem) => (e: KeyboardEvent) => {
        if (e.key === "ArrowUp" || e.key === "ArrowDown") {
            e.preventDefault();
            movePill(item.id, e.key === "ArrowUp" ? -1 : 1);
        } else if ((e.key === "ArrowLeft" && item.zone === "right") || (e.key === "ArrowRight" && item.zone === "left")) {
            e.preventDefault();
            refocus.current = item.id;
            setPillZone(item.id, e.key === "ArrowLeft" ? "left" : "right");
        }
    };

    return (
        <section className="flex flex-col gap-1.5">
            <div className="flex min-h-5 items-center justify-between gap-3 px-1">
                <h3 className="text-[10px] font-semibold uppercase tracking-wider text-pill-fg/50">Orden y lado</h3>
                <p className="text-[10px] text-pill-fg/45">Arrastra una píldora para cambiar su orden o pasarla al otro lado</p>
            </div>
            <div className={cn("grid grid-cols-2 items-start gap-3.5", drag && "cursor-grabbing select-none")}>
                {ZONES.map(({ zone, title }) => {
                    const items = shown.filter((i) => i.zone === zone);
                    const visible = items.filter((i) => i.visible).length;
                    const target = drag?.zone === zone && drag.from !== zone;
                    return (
                        <div key={zone} className="flex flex-col gap-1.5">
                            <div className="flex justify-between px-1 text-[11.5px]">
                                <span className="font-semibold text-pill-fg/85">{title}</span>
                                <span className="text-pill-fg/45">{visible === items.length ? `${visible}` : `${visible} de ${items.length}`}</span>
                            </div>
                            <div
                                ref={registerZone(zone)}
                                role="list"
                                aria-label={`Píldoras de la ${title.toLowerCase()}`}
                                className={cn(
                                    "flex min-h-12 flex-col overflow-hidden rounded-xl bg-pill-fg/5 ring-1 ring-transparent transition-shadow",
                                    target && "ring-pill-accent/50"
                                )}
                            >
                                {items.map((item, index) => {
                                    const { label, hint, icon: Icon } = meta(item.id);
                                    const locked = LOCKED_PILLS.has(item.id);
                                    // Su widget está en el escritorio y la sustituye (Widgets › Widgets del escritorio)
                                    const onDesktop = pillOnDesktop(desktop, item.id);
                                    const faded = !item.visible || onDesktop;
                                    const dragged = drag?.id === item.id;
                                    return (
                                        <motion.div
                                            layout="position"
                                            transition={{ type: "spring", duration: 0.25, bounce: 0.1 }}
                                            key={item.id}
                                            ref={registerRow(item.id)}
                                            role="listitem"
                                            onPointerDownCapture={start(item.id, item.zone)}
                                            className={cn(
                                                "flex min-h-11.5 cursor-grab select-none items-center gap-2 py-1.5 pl-1.5 pr-2.5 text-xs",
                                                index > 0 && "border-t border-pill-fg/5",
                                                dragged && "relative z-10 bg-pill-accent/10 ring-1 ring-pill-accent/40"
                                            )}
                                        >
                                            <Button
                                                ref={(node) => {
                                                    if (node) handles.current.set(item.id, node);
                                                    else handles.current.delete(item.id);
                                                }}
                                                isIconOnly
                                                variant="ghost"
                                                size="sm"
                                                aria-label={`Mover ${label}: flechas arriba y abajo para ordenar, izquierda y derecha para cambiar de lado`}
                                                onKeyDown={onHandleKey(item)}
                                                className="size-6 min-w-0 cursor-grab text-pill-fg/40 hover:text-pill-fg/80"
                                            >
                                                <GripVertical className="size-3.5" />
                                            </Button>
                                            <span className={cn("flex size-7 shrink-0 items-center justify-center rounded-lg bg-pill-fg/5 text-pill-fg/70", faded && "opacity-40")}>
                                                <Icon className="size-3.5" />
                                            </span>
                                            <span className={cn("min-w-0 flex-1", faded && "opacity-40")}>
                                                <span className="block truncate text-[12.5px] text-pill-fg/85">{label}</span>
                                                <span className="block truncate text-[10.5px] text-pill-fg/45">{onDesktop ? "Ahora en el escritorio: Widgets › Widgets del escritorio" : hint}</span>
                                            </span>
                                            {locked ? (
                                                <span title="Siempre visible" className="flex text-pill-fg/45">
                                                    <Lock className="size-3.5" aria-label="Siempre visible" />
                                                </span>
                                            ) : (
                                                <span data-no-drag className="flex">
                                                    <SettingsSwitch
                                                        label={`Mostrar ${label}`}
                                                        isSelected={item.visible}
                                                        onChange={(visible) => setPillVisible(item.id, visible)}
                                                    />
                                                </span>
                                            )}
                                        </motion.div>
                                    );
                                })}
                                {(target || items.length === 0) && (
                                    <p className="m-1.5 rounded-lg border border-dashed border-pill-accent/50 p-2 text-center text-[11px] text-pill-accent">
                                        {target ? "Suelta aquí para pasarla a este lado" : "Arrastra aquí una píldora"}
                                    </p>
                                )}
                            </div>
                        </div>
                    );
                })}
            </div>
        </section>
    );
}

function MovedElsewhere() {
    const fresh = useContext(MovedHints);
    if (!fresh) return null;

    return (
        <SettingsGroup title="Se movió a otra sección">
            {MOVED.map(({ label, to, section }) => (
                <Button
                    key={section}
                    variant="ghost"
                    fullWidth
                    onPress={() => useScreenPanelStore.getState().setSection(section)}
                    className="h-10 justify-start gap-2.5 rounded-none px-3 text-xs font-normal text-pill-fg/80"
                >
                    <span className="flex-1 text-left">{label}</span>
                    <span className="text-pill-fg/50">{to}</span>
                    <ArrowRight className="size-3.5 text-pill-accent" />
                </Button>
            ))}
        </SettingsGroup>
    );
}

/** Qué píldoras se ven, en qué lado y cómo se portan al abrir una (antes, la mitad de Widgets) */
export function PillsSection() {
    const layout = useSettingsStore((s) => s.pillLayout);
    const resetPillLayout = useSettingsStore((s) => s.resetPillLayout);
    const pills = useSettingsStore((s) => s.pills);
    const setPills = useSettingsStore((s) => s.setPills);

    // Solo lo de esta página: el color de la portada y el portapapeles tienen la suya
    const reset = () => {
        resetPillLayout();
        const { autoClose, closeAfterMs, othersEffect, compactOthers, hoverPreview } = DEFAULT_PILLS;
        setPills({ autoClose, closeAfterMs, othersEffect, compactOthers, hoverPreview });
    };

    return (
        <div className="flex flex-col gap-5">
            <PageActions>
                <ResetButton onPress={reset} />
            </PageActions>

            <LayoutPreview items={layout} />

            <OrderAndSide />

            <SettingsGroup title="Al abrir una píldora">
                <SettingsRow label="Cerrar sola" hint="Desde que dejas de usarla; con el puntero encima o escribiendo no se cierra" icon={Timer}>
                    <Segmented<number>
                        label="Segundos antes de cerrar"
                        value={pills.closeAfterMs}
                        isDisabled={!pills.autoClose}
                        onChange={(closeAfterMs) => setPills({ closeAfterMs })}
                        options={[3, 5, 8, 10, 15].map((s) => ({ value: s * 1000, label: `${s} s` }))}
                    />
                    <SettingsSwitch label="Cerrar sola" isSelected={pills.autoClose} onChange={(autoClose) => setPills({ autoClose })} />
                </SettingsRow>
                <SettingsRow label="Las demás píldoras" hint="Pasa el puntero (o el foco) sobre una para verla normal" icon={Layers}>
                    <Segmented<OthersEffect>
                        label="Qué les pasa a las demás píldoras"
                        value={pills.othersEffect}
                        onChange={(othersEffect) => setPills({ othersEffect })}
                        options={[
                            { value: "recede", label: "Al fondo" },
                            { value: "dim", label: "Atenuar" },
                            { value: "none", label: "Sin cambios" },
                        ]}
                    />
                </SettingsRow>
                <SettingsRow label="Modo compacto" hint="Además, las demás se quedan solo con su icono" icon={Minimize2}>
                    <SettingsSwitch label="Modo compacto" isSelected={pills.compactOthers} onChange={(compactOthers) => setPills({ compactOthers })} />
                </SettingsRow>
                <SettingsRow label="Vista previa al pasar el puntero" hint="Un resumen debajo de la píldora; clic para abrirla entera" icon={Eye}>
                    <SettingsSwitch
                        label="Vista previa al pasar el puntero"
                        isSelected={pills.hoverPreview}
                        onChange={(hoverPreview) => setPills({ hoverPreview })}
                    />
                </SettingsRow>
            </SettingsGroup>

            <MovedElsewhere />
        </div>
    );
}
