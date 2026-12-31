import { useEffect } from "react";
import { luminance, mixHex, onColor } from "@/lib/color";
import { frostStyle, glassStyle, type PillTheme } from "@/lib/themes";
import { useFrostBackdrop } from "@/hooks/useFrostBackdrop";
import { useGlassLight } from "@/hooks/useGlassLight";
import { useThemeStore } from "@/stores/theme.store";

const withAlpha = (hex: string, opacity: number) =>
    `color-mix(in srgb, ${hex} ${opacity}%, transparent)`;

const isLightTheme = (pill: PillTheme) => luminance(pill.text) <= 0.4; // texto oscuro

/**
 * Fondo opaco de la ventana de Configuración a partir del tema. No puede ser el fondo de las
 * píldoras tal cual: es translúcido y en temas como Cristal (blanco al 10 % con texto blanco)
 * quedaría blanco sobre blanco. Se parte de una base clara u oscura según el texto, teñida con el
 * fondo del tema (si va con esa base) y un toque del acento.
 */
function panelBackground(pill: PillTheme) {
    const light = isLightTheme(pill);
    const bg = luminance(pill.background);
    const base = light
        ? bg > 0.5 ? mixHex(pill.background, "#ffffff", 0.5) : "#fafafa"
        : bg < 0.15 ? mixHex(pill.background, "#09090b", 0.4) : "#0b0b0e";
    return mixHex(pill.accent, base, 0.05);
}

/**
 * Publica el tema como variables CSS en :root para que cualquier componente pueda usarlas.
 * En Tailwind están registradas como colores (ver index.css): `text-pill-fg/50`, `bg-pill-accent`...
 * El acento también sustituye al de HeroUI, así que calendario, interruptores y anillos de foco
 * lo siguen.
 */
export function useThemeVars() {
    const pill = useThemeStore((s) => s.pill);

    useEffect(() => {
        const root = document.documentElement.style;
        const onAccent = onColor(pill.accent);
        root.setProperty("--pill-bg", withAlpha(pill.background, pill.backgroundOpacity));
        // Degradado opcional encima del color de fondo (ver @utility pill-surface en index.css)
        root.setProperty(
            "--pill-bg-image",
            pill.gradient
                ? `linear-gradient(135deg, ${withAlpha(pill.background, pill.backgroundOpacity)}, ${withAlpha(pill.gradient, pill.backgroundOpacity)})`
                : "none"
        );
        // Texto oscuro = tema claro: barras de desplazamiento y controles nativos en claro
        root.setProperty("--pill-scheme", isLightTheme(pill) ? "light" : "dark");
        root.setProperty("--panel-bg", panelBackground(pill));
        root.setProperty("--pill-border", withAlpha(pill.border, pill.borderOpacity));
        root.setProperty("--pill-fg", pill.text);
        root.setProperty("--pill-highlight", withAlpha(pill.highlight, pill.highlightOpacity));
        root.setProperty("--pill-accent", pill.accent);
        root.setProperty("--pill-on-accent", onAccent);
        root.setProperty("--accent", pill.accent);
        root.setProperty("--accent-foreground", onAccent);
        // Cristal líquido: brillos, bordes de luz y sombra del texto (vacíos con un tema sólido)
        const glass = pill.material === "glass" ? glassStyle(pill) : null;
        // Vidrio esmerilado: el fondo lo ponen las reglas de [data-material="frost"] (index.css)
        const frost = pill.material === "frost" ? frostStyle(pill) : null;
        document.documentElement.dataset.material = pill.material;
        root.setProperty("--pill-gloss", glass?.gloss ?? "none");
        root.setProperty("--pill-rim", glass?.rim ?? frost?.rim ?? "none");
        root.setProperty("--pill-glass-light", String(glass?.lightAlpha ?? 0));
        root.setProperty("--pill-glass-shadow", glass?.shadow ?? frost?.shadow ?? "0 0 #0000");
        root.setProperty("--pill-text-shadow", glass?.textShadow ?? frost?.textShadow ?? "none");
        root.setProperty("--frost-panel-tint", frost?.panelTint ?? "transparent");
    }, [pill]);

    useGlassLight(pill.material === "glass");
    useFrostBackdrop(pill.material === "frost");
}
