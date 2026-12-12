export type DisplayFallback = "move" | "hide";

export interface DockDisplaySettings {
    displayId: number | null; // null = automático (primer monitor secundario)
    displayLabel: string | null;
    fallback: DisplayFallback; // qué hacer si el monitor elegido no está conectado
    returnOnReconnect: boolean;
    respectTaskbar: boolean;
}

export interface DockDisplay {
    id: number;
    label: string;
    bounds: { x: number; y: number; width: number; height: number };
    scaleFactor: number;
    width: number; // píxeles reales
    height: number;
    primary: boolean;
}

export interface DockDisplayState {
    settings: DockDisplaySettings;
    currentId: number | null; // null = dock oculto esperando al monitor elegido
    displays: DockDisplay[];
}

export interface DockLoginItem {
    openAtLogin: boolean;
    dev: boolean; // la app corre con el servidor de Vite
    // Por qué no se puede activar aquí (Tauri en desarrollo: el ejecutable depende de Vite)
    unavailable?: string;
}
