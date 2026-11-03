"use client";

import { useEffect } from "react";
import { useThemeStore } from "../store/theme.store";

const withAlpha = (hex: string, opacity: number) =>
    `color-mix(in srgb, ${hex} ${opacity}%, transparent)`;

// Publica el tema como variables CSS en :root para que cualquier componente pueda usarlas
export function useThemeVars() {
    const pill = useThemeStore((s) => s.pill);

    useEffect(() => {
        const root = document.documentElement.style;
        root.setProperty("--pill-bg", withAlpha(pill.background, pill.backgroundOpacity));
        root.setProperty("--pill-border", withAlpha(pill.border, pill.borderOpacity));
        root.setProperty("--pill-fg", pill.text);
        root.setProperty("--pill-highlight", withAlpha(pill.highlight, pill.highlightOpacity));
    }, [pill]);
}
