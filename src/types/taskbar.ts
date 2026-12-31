// Barra de tareas propia (src-tauri/src/taskbar.rs)

export type TaskbarEdge = "bottom" | "top" | "left" | "right";
export type TaskbarAlign = "start" | "center" | "end";
/** Cuándo se aparta (se esconde) la barra: nunca, con una ventana maximizada o si una la pisa */
export type TaskbarDodge = "off" | "maximized" | "overlap";

export interface TaskbarSettings {
    enabled: boolean; // la barra de apps sale del dock a su propia ventana
    displayId: number | null; // null = el monitor principal
    displayLabel: string | null;
    edge: TaskbarEdge;
    align: TaskbarAlign;
    hideWindows: boolean; // ocultar la barra de tareas de Windows de ese monitor
    reserve: boolean; // las ventanas maximizadas no la tapan
    allMonitors: boolean; // una barra en cada monitor (la principal, en el elegido)
    dodge: TaskbarDodge;
    hotkeys: boolean; // Win+1…9 abren las apps de la barra
}

/** Botones que son atajos de Windows */
export type TaskbarPress = "start" | "search" | "desktop";
/** Lo que está en la barra de Windows: asoma con ello abierto */
export type TaskbarPeek = "tray" | "clock";

/** Icono de la bandeja de Windows (leído del Explorador; solo Windows 10) */
export interface TrayIconInfo {
    key: string;
    tip: string; // lo que dice al pasar el puntero (puede tener varias líneas)
    icon: string | null; // PNG como data URL
    hidden: boolean; // en los iconos ocultos de Windows (la flecha)
    system?: boolean; // del propio Explorador: el volumen, la red, la batería…
}

export type TrayClick = "left" | "right" | "double";

/** Archivos que se arrastran sobre la barra (posición en píxeles CSS de su ventana) */
export interface FileDragEvent {
    type: "enter" | "over" | "drop" | "leave";
    x: number;
    y: number;
    paths: string[]; // solo al entrar y al soltar
}

/** Dónde se sueltan: una app abierta sin fijar o una fijada */
export type DropTarget = { group: string } | { kind: "app" | "file"; target: string };

/** Hueco de una vista previa: la ventana y dónde va (píxeles CSS de la ventana de la barra) */
export interface ThumbnailSlot {
    hwnd: string;
    x: number;
    y: number;
    width: number;
    height: number;
}

export interface BatteryState {
    present: boolean; // false en un equipo sin batería
    percent?: number | null;
    charging?: boolean;
}

export interface TaskbarState {
    settings: TaskbarSettings;
    currentId: number | null; // monitor donde está ahora (null = desactivada)
    windowsHidden: boolean; // la barra de Windows está oculta ahora mismo
    covered: string[]; // barras (etiqueta de su ventana) tapadas ahora por una ventana
}
