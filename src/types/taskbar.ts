// Barra de tareas propia (src-tauri/src/taskbar.rs)

export type TaskbarEdge = "bottom" | "top" | "left" | "right";
export type TaskbarAlign = "start" | "center" | "end";

export interface TaskbarSettings {
    enabled: boolean; // la barra de apps sale del dock a su propia ventana
    displayId: number | null; // null = el monitor principal
    displayLabel: string | null;
    edge: TaskbarEdge;
    align: TaskbarAlign;
    hideWindows: boolean; // ocultar la barra de tareas de Windows de ese monitor
    reserve: boolean; // las ventanas maximizadas no la tapan
}

export interface TaskbarState {
    settings: TaskbarSettings;
    currentId: number | null; // monitor donde está ahora (null = desactivada)
    windowsHidden: boolean; // la barra de Windows está oculta ahora mismo
}
