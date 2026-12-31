// Un fondo de pantalla inventado para las vistas previas del tema Vidrio Esmerilado: un paisaje de
// colores vivos (para que se note el desenfoque) y la API que lo sirve como lo haría Rust.
import type { WallpaperState, WindowPlacement } from "@/types/topbar";

const SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="1000" viewBox="0 0 1600 1000" preserveAspectRatio="none">
<defs>
<linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#1e3a8a"/><stop offset=".55" stop-color="#c026d3"/><stop offset="1" stop-color="#fb923c"/></linearGradient>
<radialGradient id="sun" cx=".5" cy=".5" r=".5"><stop offset="0" stop-color="#fff7c2"/><stop offset=".6" stop-color="#fde047"/><stop offset="1" stop-color="#f97316" stop-opacity="0"/></radialGradient>
</defs>
<rect width="1600" height="1000" fill="url(#sky)"/>
<circle cx="1180" cy="420" r="230" fill="url(#sun)"/>
<path d="M0 640 L220 420 L380 560 L560 330 L760 600 L940 450 L1120 640 L1320 480 L1600 620 L1600 1000 L0 1000 Z" fill="#4c1d95"/>
<path d="M0 760 L260 600 L470 720 L700 560 L930 760 L1160 640 L1400 760 L1600 690 L1600 1000 L0 1000 Z" fill="#1e1b4b"/>
<rect y="840" width="1600" height="160" fill="#0f766e" opacity=".85"/>
<circle cx="260" cy="180" r="60" fill="#22d3ee" opacity=".7"/>
<circle cx="520" cy="120" r="34" fill="#f472b6" opacity=".8"/>
</svg>`;

export const WALLPAPER_URL = `data:image/svg+xml,${encodeURIComponent(SVG)}`;

/** Un solo monitor del tamaño de la ventana, como si la vista previa ocupara la pantalla */
const wall = (): WallpaperState => ({
    version: 1,
    monitors: [{ id: 1, x: 0, y: 0, width: window.innerWidth, height: window.innerHeight, scale: 1, url: WALLPAPER_URL }],
});

export const fakeWallpaperApi = {
    get: () => new Promise<WallpaperState>((resolve) => setTimeout(() => resolve(wall()), 40)),
    release: () => {},
    onChange: () => () => {},
    onPlacement: (callback: (placement: WindowPlacement) => void) => {
        callback({ x: 0, y: 0, scale: 1 });
        return () => {};
    },
};

/**
 * El fondo de la página: el mismo, a pantalla completa. Con `?bg=plain`, negro: como en la app, donde
 * la ventana es transparente y la página no ve nada detrás (el esmerilado tiene que salir solo)
 */
export const WALLPAPER_STYLE = new URLSearchParams(location.search).get("bg") === "plain"
    ? { background: "#000" }
    : { background: `url("${WALLPAPER_URL}") 0 0 / 100vw 100vh no-repeat` };
