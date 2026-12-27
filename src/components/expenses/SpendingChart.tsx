import { useLayoutEffect, useRef, useState } from "react";
import { dayAt, money, moneyCompact, type Period } from "@/lib/expenses";

// Lo gastado cada día del mes: una columna por día (del color de acento del tema), la línea del ritmo
// de tu presupuesto (o tu promedio, con su nombre arriba a la derecha: sobre las columnas no se leía)
// y, al pasar el puntero, el día con su monto. Un clic en un día filtra la lista de abajo, que hace de
// tabla con todos los datos

const HEIGHT = 186;
const PAD = { top: 28, right: 10, bottom: 24, left: 48 };
/** Lo mínimo entre dos fechas del eje (de centro a centro), para que «30» y «31» no se encimen */
const MARK_GAP = 22;
const weekday = new Intl.DateTimeFormat("es-MX", { weekday: "short", day: "numeric", month: "short" });
const LINE_COLOR = "color-mix(in srgb, var(--pill-fg) 55%, transparent)";

/** Un máximo redondo para el eje (1, 2, 2.5 o 5 por potencia de 10) y sus marcas */
function niceTicks(max: number): number[] {
    if (!(max > 0)) return [0, 500, 1000];
    const raw = max / 3;
    const power = 10 ** Math.floor(Math.log10(raw));
    const step = [1, 2, 2.5, 5, 10].map((m) => m * power).find((s) => s >= raw) ?? 10 * power;
    const ticks: number[] = [];
    for (let v = 0; v < max + step * 0.001; v += step) ticks.push(Math.round(v * 100) / 100);
    if (ticks[ticks.length - 1] < max) ticks.push(ticks[ticks.length - 1] + step);
    return ticks;
}

/** Columna con las esquinas de arriba redondeadas (4 px) y la base recta */
function columnPath(x: number, y: number, w: number, h: number) {
    const r = Math.min(4, w / 2, h);
    return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`;
}

export function SpendingChart({ period, daily, dailyCount, today, reference, selected, onSelect }: {
    period: Period;
    daily: number[];
    dailyCount: number[];
    /** El día de hoy en el periodo (null si el periodo ya pasó) */
    today: number | null;
    /** La línea: el ritmo de tu presupuesto o tu promedio diario */
    reference: { label: string; value: number } | null;
    selected: number | null;
    onSelect: (day: number | null) => void;
}) {
    const box = useRef<HTMLDivElement>(null);
    const [width, setWidth] = useState(620);
    const [hover, setHover] = useState<number | null>(null);

    useLayoutEffect(() => {
        const el = box.current;
        if (!el) return;
        const observer = new ResizeObserver(([entry]) => setWidth(Math.max(240, entry.contentRect.width)));
        observer.observe(el);
        return () => observer.disconnect();
    }, []);

    const days = daily.length;
    const ticks = niceTicks(Math.max(...daily, reference?.value ?? 0) * 1.08);
    const top = ticks[ticks.length - 1] || 1;
    const plotW = width - PAD.left - PAD.right;
    const plotH = HEIGHT - PAD.top - PAD.bottom;
    const slot = plotW / days;
    const barW = Math.max(3, Math.min(24, slot - 2, slot * 0.64));
    const y = (v: number) => PAD.top + plotH - (v / top) * plotH;
    const xOf = (i: number) => PAD.left + i * slot + slot / 2;

    // Las fechas de abajo: «Hoy», el primero, el último y cada 5 días, en ese orden; la que no cabe
    // junto a una que ya está, se queda fuera
    const marks: number[] = [];
    const fives = Array.from({ length: days }, (_, i) => i).filter((i) => dayAt(period, i).getDate() % 5 === 0);
    for (const i of [today, 0, days - 1, ...fives]) {
        if (i !== null && marks.every((m) => Math.abs(m - i) * slot >= MARK_GAP)) marks.push(i);
    }

    const peak = daily.reduce((best, v, i) => (v > daily[best] ? i : best), 0);
    const shown = hover ?? selected;
    const line = reference && reference.value > 0 ? reference : null;

    return (
        <div ref={box} className="relative select-none">
            {line && (
                <p className="absolute top-1 right-2.5 flex items-center gap-1.5 text-[10px] font-medium text-pill-fg/60">
                    <svg width="18" height="2" aria-hidden className="shrink-0">
                        <line x1="0" x2="18" y1="1" y2="1" stroke={LINE_COLOR} strokeWidth={1.5} strokeDasharray="6 4" />
                    </svg>
                    {line.label} · {money(line.value)} al día
                </p>
            )}
            <svg
                width={width}
                height={HEIGHT}
                role="img"
                aria-label={`${daily[peak] > 0 ? `Gasto por día. El que más: ${weekday.format(dayAt(period, peak))}, ${money(daily[peak])}` : "Gasto por día: sin gastos"}${line ? `. ${line.label}: ${money(line.value)} al día` : ""}`}
                onPointerLeave={() => setHover(null)}
            >
                {/* Las marcas del eje: líneas finas, sin protagonismo */}
                {ticks.map((t) => (
                    <g key={t}>
                        <line x1={PAD.left} x2={width - PAD.right} y1={y(t)} y2={y(t)} stroke="color-mix(in srgb, var(--pill-fg) 9%, transparent)" strokeWidth={1} />
                        <text x={PAD.left - 8} y={y(t)} dy="0.32em" textAnchor="end" className="fill-pill-fg/40 text-[10px] tabular-nums">
                            {moneyCompact(t)}
                        </text>
                    </g>
                ))}

                {daily.map((v, i) => {
                    if (v <= 0) return null;
                    const h = Math.max(2, (v / top) * plotH);
                    const dim = selected !== null && selected !== i;
                    return (
                        <path
                            key={i}
                            d={columnPath(xOf(i) - barW / 2, PAD.top + plotH - h, barW, h)}
                            fill="var(--pill-accent)"
                            opacity={dim ? 0.3 : hover === i ? 0.82 : 1}
                            className="transition-opacity duration-150"
                        />
                    );
                })}

                {/* La línea de referencia: punteada, sobre las columnas (su nombre va arriba, en la clave) */}
                {line && (
                    <line
                        x1={PAD.left}
                        x2={width - PAD.right}
                        y1={y(line.value)}
                        y2={y(line.value)}
                        stroke={LINE_COLOR}
                        strokeWidth={1.5}
                        strokeDasharray="6 4"
                    />
                )}

                {marks.map((i) => (
                    <text
                        key={i}
                        x={xOf(i)}
                        y={HEIGHT - 6}
                        textAnchor="middle"
                        className={`text-[10px] tabular-nums ${i === today ? "fill-pill-fg font-semibold" : "fill-pill-fg/40"}`}
                    >
                        {i === today ? "Hoy" : dayAt(period, i).getDate()}
                    </text>
                ))}

                {/* Cada día es su propia zona: más grande que la columna */}
                {daily.map((_, i) => (
                    <rect
                        key={i}
                        x={PAD.left + i * slot}
                        y={PAD.top}
                        width={slot}
                        height={plotH}
                        fill="transparent"
                        className="cursor-pointer"
                        onPointerEnter={() => setHover(i)}
                        onClick={() => onSelect(selected === i ? null : i)}
                    />
                ))}
            </svg>

            {shown !== null && (
                <div
                    className="pointer-events-none absolute top-0 z-10 -translate-x-1/2 rounded-lg bg-(--panel-bg) px-2.5 py-1.5 text-center shadow-lg ring-1 ring-pill-fg/10"
                    style={{ left: Math.min(width - 70, Math.max(70, xOf(shown))) }}
                >
                    <p className="text-[13px] font-semibold tabular-nums text-pill-fg">{money(daily[shown])}</p>
                    <p className="whitespace-nowrap text-[10px] text-pill-fg/55">
                        {weekday.format(dayAt(period, shown))} · {dailyCount[shown] === 1 ? "1 gasto" : `${dailyCount[shown]} gastos`}
                    </p>
                </div>
            )}
        </div>
    );
}
