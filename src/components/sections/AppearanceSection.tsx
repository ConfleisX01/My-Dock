import { Fragment, useState, type CSSProperties, type ReactNode } from "react";
import { Bell, Check, Clock, Disc3, Monitor, Music, Paintbrush, Sparkles } from "lucide-react";
import { Button, Chip } from "@heroui/react";
import { useSettingsStore } from "@/stores/settings.store";
import { useThemeStore } from "@/stores/theme.store";
import { hexToHsl, hslToHex } from "@/lib/color";
import { PRESETS, SYSTEM_PRESET_ID, glassStyle, systemTheme, type PillTheme } from "@/lib/themes";
import { PageActions, ResetButton, SettingsGroup, SettingsRow, SettingsSlider, SettingsSwitch } from "./SettingsControls";

type ColorKey = "background" | "border" | "text" | "highlight" | "accent";
type OpacityKey = "backgroundOpacity" | "borderOpacity" | "highlightOpacity";

const FIELDS: { label: string; hint: string; color: ColorKey; opacity?: OpacityKey }[] = [
    { label: "Fondo", hint: "Relleno de las píldoras", color: "background", opacity: "backgroundOpacity" },
    { label: "Borde", hint: "Contorno de las píldoras", color: "border", opacity: "borderOpacity" },
    { label: "Texto", hint: "Iconos y texto", color: "text" },
    { label: "Resaltado", hint: "Píldoras activas, p. ej. música sonando", color: "highlight", opacity: "highlightOpacity" },
    { label: "Acento", hint: "Botón de reproducir, contadores, selección y foco", color: "accent" },
];

const withAlpha = (hex: string, opacity: number) => `color-mix(in srgb, ${hex} ${opacity}%, transparent)`;

// Mismo cálculo que useThemeVars, pero para un tema cualquiera (las tarjetas muestran el suyo)
function pillBackground(pill: PillTheme) {
    const base = withAlpha(pill.background, pill.backgroundOpacity);
    if (!pill.gradient) return base;
    return `linear-gradient(135deg, ${base}, ${withAlpha(pill.gradient, pill.backgroundOpacity)})`;
}

function pillStyle(pill: PillTheme, highlight = false) {
    const base = highlight ? withAlpha(pill.highlight, pill.highlightOpacity) : pillBackground(pill);
    // Cristal: los mismos brillos, bordes de luz y sombras que en el dock (la luz, en reposo)
    const glass = pill.material === "glass" ? glassStyle(pill) : null;
    return {
        background: glass ? `${glass.restLight}, ${glass.gloss}, ${base}` : base,
        borderColor: withAlpha(pill.border, pill.borderOpacity),
        color: pill.text,
        boxShadow: glass?.shadow,
        textShadow: glass?.textShadow,
        // Borde de luz (clase glass-rim); "none" para no heredar el del tema actual
        "--pill-rim": glass?.rim ?? "none",
    } as CSSProperties;
}

// Segundo color propuesto al activar el degradado: el mismo fondo girado 40° en el círculo cromático
function suggestGradient(background: string) {
    const { h, s, l } = hexToHsl(background);
    return hslToHex((h + 40) % 360, Math.max(s, 0.35), Math.min(Math.max(l, 0.12), 0.88));
}

// "Escritorio" de fondo para que se aprecie la transparencia de cada tema
const DESKTOP_BG = "bg-[radial-gradient(circle_at_20%_20%,#6366f1_0,transparent_45%),radial-gradient(circle_at_80%_70%,#ec4899_0,transparent_45%),linear-gradient(135deg,#1e293b,#0f172a)]";

// Réplica a escala de la barra del dock con los colores de un tema
function DockPreview({ pill, size = "sm" }: { pill: PillTheme; size?: "sm" | "lg" }) {
    const lg = size === "lg";
    const h = lg ? "h-9" : "h-5";
    const icon = lg ? "size-4" : "size-2.5";

    return (
        <div className={`flex w-full items-center justify-between ${lg ? "gap-2" : "gap-1"}`}>
            <div className={`glass-rim relative flex items-center rounded-full border ${h} ${lg ? "gap-2 px-3.5 text-xs" : "gap-1 px-2 text-[8px]"}`} style={pillStyle(pill)}>
                <Clock className={icon} />
                <span className="tabular-nums">12:30</span>
            </div>
            <div className={`flex items-center ${lg ? "gap-2" : "gap-1"}`}>
                <div className={`glass-rim relative flex items-center rounded-full border ${h} ${lg ? "gap-2 px-3.5 text-xs" : "gap-1 px-2 text-[8px]"}`} style={pillStyle(pill, true)}>
                    <Music className={icon} />
                    {lg && <span>Reproduciendo</span>}
                </div>
                <div className={`glass-rim relative flex aspect-square items-center justify-center rounded-full border ${h}`} style={pillStyle(pill)}>
                    <Bell className={icon} />
                    {/* Contador de notificaciones: muestra el acento */}
                    <span
                        className={`absolute rounded-full ${lg ? "-right-0.5 -top-0.5 size-2.5" : "-right-px -top-px size-1.5"}`}
                        style={{ background: pill.accent }}
                    />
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
                active ? "border-pill-fg/40 bg-pill-fg/10" : "border-pill-fg/5 bg-pill-fg/[0.03] hover:border-pill-fg/15"
            }`}
        >
            <div className={`flex h-14 items-center overflow-hidden rounded-lg px-2 ${DESKTOP_BG}`}>
                <DockPreview pill={pill} />
            </div>
            <div className="flex items-center justify-between gap-1 px-0.5">
                <span className="flex items-center gap-1.5 text-xs font-medium text-pill-fg/80">
                    {badge}
                    {name}
                </span>
                {active && (
                    <span className="flex size-4 items-center justify-center rounded-full bg-pill-accent text-pill-on-accent">
                        <Check className="size-3" strokeWidth={3} />
                    </span>
                )}
            </div>
        </Button>
    );
}

function ColorInput({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
    return (
        <label className="flex cursor-pointer items-center gap-2 rounded-full bg-pill-fg/5 py-1 pl-1 pr-2.5 transition-colors hover:bg-pill-fg/10">
            <input
                type="color"
                aria-label={label}
                value={value}
                onChange={(e) => onChange(e.target.value)}
                className="size-5 shrink-0 cursor-pointer rounded-full border border-pill-fg/20 bg-transparent p-0 [&::-webkit-color-swatch-wrapper]:p-0 [&::-webkit-color-swatch]:rounded-full [&::-webkit-color-swatch]:border-none"
            />
            <span className="w-14 font-mono text-[11px] uppercase text-pill-fg/50">{value}</span>
        </label>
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
            <ColorInput
                label={`Color de ${label.toLowerCase()}`}
                value={pill[color]}
                onChange={(value) => setPill({ [color]: value })}
            />
        </SettingsRow>
    );
}

function GradientField() {
    const pill = useThemeStore((s) => s.pill);
    const setPill = useThemeStore((s) => s.setPill);
    const enabled = pill.gradient !== null;

    return (
        <SettingsRow label="Degradado" hint="Segundo color del fondo, en diagonal (usa la opacidad del fondo)">
            {enabled && (
                <ColorInput
                    label="Segundo color del degradado"
                    value={pill.gradient!}
                    onChange={(gradient) => setPill({ gradient })}
                />
            )}
            <SettingsSwitch
                label="Degradado"
                isSelected={enabled}
                onChange={(on) => setPill({ gradient: on ? suggestGradient(pill.background) : null })}
            />
        </SettingsRow>
    );
}

function MaterialField() {
    const glass = useThemeStore((s) => s.pill.material === "glass");
    const setPill = useThemeStore((s) => s.setPill);

    return (
        <SettingsRow label="Cristal líquido" hint="Bordes con brillo, reflejo y una luz que sigue al puntero sobre las píldoras">
            <SettingsSwitch
                label="Cristal líquido"
                isSelected={glass}
                onChange={(on) => setPill({ material: on ? "glass" : "solid" })}
            />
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
    const systemAccent = useThemeStore((s) => s.systemAccent);
    const coverTint = useSettingsStore((s) => s.pills.coverTint);
    const setPills = useSettingsStore((s) => s.setPills);
    // Aún en diseño: no cambia nada todavía (estaba en Widgets › Próximamente)
    const [animations, setAnimations] = useState(true);

    return (
        <div className="flex flex-col gap-5">
            <PageActions>
                <ResetButton onPress={reset} />
            </PageActions>

            {/* Vista previa en vivo del tema actual */}
            <div className={`flex h-20 items-center rounded-xl px-4 ${DESKTOP_BG}`}>
                <DockPreview pill={pill} size="lg" />
            </div>

            <SettingsGroup title="Temas">
                <div className="grid grid-cols-4 gap-2 p-2">
                    {/* Solo en el dock: fuera de él (en un navegador) no hay acento del sistema que seguir */}
                    {systemAccent && (
                        <ThemeCard
                            name="Windows"
                            pill={systemTheme(systemAccent)}
                            active={presetId === SYSTEM_PRESET_ID}
                            onPress={() => applyPreset(SYSTEM_PRESET_ID)}
                            badge={
                                <>
                                    <Monitor className="size-3 text-pill-fg/50" />
                                    {/* El acento tal cual lo tiene Windows (el tema usa una versión legible) */}
                                    <span
                                        title={`Acento de Windows: ${systemAccent}`}
                                        className="size-2 rounded-full ring-1 ring-pill-fg/20"
                                        style={{ background: systemAccent }}
                                    />
                                </>
                            }
                        />
                    )}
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
                        badge={<Paintbrush className="size-3 text-pill-fg/50" />}
                    />
                </div>
            </SettingsGroup>

            <SettingsGroup
                title="Personalizar"
                action={!custom && <span className="text-[10px] text-pill-fg/30">Editar un color crea un tema personalizado</span>}
            >
                {FIELDS.map((f) => (
                    <Fragment key={f.color}>
                        <ColorField {...f} />
                        {/* Justo después del fondo, que es al que acompaña */}
                        {f.color === "background" && (
                            <>
                                <GradientField />
                                <MaterialField />
                            </>
                        )}
                    </Fragment>
                ))}
            </SettingsGroup>

            <SettingsGroup title="Color dinámico">
                <SettingsRow
                    label="Color de la portada"
                    hint="La píldora de música se tiñe con el color del álbum que suena y lo usa como acento"
                    icon={Disc3}
                >
                    <SettingsSwitch
                        label="Color de la portada"
                        isSelected={coverTint}
                        onChange={(value) => setPills({ coverTint: value })}
                    />
                </SettingsRow>
            </SettingsGroup>

            <SettingsGroup title="Movimiento">
                <SettingsRow label="Animaciones" hint="Transiciones al expandir y contraer" icon={Sparkles} from="Widgets › Próximamente">
                    <Chip size="sm" variant="soft" color="accent">En diseño</Chip>
                    <SettingsSwitch label="Animaciones" isSelected={animations} onChange={setAnimations} />
                </SettingsRow>
            </SettingsGroup>
        </div>
    );
}
