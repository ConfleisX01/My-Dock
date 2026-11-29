import type { ReactNode } from "react";

/**
 * Anillo de progreso (lo que queda). Se actualiza una vez por segundo; la transición de CSS
 * rellena el hueco para que avance de forma continua.
 */
export function TimerRing({ size, stroke, progress, color, children }: {
    size: number;
    stroke: number;
    progress: number; // 0-1: fracción que queda
    color: string;
    children?: ReactNode;
}) {
    const radius = (size - stroke) / 2;
    const circumference = 2 * Math.PI * radius;
    const offset = circumference * (1 - Math.min(Math.max(progress, 0), 1));

    return (
        <div className="relative shrink-0" style={{ width: size, height: size }}>
            <svg viewBox={`0 0 ${size} ${size}`} className="size-full -rotate-90" aria-hidden>
                <circle cx={size / 2} cy={size / 2} r={radius} fill="none" stroke="currentColor" strokeOpacity={0.12} strokeWidth={stroke} />
                <circle
                    cx={size / 2}
                    cy={size / 2}
                    r={radius}
                    fill="none"
                    stroke={color}
                    strokeWidth={stroke}
                    strokeLinecap="round"
                    strokeDasharray={circumference}
                    style={{ strokeDashoffset: offset, transition: "stroke-dashoffset 1s linear, stroke 0.3s" }}
                />
            </svg>
            {children && <div className="absolute inset-0 flex flex-col items-center justify-center">{children}</div>}
        </div>
    );
}
