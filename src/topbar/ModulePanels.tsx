import { createElement, useMemo } from "react";
import { Camera, Check, Cpu, EllipsisVertical, Lightbulb, LightbulbOff, Mic, Package, PanelBottom, Settings } from "lucide-react";
import { CameraView } from "@/alert/CameraView";
import { packageUrl, packageView, packagesChip, type FinanceView } from "@/lib/desktop-widgets";
import { sendHue } from "@/lib/hue";
import { productIcon } from "@/lib/package-icons";
import { shortName, statusText, type TrackedPackage } from "@/lib/packages";
import { isoDate } from "@/lib/subscriptions";
import { gigabytes, percent, rate } from "@/lib/topbar";
import { useHueStore } from "@/stores/hue.store";
import { usePrivacyStore } from "@/stores/privacy.store";
import { useSystemStore } from "@/stores/system.store";
import type { TrayClick, TrayIconInfo } from "@/types/taskbar";
import type { KeyboardState } from "@/types/topbar";
import { useThrottle } from "./hooks";
import { PanelRow, PanelTitle } from "./Panel";
import { BarSlider } from "./Slider";

const MAX_PACKAGES = 6;

/** Los paquetes en camino (y lo entregado hoy): pulsar uno abre su compra */
export function PackagesPanel({ shown, now, onClose }: { shown: TrackedPackage[]; now: number; onClose: () => void }) {
    const today = isoDate(new Date(now));
    return (
        <div className="flex flex-col p-2">
            <div className="px-1 pt-1">
                <PanelTitle>Paquetes · {packagesChip(shown, today)}</PanelTitle>
            </div>
            {shown.length === 0 ? (
                <div className="flex flex-col items-center gap-2 py-6 text-pill-fg/45">
                    <Package className="size-7" strokeWidth={1.6} />
                    <p className="text-[12px]">Nada en camino</p>
                </div>
            ) : (
                <ul className="flex flex-col gap-0.5">
                    {shown.slice(0, MAX_PACKAGES).map((p) => {
                        const view = packageView(p, today);
                        return (
                            <li key={p.id}>
                                <PanelRow
                                    label={`${shortName(p.product, 40)}: ${statusText(p, today)}. Abrir su compra`}
                                    onPress={() => {
                                        onClose();
                                        void window.dockApi?.openLink?.(packageUrl(p));
                                    }}
                                >
                                    <span className="flex size-8 shrink-0 items-center justify-center rounded-xl" style={{ background: `color-mix(in srgb, ${view.tone.soft} 22%, transparent)`, color: view.tone.soft }}>
                                        {createElement(productIcon(p.product), { className: "size-4" })}
                                    </span>
                                    <span className="min-w-0 flex-1 leading-tight">
                                        <span className="block truncate text-[13px] font-medium">{shortName(p.product, 40)}</span>
                                        <span className="block truncate text-[11px] text-pill-fg/55">{statusText(p, today)}</span>
                                        {/* El seguimiento en cuatro pasos */}
                                        <span className="mt-1.5 flex gap-1" aria-hidden>
                                            {[1, 2, 3, 4].map((n) => (
                                                <span key={n} className="h-1 flex-1 rounded-full" style={{ background: n <= view.step ? view.tone.soft : "color-mix(in srgb, currentColor 14%, transparent)" }} />
                                            ))}
                                        </span>
                                    </span>
                                </PanelRow>
                            </li>
                        );
                    })}
                </ul>
            )}
        </div>
    );
}

/** Lo gastado este mes, el presupuesto, los próximos cobros y los últimos movimientos */
export function ExpensesPanel({ view }: { view: FinanceView }) {
    return (
        <div className="flex flex-col gap-3 p-3">
            <div>
                <PanelTitle>Gastos de {view.month}</PanelTitle>
                <div className="flex items-baseline justify-between gap-2 px-1">
                    <p className="text-[24px] font-semibold tabular-nums leading-none">{view.spent}</p>
                    <p className="text-[12px] text-pill-fg/55">Hoy {view.today}</p>
                </div>
                {view.budget && (
                    <div className="mt-2.5 px-1">
                        <div className="h-1.5 overflow-hidden rounded-full bg-pill-fg/12">
                            <div className="h-full rounded-full transition-[width] duration-500" style={{ width: `${Math.min(100, view.budget.pct)}%`, background: view.tone.bar }} />
                        </div>
                        <p className="mt-1 text-[11px] text-pill-fg/55">{view.budget.text}</p>
                    </div>
                )}
            </div>
            {view.charges.length > 0 && (
                <div>
                    <PanelTitle>Próximos cobros</PanelTitle>
                    <ul className="flex flex-col gap-1">
                        {view.charges.map((c) => (
                            <li key={c.id} className="flex items-center gap-2.5 rounded-xl bg-pill-fg/6 px-2.5 py-1.5">
                                <span className="flex size-6 shrink-0 items-center justify-center rounded-lg text-[11px] font-bold text-white" style={{ background: c.color }}>
                                    {c.letter}
                                </span>
                                <span className="min-w-0 flex-1 truncate text-[12px]">{c.name}</span>
                                <span className="shrink-0 text-[11px] text-pill-fg/55">{c.when}</span>
                                <span className="shrink-0 text-[12px] font-medium tabular-nums">{c.short}</span>
                            </li>
                        ))}
                    </ul>
                </div>
            )}
            {view.moves.length > 0 && (
                <div>
                    <PanelTitle end={view.updated ? <span className="text-[11px] text-pill-fg/45">{view.updated}</span> : undefined}>Últimos movimientos</PanelTitle>
                    <ul className="flex flex-col gap-0.5">
                        {view.moves.map((m) => (
                            <li key={m.id} className="flex items-center gap-2.5 px-1.5 py-1">
                                <span className="size-2 shrink-0 rounded-full" style={{ background: m.dot }} />
                                <span className="min-w-0 flex-1 truncate text-[12px]">{m.title}</span>
                                <span className={`shrink-0 text-[12px] tabular-nums ${m.flow === "in" ? "text-emerald-400" : ""}`}>{m.amount}</span>
                            </li>
                        ))}
                    </ul>
                </div>
            )}
        </div>
    );
}

/** El foco Hue: encender o apagar y su brillo */
export function HuePanel() {
    const status = useHueStore((s) => s.status);
    const state = useHueStore((s) => s.state);
    const sendBrightness = useThrottle((value: number) => sendHue({ cmd: "brightness", value }), 120);
    const connected = status === "connected" && state;
    const on = !!state?.power;
    const text = status === "connected" ? (on ? "Encendido" : "Apagado") : status === "searching" ? "Buscando el foco…" : status === "unavailable" ? "No disponible" : "Sin conectar";
    return (
        <div className="flex flex-col gap-3 p-3">
            <div className="flex items-center gap-3">
                <span
                    className="flex size-10 shrink-0 items-center justify-center rounded-2xl transition-colors"
                    style={on && state?.color ? { background: `color-mix(in srgb, ${state.color} 35%, transparent)`, color: state.color } : undefined}
                >
                    {on ? <Lightbulb className="size-5" /> : <LightbulbOff className="size-5 text-pill-fg/50" />}
                </span>
                <div className="min-w-0 flex-1 leading-tight">
                    <p className="truncate text-[13px] font-semibold">{state?.name ?? "Foco Hue"}</p>
                    <p className="text-[12px] text-pill-fg/55">{text}</p>
                </div>
                <button
                    type="button"
                    role="switch"
                    aria-checked={on}
                    aria-label={on ? "Apagar el foco" : "Encender el foco"}
                    disabled={!connected}
                    onClick={() => sendHue({ cmd: "power", on: !on })}
                    className={`relative h-6 w-11 shrink-0 rounded-full transition-colors duration-200 disabled:opacity-40 ${on ? "bg-pill-accent" : "bg-pill-fg/20"}`}
                >
                    <span className={`absolute top-0.5 size-5 rounded-full bg-white shadow transition-[left] duration-200 ${on ? "left-[22px]" : "left-0.5"}`} />
                </button>
            </div>
            <div className="flex items-center gap-2 px-0.5">
                <Lightbulb className="size-4 shrink-0 text-pill-fg/55" />
                <BarSlider label="Brillo" value={state?.brightness ?? 0} disabled={!connected} onChange={(value) => {
                    useHueStore.getState().patch({ brightness: value, power: true });
                    sendBrightness(Math.max(1, value));
                }} />
                <span className="w-9 shrink-0 text-right text-[11px] tabular-nums text-pill-fg/55">{connected ? `${state?.brightness ?? 0}%` : "--"}</span>
            </div>
        </div>
    );
}

/** La cámara de la entrada en vivo, mientras está abierto */
export function CameraPanel() {
    return (
        <div className="flex flex-col gap-2 p-2.5">
            <div className="px-1 pt-0.5">
                <PanelTitle>Cámara de la entrada</PanelTitle>
            </div>
            <CameraView view="near" className="w-full" />
        </div>
    );
}

/** Los idiomas del teclado instalados: el elegido, para la ventana activa */
export function KeyboardPanel({ keyboard, onClose }: { keyboard: KeyboardState; onClose: () => void }) {
    return (
        <div className="flex flex-col p-2">
            <div className="px-1 pt-1">
                <PanelTitle>Teclado</PanelTitle>
            </div>
            {keyboard.layouts.map((layout) => {
                const current = layout.id === keyboard.current;
                return (
                    <PanelRow
                        key={layout.id}
                        active={current}
                        onPress={() => {
                            onClose();
                            if (!current) void window.dockApi?.quick?.setKeyboard(layout.id);
                        }}
                    >
                        <span className="flex h-6 w-9 shrink-0 items-center justify-center rounded-md bg-pill-fg/10 text-[11px] font-bold">{layout.short}</span>
                        <span className="min-w-0 flex-1 leading-tight">
                            <span className="block truncate text-[13px]">{layout.language ?? layout.short}</span>
                            {layout.layout && <span className="block truncate text-[11px] text-pill-fg/55">{layout.layout}</span>}
                        </span>
                        {current && <Check className="size-4 shrink-0 text-pill-accent" />}
                    </PanelRow>
                );
            })}
            <PanelRow
                onPress={() => {
                    onClose();
                    void window.dockApi?.search?.system("ms-settings:keyboard");
                }}
            >
                <Settings className="size-4 shrink-0 text-pill-fg/55" />
                <span className="text-[12px] text-pill-fg/70">Idiomas del teclado…</span>
            </PanelRow>
        </div>
    );
}

/** Quién usa ahora el micrófono o la cámara */
export function PrivacyPanel({ onClose }: { onClose: () => void }) {
    const microphone = usePrivacyStore((s) => s.microphone);
    const camera = usePrivacyStore((s) => s.camera);
    const groups = [
        { key: "camera" as const, title: "Cámara", icon: Camera, apps: camera },
        { key: "microphone" as const, title: "Micrófono", icon: Mic, apps: microphone },
    ].filter((g) => g.apps.length > 0);
    return (
        <div className="flex flex-col gap-2 p-2.5">
            {groups.map(({ key, title, icon: Icon, apps }) => (
                <div key={key}>
                    <div className="px-1">
                        <PanelTitle>{title}</PanelTitle>
                    </div>
                    {apps.map((app) => (
                        <PanelRow key={app.id}>
                            <Icon className="size-4 shrink-0 text-orange-400" />
                            <span className="min-w-0 flex-1 truncate text-[13px]">{app.name}</span>
                        </PanelRow>
                    ))}
                </div>
            ))}
            <PanelRow
                onPress={() => {
                    onClose();
                    window.dockApi?.openSettings(camera.length ? "camera" : "microphone");
                }}
            >
                <Settings className="size-4 shrink-0 text-pill-fg/55" />
                <span className="text-[12px] text-pill-fg/70">Privacidad de Windows…</span>
            </PanelRow>
        </div>
    );
}

/**
 * Los iconos en segundo plano que no van en la barra: los ocultos de Windows (los de su flecha) y
 * los del Explorador (la red y el volumen ya están en los ajustes rápidos). Al final, la bandeja de
 * Windows, por si falta alguno
 */
/** Lo que dice un icono de la bandeja: la primera línea es su nombre y el resto, cómo está */
function trayText(icon: TrayIconInfo) {
    const [name, ...rest] = icon.tip
        .split("\n")
        .map((line) => line.trim())
        .filter(Boolean);
    return { name: name ?? "Icono sin nombre", detail: rest.join(" · ") };
}

// Los de la bandeja por grupos: los que Windows tiene a la vista, los de su flecha y los suyos
const TRAY_GROUPS: { key: string; label: string; has: (icon: TrayIconInfo) => boolean }[] = [
    { key: "shown", label: "A la vista", has: (i) => !i.hidden && !i.system },
    { key: "hidden", label: "Ocultos", has: (i) => i.hidden && !i.system },
    { key: "system", label: "De Windows", has: (i) => !!i.system },
];

/**
 * Los iconos en segundo plano, en una lista que se despliega: cada uno con su nombre, cómo está y
 * sus opciones a mano. Pulsar la fila es el clic de siempre (abre la app o su ventana); «Opciones»,
 * el clic derecho: su menú, el de la propia app, sale junto al puntero
 */
export function TrayPanel({ icons, onClick, onWindows }: { icons: TrayIconInfo[]; onClick: (key: string, click: TrayClick) => void; onWindows: () => void }) {
    const groups = TRAY_GROUPS.map((g) => ({ ...g, items: icons.filter(g.has) })).filter((g) => g.items.length > 0);
    return (
        <div className="flex min-h-0 flex-col gap-1 p-2">
            <div className="px-1.5 pt-1">
                <PanelTitle end={icons.length > 0 && <span className="text-[11px] tabular-nums text-pill-fg/45">{icons.length}</span>}>En segundo plano</PanelTitle>
            </div>
            {icons.length === 0 && <p className="px-2.5 pb-1 text-[12px] text-pill-fg/55">Ninguno</p>}
            <div className="-mx-0.5 flex min-h-0 flex-col gap-2 overflow-y-auto px-0.5">
                {groups.map((g) => (
                    <div key={g.key} role="group" aria-label={g.label} className="flex flex-col gap-px">
                        {groups.length > 1 && <p className="px-2.5 pb-0.5 text-[10.5px] font-medium text-pill-fg/45">{g.label}</p>}
                        {g.items.map((icon) => (
                            <TrayRow key={icon.key} icon={icon} onClick={onClick} />
                        ))}
                    </div>
                ))}
            </div>
            <div className="mt-0.5 border-t border-pill-fg/8 pt-1">
                <PanelRow onPress={onWindows}>
                    <PanelBottom className="size-4 shrink-0 text-pill-fg/55" />
                    <span className="text-[12px] text-pill-fg/70">Bandeja de Windows…</span>
                </PanelRow>
            </div>
        </div>
    );
}

/** Una fila de la lista: el icono, su nombre y cómo está; a la derecha, sus opciones */
function TrayRow({ icon, onClick }: { icon: TrayIconInfo; onClick: (key: string, click: TrayClick) => void }) {
    const { name, detail } = trayText(icon);
    return (
        <div className="flex items-center gap-0.5 rounded-xl transition-colors hover:bg-pill-fg/8 has-[button:focus-visible]:bg-pill-fg/8">
            <button
                type="button"
                title={icon.tip.trim() || name}
                onClick={() => onClick(icon.key, "left")}
                onContextMenu={(e) => {
                    e.preventDefault();
                    onClick(icon.key, "right");
                }}
                className="flex min-w-0 flex-1 items-center gap-2.5 rounded-xl py-1.5 pl-2 pr-1 text-left outline-none"
            >
                <span className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-pill-fg/6">
                    {icon.icon ? <img src={icon.icon} alt="" draggable={false} className="size-[18px] object-contain" /> : <span className="size-2 rounded-full bg-pill-fg/40" />}
                </span>
                <span className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate text-[12.5px] font-medium leading-tight">{name}</span>
                    {detail && <span className="truncate text-[11px] leading-tight text-pill-fg/55">{detail}</span>}
                </span>
            </button>
            <button
                type="button"
                aria-label={`Opciones de ${name}`}
                title="Opciones"
                onClick={() => onClick(icon.key, "right")}
                className="mr-1 flex size-7 shrink-0 items-center justify-center rounded-lg text-pill-fg/55 outline-none transition-colors hover:bg-pill-fg/12 hover:text-pill-fg focus-visible:bg-pill-fg/12 focus-visible:text-pill-fg"
            >
                <EllipsisVertical className="size-4" />
            </button>
        </div>
    );
}

/** El monitor del sistema con sus barras */
export function StatsPanel() {
    const history = useSystemStore((s) => s.history);
    const last = history[history.length - 1];
    const rows = useMemo(() => {
        if (!last) return [];
        const ram = percent(last.ram.used, last.ram.total);
        return [
            { key: "cpu", label: "Procesador", value: last.cpu, text: last.cpu === null ? "--" : `${Math.round(last.cpu)} %` },
            { key: "gpu", label: "Gráficos", value: last.gpu, text: last.gpu === null ? "--" : `${Math.round(last.gpu)} %` },
            { key: "ram", label: "Memoria", value: ram, text: `${gigabytes(last.ram.used)} de ${gigabytes(last.ram.total)}` },
        ].filter((r) => r.key !== "gpu" || r.value !== null);
    }, [last]);
    return (
        <div className="flex flex-col gap-2.5 p-3">
            <PanelTitle>Sistema</PanelTitle>
            {!last && <p className="px-1 text-[12px] text-pill-fg/55">Midiendo…</p>}
            {rows.map((r) => (
                <div key={r.key} className="px-1">
                    <div className="flex items-baseline justify-between text-[12px]">
                        <span className="text-pill-fg/70">{r.label}</span>
                        <span className="font-medium tabular-nums">{r.text}</span>
                    </div>
                    <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-pill-fg/12">
                        <div className="h-full rounded-full bg-pill-accent transition-[width] duration-700" style={{ width: `${Math.min(100, r.value ?? 0)}%` }} />
                    </div>
                </div>
            ))}
            {last && (
                <div className="flex items-center justify-between px-1 text-[12px]">
                    <span className="text-pill-fg/70">Red</span>
                    <span className="tabular-nums">
                        ↓ {rate(last.net.down)} · ↑ {rate(last.net.up)}
                    </span>
                </div>
            )}
            <div className="flex items-center gap-1.5 px-1 pt-0.5 text-[11px] text-pill-fg/45">
                <Cpu className="size-3" />
                <span>Cada segundo mientras está abierto</span>
            </div>
        </div>
    );
}
