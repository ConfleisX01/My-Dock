"use client";

import { RotateCcw } from "lucide-react";
import { useThemeStore } from "../../store/theme.store";
import { PRESETS, type PillTheme } from "../../themes";
import { SectionHeader } from "../SectionHeader";

type ColorKey = "background" | "border" | "text" | "highlight";
type OpacityKey = "backgroundOpacity" | "borderOpacity" | "highlightOpacity";

const FIELDS: { label: string; color: ColorKey; opacity?: OpacityKey }[] = [
    { label: "Fondo", color: "background", opacity: "backgroundOpacity" },
    { label: "Borde", color: "border", opacity: "borderOpacity" },
    { label: "Texto", color: "text" },
    { label: "Resaltado", color: "highlight", opacity: "highlightOpacity" },
];

function Swatch({ pill, active, name, onClick }: {
    pill: PillTheme;
    active: boolean;
    name: string;
    onClick: () => void;
}) {
    return (
        <button
            type="button"
            title={name}
            onClick={onClick}
            className={`flex flex-col items-center gap-1 rounded-lg p-1 transition hover:bg-white/10 ${
                active ? "bg-white/10" : ""
            }`}
        >
            <span
                className="size-7 rounded-full border-2"
                style={{
                    background: `color-mix(in srgb, ${pill.background} ${Math.max(pill.backgroundOpacity, 60)}%, transparent)`,
                    borderColor: pill.border,
                    boxShadow: `inset 0 0 0 6px color-mix(in srgb, ${pill.highlight} ${pill.highlightOpacity}%, transparent)`,
                }}
            />
            <span className="text-[10px] text-white/60">{name}</span>
        </button>
    );
}

function ColorField({ label, color, opacity }: (typeof FIELDS)[number]) {
    const pill = useThemeStore((s) => s.pill);
    const setPill = useThemeStore((s) => s.setPill);

    return (
        <label className="flex items-center gap-3 text-xs">
            <input
                type="color"
                value={pill[color]}
                onChange={(e) => setPill({ [color]: e.target.value })}
                className="size-6 shrink-0 cursor-pointer rounded-md border border-white/20 bg-transparent p-0 [&::-webkit-color-swatch-wrapper]:p-0 [&::-webkit-color-swatch]:rounded-md [&::-webkit-color-swatch]:border-none"
            />
            <span className="w-16 text-white/70">{label}</span>
            {opacity ? (
                <>
                    <input
                        type="range"
                        min={0}
                        max={100}
                        value={pill[opacity]}
                        onChange={(e) => setPill({ [opacity]: Number(e.target.value) })}
                        className="h-1 min-w-0 flex-1 cursor-pointer accent-white"
                    />
                    <span className="w-8 text-right tabular-nums text-white/40">{pill[opacity]}%</span>
                </>
            ) : (
                <span className="flex-1 text-right font-mono uppercase text-white/40">{pill[color]}</span>
            )}
        </label>
    );
}

export function AppearanceSection() {
    const presetId = useThemeStore((s) => s.presetId);
    const applyPreset = useThemeStore((s) => s.applyPreset);
    const reset = useThemeStore((s) => s.reset);

    return (
        <div className="flex flex-col gap-3">
            <SectionHeader
                title="Apariencia"
                description="Colores de las píldoras del dock"
                action={
                    <button
                        type="button"
                        onClick={reset}
                        className="flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-xs text-white/60 transition-colors hover:bg-white/10 hover:text-white"
                    >
                        <RotateCcw className="size-3" />
                        Restablecer
                    </button>
                }
            />

            <div className="flex justify-between">
                {PRESETS.map((p) => (
                    <Swatch
                        key={p.id}
                        name={p.name}
                        pill={p.pill}
                        active={presetId === p.id}
                        onClick={() => applyPreset(p.id)}
                    />
                ))}
            </div>

            <div className="flex flex-col gap-2.5 rounded-xl bg-white/5 p-3">
                {FIELDS.map((f) => <ColorField key={f.color} {...f} />)}
            </div>
        </div>
    );
}
