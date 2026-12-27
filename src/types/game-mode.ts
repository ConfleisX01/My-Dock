// Modo juego (ver src-tauri/src/game_mode.rs y lib/game-mode.ts)

/** Juego detectado: uno de la biblioteca (Steam, Epic, GOG) o una app en pantalla completa */
export interface GameModeGame {
    id: string; // "steam:730" o "exe:minecraft.exe"
    store: "steam" | "epic" | "gog" | null;
    name: string;
    coverUrl: string | null;
    iconUrl: string | null;
}

/**
 * Estado que manda Rust. Una partida en curso lleva `active: true`; al terminar llega una vez
 * con `active: false`, `endedAt` y `reason`. Sin partida, solo `{ active: false }`.
 */
export interface GameModeState {
    active: boolean;
    pid?: number;
    game?: GameModeGame;
    startedAt?: number; // ms
    processStartedAt?: number; // ms; con el pid identifica la partida si el dock se reinicia
    endedAt?: number;
    /** exit: se cerró · idle: lleva un rato en segundo plano · cancelled: modo juego apagado o "no es un juego" */
    reason?: "exit" | "idle" | "cancelled";
}

export interface GameModeConfig {
    enabled: boolean;
    fullscreen: boolean;
    excluded: string[];
    /** Más prioridad para el dock (CPU y GPU) mientras dura la partida */
    boost: boolean;
}
