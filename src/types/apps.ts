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

export interface AppBarSettings {
    visible: boolean;
    size: AppBarSize;
    autoHide: boolean; // se reduce a una pestaña hasta que pasas el puntero
    magnify: AppBarMagnify;
}
