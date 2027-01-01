// La ventana del escritorio (src-tauri/src/desk.rs): la barra superior, los widgets y la barra de
// tareas principal, en una sola ventana de lado a lado del monitor principal

/** Un rectángulo en píxeles CSS de la ventana del escritorio */
export interface DeskRect {
    x: number;
    y: number;
    width: number;
    height: number;
}

/** Dónde va cada parte en la ventana (null: no está) */
export interface DeskLayout {
    taskbar: DeskRect | null;
    topbar: DeskRect | null;
    widgets: DeskRect | null;
    /** El área de trabajo del monitor: lo que no reservan las barras (la de Windows o las del dock) */
    work?: DeskRect;
}
