import { hexToHsl, hslToHex } from "@/lib/color";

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
}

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
        },
    },
    {
        id: "glass",
        name: "Cristal",
        pill: {
            background: "#ffffff", backgroundOpacity: 10,
            border: "#ffffff", borderOpacity: 20,
            text: "#ffffff",
            highlight: "#ffffff", highlightOpacity: 25,
            accent: "#7dd3fc",
            gradient: null,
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
    };
}
