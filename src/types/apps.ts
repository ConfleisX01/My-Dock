// Barra de apps

/** App instalada (carpeta de apps de Windows: escritorio y Microsoft Store) */
export interface InstalledApp {
    id: string; // AppUserModelId o ruta de la app de escritorio
    name: string;
    icon: string | null; // data URL pequeño (48 px)
}

/** Ventanas abiertas de una app fijada (ver helper/RunningApps.cs) */
export interface RunningInfo {
    windows: number;
    active: boolean; // tiene la ventana activa de Windows
}

/** Elemento fijado en la barra */
export interface PinnedApp {
    id: string; // propio de la barra (uuid)
    kind: "app" | "file"; // app instalada o ejecutable/acceso directo elegido a mano
    target: string; // id de AppsFolder o ruta del archivo
    name: string;
    icon: string | null; // data URL (96 px)
}

export type AppBarSize = "sm" | "md" | "lg";

// Lupa al pasar el puntero: cuánto crecen los iconos cercanos al cursor
export type AppBarMagnify = "off" | "soft" | "strong";
/** Flotante (separada del borde) o notch (pegada al borde, como una pestaña que sale de él) */
export type AppBarShape = "floating" | "notch";
/** Dónde va el botón de Inicio de la barra de tareas: al principio o al final (como en Ubuntu) */
export type AppBarStartAt = "start" | "end";

export interface AppBarSettings {
    visible: boolean;
    size: AppBarSize;
    autoHide: boolean; // se reduce a una pestaña hasta que pasas el puntero
    magnify: AppBarMagnify;
    shape: AppBarShape;
    // Solo como barra de tareas: botón de búsqueda, reloj, batería y franja de mostrar el escritorio
    search: boolean;
    clock: boolean;
    battery: boolean;
    desktop: boolean;
    tray: boolean; // iconos de la bandeja dentro de la barra de tareas
    trash: boolean; // la papelera al final de la barra de tareas, junto a Inicio (como en Ubuntu)
    startAt: AppBarStartAt;
}

/** Ventana abierta (barra de tareas propia; ver src-tauri/src/apps.rs). Sin rutas: Rust las guarda */
export interface OpenWindow {
    hwnd: string;
    title: string;
    name: string; // nombre de la app
    group: string; // ventanas de la misma app comparten grupo
    pinned: string | null; // target de la app fijada a la que pertenece
    active: boolean;
    minimized: boolean;
    iconUrl: string | null;
}

export type WindowAction = "activate" | "minimize" | "close";
