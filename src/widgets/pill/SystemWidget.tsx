import { useState } from "react";
import { SystemPeek } from "./peeks";
import { Activity } from "lucide-react";
import { Sparkline, type SparkSeries } from "@/components/charts/Sparkline";
import { PillContainer } from "@/components/PillContainer";
import { useSystemStats } from "@/hooks/useSystemStats";
import { useSettingsStore } from "@/stores/settings.store";
import { HISTORY_SIZE, useSystemStore } from "@/stores/system.store";
import { useWidgetsStore } from "@/stores/widgets.store";
import type { SystemStats } from "@/types/media";

const GB = 1024 ** 3;
const number = new Intl.NumberFormat("es-MX", { maximumFractionDigits: 1 });
const percent = (v: number | null) => (v === null ? "--" : `${Math.round(v)}%`);

/** 136 B/s · 1.2 KB/s · 3.4 MB/s */
function rate(bytes: number) {
    if (bytes < 1024) return `${Math.round(bytes)} B/s`;
    if (bytes < 1024 ** 2) return `${number.format(bytes / 1024)} KB/s`;
    return `${number.format(bytes / 1024 ** 2)} MB/s`;
}

const ago = (at: number, last: number) => {
    const s = Math.round((last - at) / 1000);
    return s <= 0 ? "ahora" : `hace ${s} s`;
};

const ramPercent = (s: SystemStats) => (s.ram.total ? (s.ram.used / s.ram.total) * 100 : null);

/**
 * Tarjeta de una métrica: el valor actual (o el del instante señalado en la gráfica) y su evolución.
 * Texto en el color del tema; el color solo en la gráfica.
 */
function Tile({ title, value, detail, series, max, history, readout }: {
    title: string;
    value: string;
    detail?: string;
    series: SparkSeries[];
    max: number;
    history: SystemStats[];
    readout: (s: SystemStats) => string; // texto del instante señalado
}) {
    const [index, setIndex] = useState<number | null>(null);
    const pointed = index !== null ? history[index] : null;
    const last = history[history.length - 1];

    return (
        <div className="flex min-w-0 flex-col gap-1.5 rounded-xl bg-pill-fg/5 p-2.5">
            <div className="flex items-baseline justify-between gap-2">
                <span className="text-[10px] font-medium uppercase tracking-wide text-pill-fg/50">{title}</span>
                {pointed && last && <span className="text-[10px] tabular-nums text-pill-fg/45">{ago(pointed.at, last.at)}</span>}
            </div>
            <p className="truncate text-base font-semibold leading-none tabular-nums">{pointed ? readout(pointed) : value}</p>
            {/* Siempre ocupa su línea (aunque esté vacía): así las gráficas de una fila quedan alineadas */}
            <p className="-mt-0.5 h-3.5 truncate text-[10px] tabular-nums text-pill-fg/50">{!pointed ? detail : null}</p>
            <Sparkline series={series} max={max} capacity={HISTORY_SIZE} height={32} onHover={setIndex} label={`${title}, último minuto`} />
        </div>
    );
}

function SystemPanel({ history }: { history: SystemStats[] }) {
    const last = history[history.length - 1];
    const accent = "var(--pill-accent)";
    // Bajada y subida en la misma escala (un solo eje); con un mínimo para que el ruido no parezca un pico
    const netMax = Math.max(64 * 1024, ...history.map((s) => Math.max(s.net.down, s.net.up)));

    if (!last) {
        return <p className="w-80 py-8 text-center text-xs text-pill-fg/45">Midiendo…</p>;
    }

    return (
        <div className="grid w-80 cursor-default grid-cols-2 gap-1.5" onClick={(e) => e.stopPropagation()}>
            <Tile
                title="CPU"
                value={percent(last.cpu)}
                series={[{ values: history.map((s) => s.cpu), color: accent, fill: true }]}
                max={100}
                history={history}
                readout={(s) => percent(s.cpu)}
            />
            <Tile
                title="Memoria"
                value={percent(ramPercent(last))}
                detail={`${number.format(last.ram.used / GB)} de ${number.format(last.ram.total / GB)} GB`}
                series={[{ values: history.map(ramPercent), color: accent, fill: true }]}
                max={100}
                history={history}
                readout={(s) => `${percent(ramPercent(s))} · ${number.format(s.ram.used / GB)} GB`}
            />
            <Tile
                title="GPU"
                value={last.gpu === null ? "No disponible" : percent(last.gpu)}
                series={[{ values: history.map((s) => s.gpu), color: accent, fill: true }]}
                max={100}
                history={history}
                readout={(s) => percent(s.gpu)}
            />
            <Tile
                title="Red"
                value={`↓ ${rate(last.net.down)}`}
                detail={`↑ ${rate(last.net.up)}`}
                series={[
                    { values: history.map((s) => s.net.down), color: accent, fill: true },
                    // Subida: tono apagado y trazo discontinuo (no depende solo del color)
                    { values: history.map((s) => s.net.up), color: "color-mix(in srgb, var(--pill-fg) 55%, transparent)", dashed: true },
                ]}
                max={netMax}
                history={history}
                readout={(s) => `↓ ${rate(s.net.down)} ↑ ${rate(s.net.up)}`}
            />
            <p className="col-span-2 px-1 text-[10px] text-pill-fg/40">Último minuto · línea discontinua = subida</p>
        </div>
    );
}

/** Monitor del sistema; desactivado en Configuración › Widgets no se muestra ni se mide nada. */
export function SystemWidget() {
    const enabled = useSettingsStore((s) => s.pills.systemMonitor);
    return enabled ? <SystemPill /> : null;
}

/** CPU en la barra; abierto, CPU, memoria, GPU y red con su evolución. */
function SystemPill() {
    const isOpen = useWidgetsStore((s) => s.activeId === "system");
    const history = useSystemStore((s) => s.history);
    useSystemStats(isOpen);

    const last = history[history.length - 1];
    const cpu = last?.cpu ?? null;

    return (
        <PillContainer
            id="system"
            peek={<SystemPeek />}
            label={`Monitor del sistema, CPU ${percent(cpu)}${last ? `, memoria ${percent(ramPercent(last))}` : ""}`}
            compact={<Activity className="w-5" />}
            collapsed={
                <div className="flex items-center gap-2">
                    <Activity className="w-5" />
                    <small className="w-8 tabular-nums">{percent(cpu)}</small>
                </div>
            }
            expanded={<SystemPanel history={history} />}
        />
    );
}
