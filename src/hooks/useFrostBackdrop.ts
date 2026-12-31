import { useEffect, useRef, useState } from "react";
import { currentView } from "@/lib/tauri-bridge";
import type { WallpaperState, WindowPlacement } from "@/types/topbar";

const VARS = ["--frost-image", "--frost-size", "--frost-pos"] as const;

const px = (value: number, scale: number) => `${Math.round((value / scale) * 100) / 100}px`;

/**
 * Las capas del fondo esmerilado: la imagen de cada monitor, a su tamaño y en su sitio respecto
 * al contenido de esta ventana (en píxeles CSS de la ventana)
 */
export function frostLayers(wall: WallpaperState, at: WindowPlacement) {
    return {
        image: wall.monitors.map((m) => `url("${m.url}")`).join(", "),
        size: wall.monitors.map((m) => `${px(m.width, at.scale)} ${px(m.height, at.scale)}`).join(", "),
        pos: wall.monitors.map((m) => `${px(m.x - at.x, at.scale)} ${px(m.y - at.y, at.scale)}`).join(", "),
    };
}

/**
 * Vidrio esmerilado (lib/themes.ts, frostStyle): con el tema puesto, pide a Rust el fondo de
 * pantalla de cada monitor y publica en :root las capas que pintan las superficies
 * (--frost-image, --frost-size y --frost-pos; ver index.css). Sigue a la ventana cuando se mueve o
 * cambia de escala. Lo usa cada ventana del dock; al quitar el tema, el dock suelta las imágenes.
 */
export function useFrostBackdrop(on: boolean) {
    const [wall, setWall] = useState<WallpaperState | null>(null);
    const [at, setAt] = useState<WindowPlacement | null>(null);

    useEffect(() => {
        const api = window.dockApi?.wallpaper;
        if (!on || !api) return;
        let alive = true;
        // La más nueva gana: la captura que pidió Configuración llega por aquí a todas las ventanas
        const take = (next: WallpaperState | null) => {
            if (alive && next) setWall((prev) => (prev && prev.version > next.version ? prev : next));
        };
        const off = api.onChange(take);
        api.get(false).then(take, () => undefined);
        const offPlacement = api.onPlacement((next) => alive && setAt(next));
        return () => {
            alive = false;
            off();
            offPlacement();
        };
    }, [on]);

    useEffect(() => {
        const root = document.documentElement.style;
        if (!on || !wall || !at || !wall.monitors.length) {
            for (const name of VARS) root.removeProperty(name);
            return;
        }
        const layers = frostLayers(wall, at);
        root.setProperty("--frost-image", layers.image);
        root.setProperty("--frost-size", layers.size);
        root.setProperty("--frost-pos", layers.pos);
    }, [on, wall, at]);

    // Con otro tema ya no hacen falta: el dock (una sola vez) suelta las imágenes
    const was = useRef(on);
    useEffect(() => {
        if (was.current && !on && currentView() === "dock") window.dockApi?.wallpaper?.release();
        was.current = on;
    }, [on]);
}
