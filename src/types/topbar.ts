import type { AiPlace } from "./ai";

// Barra superior (src-tauri/src/topbar.rs), ajustes rápidos (quick.rs) y fondo de pantalla (wallpaper.rs)

/** Lo que guarda Rust (dock-topbar.json). Va siempre en el monitor principal */
export interface TopBarNativeSettings {
    enabled: boolean;
    /** Que las ventanas maximizadas no la tapen */
    reserve: boolean;
}

export interface TopBarState {
    settings: TopBarNativeSettings;
    /** Monitor donde está ahora (null: desactivada) */
    currentId: number | null;
}

/** Un idioma del teclado instalado */
export interface KeyboardLayout {
    /** 8 hex (el identificador de Windows) */
    id: string;
    /** «ES», «EN» */
    short: string;
    /** «Español (México)» */
    language: string | null;
    /** «Latinoamericano» */
    layout: string | null;
}

export interface KeyboardState {
    current: string;
    layouts: KeyboardLayout[];
}

/** Escritorios virtuales: cuántos hay y cuál se ve (desde 0) */
export interface DesktopsState {
    count: number;
    current: number;
    names: (string | null)[];
}

export type NetworkKind = "wifi" | "ethernet" | "cellular" | "none";

export interface NetworkState {
    kind: NetworkKind;
    /** El nombre de la red (Wi-Fi) o del adaptador */
    name?: string | null;
    /** Barras de la señal, 0–5 (solo Wi-Fi y móvil) */
    signal?: number | null;
    internet: boolean;
}

/** Lo que manda Rust cada vez que cambia ("topbar:status") */
export interface TopBarStatus {
    keyboard: KeyboardState;
    desktops: DesktopsState;
    network: NetworkState;
}

export type TopBarAction = "search" | "overview" | "desktop" | "desktop-new";

/** true / false, o null si el equipo no tiene esa radio */
export interface RadiosState {
    wifi: boolean | null;
    bluetooth: boolean | null;
}

export type RadioKind = keyof RadiosState;

export interface AudioDevice {
    id: string;
    name: string;
    default: boolean;
}

export interface AudioDevices {
    output: AudioDevice[];
    input: AudioDevice[];
    /** El micrófono predeterminado (null: no hay) */
    mic: { level: number; muted: boolean } | null;
}

/** El fondo de cada monitor, en píxeles físicos, para el tema Vidrio Esmerilado */
export interface WallpaperMonitor {
    id: number;
    x: number;
    y: number;
    width: number;
    height: number;
    scale: number;
    url: string;
}

export interface WallpaperState {
    version: number;
    monitors: WallpaperMonitor[];
}

/** Esquina de arriba a la izquierda del contenido de una ventana (píxeles físicos) y su escala */
export interface WindowPlacement {
    x: number;
    y: number;
    scale: number;
}

/**
 * Lo que la ventana del escritorio (la barra superior, su buscador) le pide al dock: es el que
 * guarda los avisos y el tema y el que hace lo suyo (src/lib/search/remote.ts)
 */
export type TopBarRequest =
    | { type: "notification-dismiss"; id: string }
    | { type: "notifications-clear" }
    | { type: "theme-dark"; dark: boolean }
    /** Un resultado del buscador que lleva el dock (`id`, la acción y el texto buscado) */
    | { type: "search-run"; id: string; action: string; query: string }
    /** Algo del buscador salió mal: el aviso, en la isla */
    | { type: "search-failed"; message: string }
    /** El menú de la IA local: encender o apagar sus tarjetas (Configuración › Avisos de IA) */
    | { type: "ai-notices"; enabled: boolean }
    /** El botón de la respuesta de la IA: lo que dijo que abrieras (una píldora del dock) */
    | { type: "ai-open"; open: AiPlace };
