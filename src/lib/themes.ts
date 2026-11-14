export interface PillTheme {
    background: string;
    backgroundOpacity: number; // 0-100
    border: string;
    borderOpacity: number;
    text: string;
    highlight: string; // fondo de las píldoras resaltadas (p. ej. música sonando)
    highlightOpacity: number;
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
        },
    },
];

export const DEFAULT_PRESET = PRESETS[0];
