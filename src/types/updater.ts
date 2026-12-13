// Actualizaciones automáticas (src-tauri/src/updater.rs)

export type UpdaterStatus = "idle" | "checking" | "downloading" | "ready" | "up-to-date" | "error";

export interface UpdaterState {
    status: UpdaterStatus;
    current: string; // versión instalada
    version: string | null; // la nueva, si la hay
    notes: string | null; // notas de la versión (de GitHub Releases)
    error: string | null;
    progress: number | null; // 0-1 mientras se descarga
    checkedAt: number | null; // ms epoch de la última comprobación
}
