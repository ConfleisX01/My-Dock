import { hexToHsl, hslToHex, luminance } from "@/lib/color";

export interface PillTheme {
    background: string;
    backgroundOpacity: number; // 0-100
    border: string;
    borderOpacity: number;
    text: string;
    highlight: string; // fondo de las píldoras resaltadas (p. ej. música sonando)
    highlightOpacity: number;
    accent: string; // color de acento: botón principal, contadores, selección, foco
    gradient: string | null; // segundo color del fondo (degradado en diagonal); null = color sólido
    // Acabado de la superficie: "solid" (color plano), "glass" (cristal líquido: bordes con brillo,
    // reflejo arriba, luz interior y una luz que sigue al puntero; ver glassStyle) o "frost" (vidrio
    // esmerilado: el fondo de pantalla desenfocado detrás de cada superficie; ver frostStyle)
    material: PillMaterial;
}

export type PillMaterial = "solid" | "glass" | "frost";

export interface ThemePreset {
    id: string;
    name: string;
    pill: PillTheme;
}

export const PRESETS: ThemePreset[] = [
    {
        id: "dark",
        name: "Oscuro",
        pill: {
            background: "#000000", backgroundOpacity: 50,
            border: "#262626", borderOpacity: 100,
            text: "#ffffff",
            highlight: "#ffffff", highlightOpacity: 10,
            accent: "#0a84ff",
            gradient: null,
            material: "solid",
        },
    },
    {
        id: "glass",
        name: "Cristal",
        pill: {
            // Casi transparente: el aspecto de cristal lo dan los brillos (material "glass")
            background: "#ffffff", backgroundOpacity: 8,
            border: "#ffffff", borderOpacity: 16, // tenue: el brillo lo pone el borde de luz
            text: "#ffffff",
            highlight: "#ffffff", highlightOpacity: 22,
            accent: "#7dd3fc",
            gradient: null,
            material: "glass",
        },
    },
    {
        id: "frost",
        name: "Vidrio Esmerilado",
        pill: {
            // El color es solo el velo: lo de detrás es el fondo de pantalla desenfocado (frostStyle)
            background: "#14171f", backgroundOpacity: 40,
            border: "#ffffff", borderOpacity: 22,
            text: "#ffffff",
            highlight: "#ffffff", highlightOpacity: 20,
            accent: "#9fd3ff",
            gradient: null,
            material: "frost",
        },
    },
    {
        id: "midnight",
        name: "Medianoche",
        pill: {
            background: "#0f172a", backgroundOpacity: 80,
            border: "#1e3a8a", borderOpacity: 100,
            text: "#e0e7ff",
            highlight: "#3b82f6", highlightOpacity: 30,
            accent: "#60a5fa",
            gradient: null,
            material: "solid",
        },
    },
    {
        id: "sunset",
        name: "Atardecer",
        pill: {
            background: "#431407", backgroundOpacity: 70,
            border: "#c2410c", borderOpacity: 60,
            text: "#ffedd5",
            highlight: "#f97316", highlightOpacity: 30,
            accent: "#fb923c",
            gradient: null,
            material: "solid",
        },
    },
    {
        id: "forest",
        name: "Bosque",
        pill: {
            background: "#052e16", backgroundOpacity: 70,
            border: "#166534", borderOpacity: 100,
            text: "#dcfce7",
            highlight: "#22c55e", highlightOpacity: 25,
            accent: "#4ade80",
            gradient: null,
            material: "solid",
        },
    },
    {
        id: "oled",
        name: "OLED",
        pill: {
            background: "#000000", backgroundOpacity: 100,
            border: "#1c1c1e", borderOpacity: 100,
            text: "#ffffff",
            highlight: "#ffffff", highlightOpacity: 12,
            accent: "#ffffff",
            gradient: null,
            material: "solid",
        },
    },
    {
        id: "neon",
        name: "Neón",
        pill: {
            background: "#0d0221", backgroundOpacity: 85,
            border: "#ff2bd6", borderOpacity: 60,
            text: "#f5e9ff",
            highlight: "#00f0ff", highlightOpacity: 22,
            accent: "#ff2bd6",
            gradient: "#2b0a5c",
            material: "solid",
        },
    },
    {
        id: "ocean",
        name: "Océano",
        pill: {
            background: "#082f49", backgroundOpacity: 80,
            border: "#0e7490", borderOpacity: 80,
            text: "#ecfeff",
            highlight: "#22d3ee", highlightOpacity: 25,
            accent: "#22d3ee",
            gradient: "#134e4a",
            material: "solid",
        },
    },
    {
        id: "light",
        name: "Claro",
        pill: {
            background: "#ffffff", backgroundOpacity: 82,
            border: "#d4d4d8", borderOpacity: 100,
            text: "#18181b",
            highlight: "#18181b", highlightOpacity: 10,
            accent: "#2563eb",
            gradient: null,
            material: "solid",
        },
    },
    {
        id: "pastel",
        name: "Pastel",
        pill: {
            background: "#fce7f3", backgroundOpacity: 85,
            border: "#f9a8d4", borderOpacity: 80,
            text: "#4a1d3f",
            highlight: "#c4b5fd", highlightOpacity: 55,
            accent: "#9333ea",
            gradient: "#e0f2fe",
            material: "solid",
        },
    },
];

export const DEFAULT_PRESET = PRESETS[0];

// ---------------------------------------------------------------------------
// Tema "Windows": se genera a partir del color de acento del sistema y se actualiza cuando
// lo cambias en Configuración de Windows › Personalización › Colores
// ---------------------------------------------------------------------------

export const SYSTEM_PRESET_ID = "windows";

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));

/**
 * Paleta de píldora a partir del acento de Windows. El acento se usa con su tono y saturación,
 * pero con una luz legible sobre el fondo oscuro: el de Windows puede ser muy oscuro (p. ej. un
 * gris pizarra) y tal cual apenas se vería en las píldoras.
 */
export function systemTheme(accent: string): PillTheme {
    const { h, s, l } = hexToHsl(accent);
    const vivid = hslToHex(h, s, clamp(l, 0.58, 0.72));

    return {
        background: hslToHex(h, Math.min(s, 0.45), 0.07),
        backgroundOpacity: 75,
        border: hslToHex(h, Math.min(s, 0.55), 0.26),
        borderOpacity: 100,
        text: hslToHex(h, Math.min(s, 0.3), 0.95),
        highlight: vivid,
        highlightOpacity: 25,
        accent: vivid,
        gradient: null,
        material: "solid",
    };
}

// ---------------------------------------------------------------------------
// Cristal líquido
// ---------------------------------------------------------------------------

/**
 * Capas del material "glass". La ventana del dock es transparente y el contenido web no ve lo que
 * hay detrás (backdrop-filter no puede desenfocar el escritorio), así que el cristal se dibuja con
 * luz: un labio brillante en el borde de arriba y otro tenue abajo, luz interior que da volumen,
 * un reflejo en la parte superior, una sombra suave, un borde de luz con degradado y un punto de
 * luz que en reposo queda arriba a la izquierda y sigue al puntero (ver useGlassLight).
 * Con texto claro se añade un velo oscuro muy leve y sombra al texto para que se lea sobre fondos
 * claros; con texto oscuro, el halo del texto es claro.
 */
/** Intensidad del punto de luz en reposo (siguiendo al puntero es mayor, ver useGlassLight) */
export const GLASS_REST_LIGHT = 0.22;

export function glassStyle(pill: PillTheme) {
    const lightText = luminance(pill.text) > 0.4;
    const white = (a: number) => `rgb(255 255 255 / ${a})`;
    const sheen = `linear-gradient(180deg, ${white(0.14)} 0px, ${white(0.04)} 12px, transparent 24px)`;
    const veil = lightText ? ", linear-gradient(rgb(8 10 18 / 0.16), rgb(8 10 18 / 0.16))" : "";
    return {
        gloss: `${sheen}${veil}`,
        // Punto de luz en reposo (arriba a la izquierda). En el dock lo dibuja --glass-light-layer
        // (index.css) y sigue al puntero; aquí, fijo, para las vistas previas
        lightAlpha: GLASS_REST_LIGHT,
        restLight: `radial-gradient(circle 90px at 15% -20%, ${white(GLASS_REST_LIGHT)}, transparent 70%)`,
        // Borde de luz (ver .pill-surface::before en index.css)
        rim: `linear-gradient(135deg, ${white(0.85)} 0%, ${white(0.2)} 22%, ${white(0.05)} 50%, ${white(0.2)} 78%, ${white(0.6)} 100%)`,
        // Grosor del vidrio: luz por dentro de los bordes (más arriba a la izquierda), un brillo
        // refractado abajo y la sombra de fuera. Van en --tw-inset-shadow: se suman a las sombras
        // y anillos de foco de Tailwind en vez de pisarlos
        shadow: [
            `inset 1.5px 1.5px 3px -1px ${white(0.55)}`,
            `inset -1.5px -1.5px 3px -1px ${white(0.22)}`,
            `inset 0 0 10px 0 ${white(0.07)}`,
            `inset 0 -12px 20px -16px ${white(0.22)}`,
            "0 8px 24px -10px rgb(0 0 0 / 0.45)",
        ].join(", "),
        textShadow: lightText ? "0 1px 2px rgb(0 0 0 / 0.4)" : `0 1px 1px ${white(0.45)}`,
    };
}

// ---------------------------------------------------------------------------
// Vidrio esmerilado
// ---------------------------------------------------------------------------

/**
 * Material "frost". Como con el cristal, la página no ve lo que hay detrás de la ventana: Rust
 * captura el fondo de pantalla (src-tauri/src/wallpaper.rs) y cada superficie lo pinta en su sitio
 * de la pantalla, y encima una capa con backdrop-filter lo desenfoca y lo tiñe con el fondo del
 * tema (ver useFrostBackdrop e index.css). Aquí, lo que lo acompaña: un borde de luz suave, una
 * línea de brillo arriba, la sombra y el velo más tupido de los paneles, para que se lean.
 */
export function frostStyle(pill: PillTheme) {
    const lightText = luminance(pill.text) > 0.4;
    const white = (a: number) => `rgb(255 255 255 / ${a})`;
    return {
        rim: `linear-gradient(160deg, ${white(0.5)} 0%, ${white(0.12)} 30%, ${white(0.04)} 60%, ${white(0.22)} 100%)`,
        shadow: [`inset 0 1px 0 ${white(0.16)}`, "0 10px 30px -12px rgb(0 0 0 / 0.5)"].join(", "),
        textShadow: lightText ? "0 1px 2px rgb(0 0 0 / 0.35)" : `0 1px 1px ${white(0.5)}`,
        // Paneles y Configuración: más texto, el velo más tupido
        panelTint: `color-mix(in srgb, ${pill.background} ${Math.min(100, pill.backgroundOpacity + 28)}%, transparent)`,
    };
}
