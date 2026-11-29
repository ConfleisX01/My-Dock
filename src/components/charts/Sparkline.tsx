import { useState, type PointerEvent } from "react";

export interface SparkSeries {
    values: (number | null)[]; // de más antiguo a más reciente; null = sin dato (hueco)
    color: string;
    dashed?: boolean; // segunda serie: se distingue también por el trazo, no solo por el color
    fill?: boolean; // área bajo la línea (solo la serie principal)
}

const VIEW_W = 100;

/**
 * Gráfica mínima de evolución (sin ejes): una o dos series en la misma escala, de 0 a `max`.
 * `capacity` fija el ancho en muestras: las más recientes quedan a la derecha aunque aún haya
 * pocas. Al pasar el puntero marca ese instante y avisa con onHover(índice | null).
 */
export function Sparkline({ series, max, capacity, height = 36, onHover, label }: {
    series: SparkSeries[];
    max: number;
    capacity: number;
    height?: number;
    onHover?: (index: number | null) => void;
    label: string; // nombre accesible ("CPU, últimos 60 s")
}) {
    const [hover, setHover] = useState<number | null>(null);
    const count = Math.max(...series.map((s) => s.values.length), 0);
    const offset = capacity - count; // huecos a la izquierda mientras se llena
    const x = (i: number) => ((offset + i) / Math.max(capacity - 1, 1)) * VIEW_W;
    // 1 px de margen arriba y abajo: una línea al 0 % o al 100 % no queda cortada
    const y = (v: number) => 1 + (1 - Math.min(Math.max(v / (max || 1), 0), 1)) * (height - 2);

    // Tramos continuos (un null corta la línea)
    const segments = (values: (number | null)[]) => {
        const out: [number, number][][] = [];
        let current: [number, number][] = [];
        values.forEach((v, i) => {
            if (v === null) {
                if (current.length) out.push(current);
                current = [];
            } else current.push([x(i), y(v)]);
        });
        if (current.length) out.push(current);
        return out;
    };

    const move = (e: PointerEvent<SVGSVGElement>) => {
        if (count === 0) return;
        const rect = e.currentTarget.getBoundingClientRect();
        const slot = Math.round(((e.clientX - rect.left) / rect.width) * (capacity - 1));
        const index = Math.min(Math.max(slot - offset, 0), count - 1);
        setHover(index);
        onHover?.(index);
    };
    const leave = () => {
        setHover(null);
        onHover?.(null);
    };

    return (
        <div className="relative">
        <svg
            role="img"
            aria-label={label}
            viewBox={`0 0 ${VIEW_W} ${height}`}
            preserveAspectRatio="none"
            className="block w-full touch-none overflow-visible"
            style={{ height }}
            onPointerMove={move}
            onPointerLeave={leave}
        >
            {/* Línea base (recesiva) */}
            <line x1={0} x2={VIEW_W} y1={height - 0.5} y2={height - 0.5} stroke="currentColor" strokeOpacity={0.1} vectorEffect="non-scaling-stroke" />

            {series.map((s, si) =>
                segments(s.values).map((points, pi) => {
                    const d = points.map(([px, py], i) => `${i ? "L" : "M"}${px.toFixed(2)},${py.toFixed(2)}`).join("");
                    return (
                        <g key={`${si}-${pi}`}>
                            {s.fill && points.length > 1 && (
                                <path
                                    d={`${d}L${points[points.length - 1][0].toFixed(2)},${height}L${points[0][0].toFixed(2)},${height}Z`}
                                    // En style (no como atributo): así admite var() y color-mix()
                                    style={{ fill: s.color, fillOpacity: 0.14 }}
                                />
                            )}
                            <path
                                d={d}
                                fill="none"
                                style={{ stroke: s.color }}
                                strokeWidth={2}
                                strokeLinejoin="round"
                                strokeLinecap="round"
                                strokeDasharray={s.dashed ? "3 3" : undefined}
                                vectorEffect="non-scaling-stroke"
                            />
                        </g>
                    );
                })
            )}

            {/* Instante señalado: guía vertical */}
            {hover !== null && (
                <line x1={x(hover)} x2={x(hover)} y1={0} y2={height} stroke="currentColor" strokeOpacity={0.35} vectorEffect="non-scaling-stroke" pointerEvents="none" />
            )}
        </svg>
        {/* Puntos del instante señalado, en HTML: dentro del SVG estirado saldrían ovalados */}
        {hover !== null &&
            series.map((s, si) => {
                const v = s.values[hover];
                return v === null || v === undefined ? null : (
                    <span
                        key={si}
                        aria-hidden
                        className="pointer-events-none absolute size-2 -translate-x-1/2 -translate-y-1/2 rounded-full ring-2 ring-(--pill-bg)"
                        style={{ left: `${x(hover)}%`, top: y(v), background: s.color }}
                    />
                );
            })}
        </div>
    );
}
