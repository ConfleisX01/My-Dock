// Buscador del dock: lo que viene del índice propio (src-tauri/src/search.rs y search_index.rs)

/** Archivo o carpeta del índice */
export interface FileHit {
    path: string;
    name: string;
    folder: string; // para leerlo: «Documentos › Trabajo»
    isFolder: boolean;
    size: number;
    modified: number; // ms
    score: number; // 40-100
}

/** Programa de Archivos de programa (puede no estar en el menú Inicio) */
export interface ProgramHit {
    path: string;
    title: string;
    folder: string;
    modified: number;
    score: number;
}

export interface SearchHits {
    files: FileHit[];
    programs: ProgramHit[];
}

export interface SearchFolder {
    path: string;
    name: string;
    missing: boolean;
}

/** system: el de Windows; external: fijo pero por USB (o un .vhd); removable: memorias y tarjetas */
export type DriveKind = "system" | "fixed" | "external" | "removable" | "network";

/** Un disco que hay ahora y si se busca en él entero */
export interface SearchDrive {
    letter: string; // «D»
    label: string; // el nombre del volumen («Datos»), o vacío
    kind: DriveKind;
    size: number | null; // bytes
    on: boolean;
    files: number | null; // archivos y carpetas en el índice; null si aún no se recorrió
    scanning: boolean;
    truncated: boolean;
}

export interface SearchStatus {
    files: number;
    programs: number;
    truncated: boolean;
    scanning: boolean;
    updatedAt: number | null;
}

export interface SearchState {
    winKey: boolean; // la tecla Windows abre el buscador del dock
    programs: boolean;
    custom: boolean; // carpetas elegidas (si no, las de siempre de Windows)
    folders: SearchFolder[];
    drives: SearchDrive[];
    status: SearchStatus;
}

export interface SearchPatch {
    winKey?: boolean;
    programs?: boolean;
    folders?: string[] | null; // null: las de siempre
    drives?: Record<string, boolean | null>; // por letra; null: lo de siempre (todos menos la red)
}

export type FileOpen = "open" | "reveal" | "openwith" | "admin";

/** Comandos de Windows o una página de su Configuración */
export type SystemAction = "lock" | "sleep" | "restart" | "shutdown" | "signout" | "empty-bin" | "recycle-bin" | "start-menu" | `ms-settings:${string}`;

/** Dónde está el programa de una app instalada (las de la Store no tienen) */
export interface AppInfo {
    packaged: boolean;
    program: string | null;
}
