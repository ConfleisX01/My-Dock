import { Fragment, useState, type CSSProperties, type ReactNode } from "react";
import { AnimatePresence, useReducedMotion } from "motion/react";
import * as motion from "motion/react-client";
import { Bell, Check, Clock, Disc3, Image as ImageIcon, Layers, Monitor, Music, Paintbrush, RefreshCw, Sparkles } from "lucide-react";
import { Button, Chip } from "@heroui/react";
import { useSettingsStore } from "@/stores/settings.store";
import { useThemeStore } from "@/stores/theme.store";
import { hexToHsl, hslToHex, onColor } from "@/lib/color";
import { PRESETS, SYSTEM_PRESET_ID, frostStyle, glassStyle, systemTheme, type PillMaterial, type PillTheme } from "@/lib/themes";
import { PageActions, ResetButton, Segmented, SettingsGroup, SettingsRow, SettingsSlider, SettingsSwitch } from "./SettingsControls";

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
    // Esmerilado: el velo con su grano sobre lo que haya detrás, desenfocado (en el dock, el fondo de pantalla)
    const frost = pill.material === "frost" ? frostStyle(pill) : null;
    return {
        background: glass
            ? `${glass.restLight}, ${glass.gloss}, ${base}`
            : frost
              ? `var(--frost-noise), linear-gradient(180deg, rgb(255 255 255 / 0.1), transparent 45%), ${base}`
              : base,
        backdropFilter: frost ? "blur(18px) saturate(1.6)" : undefined,
        borderColor: withAlpha(pill.border, pill.borderOpacity),
        color: pill.text,
        boxShadow: glass?.shadow ?? frost?.shadow,
        textShadow: glass?.textShadow ?? frost?.textShadow,
        // Borde de luz (clase glass-rim); "none" para no heredar el del tema actual
        "--pill-rim": glass?.rim ?? frost?.rim ?? "none",
    } as CSSProperties;
}

// Segundo color propuesto al activar el degradado: el mismo fondo girado 40° en el círculo cromático
function suggestGradient(background: string) {
    const { h, s, l } = hexToHsl(background);
    return hslToHex((h + 40) % 360, Math.max(s, 0.35), Math.min(Math.max(l, 0.12), 0.88));
}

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

const RING_SPRING = { type: "spring", duration: 0.45, bounce: 0.22 } as const;

/**
 * Un tema, como una píldora larga pintada con sus colores: su acento, el nombre y la marca si es
 * el que está puesto. El anillo del elegido se desliza de una a otra.
 */
function ThemePill({ name, pill, active, onPress, icon, dot }: {
    name: string;
    pill: PillTheme;
    active: boolean;
    onPress: () => void;
    /** Delante del nombre (Windows, Personalizado) */
    icon?: ReactNode;
    /** Color del punto (por defecto, el acento del tema) */
    dot?: string;
}) {
    const reduced = useReducedMotion();
    return (
        <motion.div className="relative" whileHover={reduced ? undefined : { y: -1.5 }} whileTap={reduced ? undefined : { scale: 0.97 }}>
            {active && (
                <motion.span
                    aria-hidden
                    layoutId="theme-ring"
                    transition={reduced ? { duration: 0 } : RING_SPRING}
                    className="pointer-events-none absolute -inset-[3px] rounded-full ring-2 ring-pill-accent"
                />
            )}
            <Button
                variant="ghost"
                onPress={onPress}
                aria-pressed={active}
                aria-label={`Tema ${name}`}
                style={pillStyle(pill)}
                className="glass-rim relative h-10 w-full min-w-0 justify-start gap-1.5 rounded-full border px-2.5 text-left text-xs font-medium transition-[filter] duration-200 hover:brightness-110"
            >
                <span aria-hidden className="size-2.5 shrink-0 rounded-full ring-1 ring-black/10" style={{ background: dot ?? pill.accent }} />
                {icon}
                <span title={name} className="min-w-0 flex-1 truncate">{name}</span>
                <AnimatePresence initial={false}>
                    {active && (
                        <motion.span
                            key="check"
                            initial={{ scale: 0, opacity: 0 }}
                            animate={{ scale: 1, opacity: 1 }}
                            exit={{ scale: 0, opacity: 0 }}
                            transition={reduced ? { duration: 0 } : { type: "spring", duration: 0.35, bounce: 0.4 }}
                            className="flex size-4 shrink-0 items-center justify-center rounded-full"
                            style={{ background: pill.accent, color: onColor(pill.accent) }}
                        >
                            <Check className="size-2.5" strokeWidth={3.5} />
                        </motion.span>
                    )}
                </AnimatePresence>
            </Button>
        </motion.div>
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

const MATERIAL_HINTS: Record<PillMaterial, string> = {
    solid: "El color del fondo, plano",
    glass: "Cristal líquido: bordes con brillo, reflejo y una luz que sigue al puntero",
    frost: "Vidrio esmerilado: tu fondo de pantalla desenfocado detrás de cada píldora",
};

function MaterialField() {
    const material = useThemeStore((s) => s.pill.material);
    const setPill = useThemeStore((s) => s.setPill);

    return (
        <SettingsRow label="Material" hint={MATERIAL_HINTS[material]} icon={Layers}>
            <Segmented<PillMaterial>
                label="Material de las píldoras"
                value={material}
                onChange={(next) => {
                    setPill({ material: next });
                    // Al elegirlo se captura el fondo de ahora
                    if (next === "frost") void window.dockApi?.wallpaper?.get(true);
                }}
                options={[
                    { value: "solid", label: "Sólido" },
                    { value: "glass", label: "Cristal" },
                    { value: "frost", label: "Esmerilado" },
                ]}
            />
        </SettingsRow>
    );
}

/** Vidrio esmerilado: la captura del fondo se puede repetir (p. ej. tras cambiar el fondo de pantalla) */
function FrostCapture() {
    const api = window.dockApi?.wallpaper;
    const [state, setState] = useState<"idle" | "busy" | "done" | "error">("idle");
    if (!api) {
        return (
            <SettingsRow label="Fondo de pantalla" hint="Solo en la app de escritorio: aquí se ve el velo, sin el fondo detrás" icon={ImageIcon}>
                {null}
            </SettingsRow>
        );
    }
    const capture = async () => {
        setState("busy");
        try {
            const wall = await api.get(true);
            setState(wall?.monitors.length ? "done" : "error");
        } catch {
            setState("error");
        }
    };
    return (
        <SettingsRow
            label="Fondo de pantalla"
            hint={
                state === "error"
                    ? "No se pudo capturar el fondo: se ve el velo sin él"
                    : "Se captura al elegir el tema; si cambias de fondo, captúralo otra vez"
            }
            icon={ImageIcon}
        >
            <AnimatePresence>
                {state === "done" && (
                    <motion.span key="done" initial={{ opacity: 0, x: 6 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0 }}>
                        <Chip size="sm" variant="soft">Listo</Chip>
                    </motion.span>
                )}
            </AnimatePresence>
            <Button size="sm" variant="secondary" isDisabled={state === "busy"} onPress={() => void capture()} className="h-7 gap-1.5 px-3 text-xs">
                <RefreshCw className={`size-3.5 ${state === "busy" ? "animate-spin" : ""}`} />
                Capturar otra vez
            </Button>
        </SettingsRow>
    );
}

export function AppearanceSection() {
    const pill = useThemeStore((s) => s.pill);
    const presetId = useThemeStore((s) => s.presetId);
    const applyPreset = useThemeStore((s) => s.applyPreset);
    const choose = (id: string, material: PillMaterial) => {
        applyPreset(id);
        // Vidrio esmerilado: se captura el fondo de ahora (las ventanas lo reciben al terminar)
        if (material === "frost") void window.dockApi?.wallpaper?.get(true);
    };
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

            {/* Vista previa en vivo del tema actual, sobre el fondo de la ventana */}
            <div className="flex h-18 items-center rounded-xl border border-pill-fg/5 bg-pill-fg/[0.03] px-4">
                <DockPreview pill={pill} size="lg" />
            </div>

            <SettingsGroup title="Temas">
                {/* Cuatro columnas; con la ventana estrecha, dos (los nombres no caben) */}
                <div className="@container p-2.5">
                    <div className="grid grid-cols-2 gap-2.5 @xl:grid-cols-4">
                        {/* Solo en el dock: fuera de él (en un navegador) no hay acento del sistema que seguir */}
                        {systemAccent && (
                            <ThemePill
                                name="Windows"
                                pill={systemTheme(systemAccent)}
                                active={presetId === SYSTEM_PRESET_ID}
                                onPress={() => applyPreset(SYSTEM_PRESET_ID)}
                                // El acento tal cual lo tiene Windows (el tema usa una versión legible)
                                dot={systemAccent}
                                icon={<Monitor aria-hidden className="size-3.5 shrink-0 opacity-60" />}
                            />
                        )}
                        {PRESETS.map((p) => (
                            <ThemePill key={p.id} name={p.name} pill={p.pill} active={presetId === p.id} onPress={() => choose(p.id, p.pill.material)} />
                        ))}
                        <ThemePill
                            name="Personalizado"
                            pill={pill}
                            active={custom}
                            onPress={() => setPill({})} // conserva los colores actuales y los marca como propios
                            icon={<Paintbrush aria-hidden className="size-3.5 shrink-0 opacity-60" />}
                        />
                    </div>
                </div>
                <AnimatePresence initial={false}>
                    {pill.material === "frost" && (
                        <motion.div
                            key="frost"
                            initial={{ height: 0, opacity: 0 }}
                            animate={{ height: "auto", opacity: 1 }}
                            exit={{ height: 0, opacity: 0 }}
                            transition={{ type: "spring", duration: 0.4, bounce: 0 }}
                            className="overflow-hidden"
                        >
                            <FrostCapture />
                        </motion.div>
                    )}
                </AnimatePresence>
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
