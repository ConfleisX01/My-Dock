import type { ReactNode } from "react";
import { Check, Clock, Music, Paintbrush, Settings } from "lucide-react";
import { Button } from "@heroui/react";
import { useThemeStore } from "@/stores/theme.store";
import { PRESETS, type PillTheme } from "@/lib/themes";
import { SectionHeader } from "./SectionHeader";
import { ResetButton, SettingsGroup, SettingsRow, SettingsSlider } from "./SettingsControls";

type ColorKey = "background" | "border" | "text" | "highlight";
type OpacityKey = "backgroundOpacity" | "borderOpacity" | "highlightOpacity";

const FIELDS: { label: string; hint: string; color: ColorKey; opacity?: OpacityKey }[] = [
    { label: "Fondo", hint: "Relleno de las píldoras", color: "background", opacity: "backgroundOpacity" },
    { label: "Borde", hint: "Contorno de las píldoras", color: "border", opacity: "borderOpacity" },
    { label: "Texto", hint: "Iconos y texto", color: "text" },
    { label: "Resaltado", hint: "Píldoras activas, p. ej. música sonando", color: "highlight", opacity: "highlightOpacity" },
];

const withAlpha = (hex: string, opacity: number) => `color-mix(in srgb, ${hex} ${opacity}%, transparent)`;

const pillStyle = (pill: PillTheme, highlight = false) => ({
    background: highlight ? withAlpha(pill.highlight, pill.highlightOpacity) : withAlpha(pill.background, pill.backgroundOpacity),
    borderColor: withAlpha(pill.border, pill.borderOpacity),
    color: pill.text,
});

// "Escritorio" de fondo para que se aprecie la transparencia de cada tema
const DESKTOP_BG = "bg-[radial-gradient(circle_at_20%_20%,#6366f1_0,transparent_45%),radial-gradient(circle_at_80%_70%,#ec4899_0,transparent_45%),linear-gradient(135deg,#1e293b,#0f172a)]";

// Réplica a escala de la barra del dock con los colores de un tema
function DockPreview({ pill, size = "sm" }: { pill: PillTheme; size?: "sm" | "lg" }) {
    const lg = size === "lg";
    const h = lg ? "h-9" : "h-5";
    const icon = lg ? "size-4" : "size-2.5";

    return (
        <div className={`flex w-full items-center justify-between ${lg ? "gap-2" : "gap-1"}`}>
            <div className={`flex items-center rounded-full border ${h} ${lg ? "gap-2 px-3.5 text-xs" : "gap-1 px-2 text-[8px]"}`} style={pillStyle(pill)}>
                <Clock className={icon} />
                <span className="tabular-nums">12:30</span>
            </div>
            <div className={`flex items-center ${lg ? "gap-2" : "gap-1"}`}>
                <div className={`flex items-center rounded-full border ${h} ${lg ? "gap-2 px-3.5 text-xs" : "gap-1 px-2 text-[8px]"}`} style={pillStyle(pill, true)}>
                    <Music className={icon} />
                    {lg && <span>Reproduciendo</span>}
                </div>
                <div className={`flex aspect-square items-center justify-center rounded-full border ${h}`} style={pillStyle(pill)}>
                    <Settings className={icon} />
                </div>
            </div>
        </div>
    );
}

function ThemeCard({ name, pill, active, onPress, badge }: {
    name: string;
    pill: PillTheme;
    active: boolean;
    onPress: () => void;
    badge?: ReactNode;
}) {
    return (
        <Button
            variant="ghost"
            onPress={onPress}
            aria-pressed={active}
            className={`h-auto w-full flex-col items-stretch gap-2 rounded-xl border p-2 text-left transition-colors ${
                active ? "border-white/40 bg-white/10" : "border-white/5 bg-white/[0.03] hover:border-white/15"
            }`}
        >
            <div className={`flex h-14 items-center overflow-hidden rounded-lg px-2 ${DESKTOP_BG}`}>
                <DockPreview pill={pill} />
            </div>
            <div className="flex items-center justify-between gap-1 px-0.5">
                <span className="flex items-center gap-1.5 text-xs font-medium text-white/80">
                    {badge}
                    {name}
                </span>
                {active && (
                    <span className="flex size-4 items-center justify-center rounded-full bg-white text-black">
                        <Check className="size-3" strokeWidth={3} />
                    </span>
                )}
            </div>
        </Button>
    );
}

function ColorField({ label, hint, color, opacity }: (typeof FIELDS)[number]) {
    const pill = useThemeStore((s) => s.pill);
    const setPill = useThemeStore((s) => s.setPill);

    return (
        <SettingsRow label={label} hint={hint}>
            {opacity && (
                <SettingsSlider
                    label={`Opacidad de ${label.toLowerCase()}`}
                    value={pill[opacity]}
                    onChange={(v) => setPill({ [opacity]: v })}
                    format={(v) => `${v}%`}
                    className="w-44"
                />
            )}
            <label className="flex cursor-pointer items-center gap-2 rounded-full bg-white/5 py-1 pl-1 pr-2.5 transition-colors hover:bg-white/10">
                <input
                    type="color"
                    aria-label={`Color de ${label.toLowerCase()}`}
                    value={pill[color]}
                    onChange={(e) => setPill({ [color]: e.target.value })}
                    className="size-5 shrink-0 cursor-pointer rounded-full border border-white/20 bg-transparent p-0 [&::-webkit-color-swatch-wrapper]:p-0 [&::-webkit-color-swatch]:rounded-full [&::-webkit-color-swatch]:border-none"
                />
                <span className="w-14 font-mono text-[11px] uppercase text-white/50">{pill[color]}</span>
            </label>
        </SettingsRow>
    );
}

export function AppearanceSection() {
    const pill = useThemeStore((s) => s.pill);
    const presetId = useThemeStore((s) => s.presetId);
    const applyPreset = useThemeStore((s) => s.applyPreset);
    const setPill = useThemeStore((s) => s.setPill);
    const reset = useThemeStore((s) => s.reset);
    const custom = presetId === null;

    return (
        <div className="flex flex-col gap-4">
            <SectionHeader
                title="Apariencia"
                description="Colores y transparencia de las píldoras del dock"
                action={<ResetButton onPress={reset} />}
            />

            {/* Vista previa en vivo del tema actual */}
            <div className={`flex h-20 items-center rounded-xl px-4 ${DESKTOP_BG}`}>
                <DockPreview pill={pill} size="lg" />
            </div>

            <SettingsGroup title="Temas">
                <div className="grid grid-cols-3 gap-2 p-2">
                    {PRESETS.map((p) => (
                        <ThemeCard
                            key={p.id}
                            name={p.name}
                            pill={p.pill}
                            active={presetId === p.id}
                            onPress={() => applyPreset(p.id)}
                        />
                    ))}
                    <ThemeCard
                        name="Personalizado"
                        pill={pill}
                        active={custom}
                        onPress={() => setPill({})} // conserva los colores actuales y los marca como propios
                        badge={<Paintbrush className="size-3 text-white/50" />}
                    />
                </div>
            </SettingsGroup>

            <SettingsGroup
                title="Personalizar"
                action={!custom && <span className="text-[10px] text-white/30">Editar un color crea un tema personalizado</span>}
            >
                {FIELDS.map((f) => <ColorField key={f.color} {...f} />)}
            </SettingsGroup>
        </div>
    );
}
