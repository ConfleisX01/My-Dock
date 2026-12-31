import { useRef, useState, type PointerEvent, type WheelEvent } from "react";

const clamp = (n: number) => Math.min(100, Math.max(0, Math.round(n)));

/**
 * Barra de nivel (0–100) que se arrastra, se pulsa o se mueve con la rueda (de 5 en 5), como las de
 * los ajustes rápidos de GNOME. `onChange` llega mientras se arrastra (quien la usa decide cada
 * cuánto lo manda); al soltar llega el valor final otra vez
 */
export function BarSlider({ value, label, onChange, disabled = false }: { value: number; label: string; onChange: (value: number) => void; disabled?: boolean }) {
    const track = useRef<HTMLDivElement>(null);
    const [dragging, setDragging] = useState<number | null>(null);
    const shown = dragging ?? value;

    const at = (clientX: number) => {
        const rect = track.current?.getBoundingClientRect();
        return rect && rect.width > 0 ? clamp(((clientX - rect.left) / rect.width) * 100) : value;
    };
    const down = (e: PointerEvent<HTMLDivElement>) => {
        if (disabled || e.button !== 0) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        const next = at(e.clientX);
        setDragging(next);
        onChange(next);
    };
    const move = (e: PointerEvent<HTMLDivElement>) => {
        if (dragging === null) return;
        const next = at(e.clientX);
        if (next === dragging) return;
        setDragging(next);
        onChange(next);
    };
    const up = (e: PointerEvent<HTMLDivElement>) => {
        if (dragging === null) return;
        e.currentTarget.releasePointerCapture(e.pointerId);
        onChange(at(e.clientX));
        setDragging(null);
    };
    const wheel = (e: WheelEvent<HTMLDivElement>) => {
        if (disabled || e.deltaY === 0) return;
        onChange(clamp(value + (e.deltaY < 0 ? 5 : -5)));
    };

    return (
        <div
            role="slider"
            aria-label={label}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={shown}
            aria-disabled={disabled}
            onPointerDown={down}
            onPointerMove={move}
            onPointerUp={up}
            onPointerCancel={() => setDragging(null)}
            onWheel={wheel}
            className={`group relative flex h-6 flex-1 touch-none items-center ${disabled ? "opacity-40" : "cursor-pointer"}`}
        >
            <div ref={track} className="relative h-1.5 w-full rounded-full bg-pill-fg/15">
                <div className={`absolute inset-y-0 left-0 rounded-full bg-pill-fg/85 ${dragging === null ? "transition-[width] duration-150" : ""}`} style={{ width: `${shown}%` }} />
                <div
                    className={`absolute top-1/2 size-4 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white shadow-[0_1px_4px_rgb(0_0_0/0.45)] transition-transform group-hover:scale-110 ${
                        dragging === null ? "transition-[left,transform] duration-150" : "scale-110"
                    }`}
                    style={{ left: `${shown}%` }}
                />
            </div>
        </div>
    );
}
