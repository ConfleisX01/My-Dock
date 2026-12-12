/** Pista ya adaptada para la UI. */
export interface MediaTrack {
    title: string;
    artist: string;
    coverUrl?: string;
    app?: string;
    canPrevious?: boolean;
    canNext?: boolean;
}

export type MediaCommand =
    | "toggle" | "next" | "previous" | `seek ${number}`
    | "volume-get" | "mute" | `volume ${"+" | "-"}${number}` | `volume-set ${number}`
    | `stats ${number}`
    | "sessions-get" | `session-volume ${string} ${number}` | `session-mute ${string}`;

/** Una app en el mezclador (helper/AudioSessions.cs): todas sus sesiones de audio juntas */
export interface AudioSession {
    id: string; // 8 hex, lo da el helper
    name: string;
    level: number; // 0-100
    muted: boolean;
    active: boolean; // está sonando ahora
    system: boolean; // sonidos del sistema
    iconUrl: string | null;
}

/** Una lectura del monitor del sistema (helper/SystemStats.cs) */
export interface SystemStats {
    cpu: number | null; // %; null en la primera lectura
    gpu: number | null; // %; null si el equipo no tiene contadores de GPU
    ram: { used: number; total: number }; // bytes
    net: { down: number; up: number }; // bytes por segundo
    at: number; // ms
}

/** Apps usando ahora el micrófono o la cámara (helper/PrivacyWatcher.cs) */
export interface PrivacyApp {
    id: string; // familia del paquete o ruta del .exe
    name: string;
}

export interface PrivacyState {
    microphone: PrivacyApp[];
    camera: PrivacyApp[];
}

/** Volumen general de Windows (no el de la app que suena). */
export interface MediaVolume {
    level: number; // 0-100
    muted: boolean;
    external?: boolean; // cambiado fuera del dock (teclas de volumen, Windows, otra app)
}

/**
 * Línea de tiempo de la pista (electron/windows-media.cjs). `positionMs` es la posición en el
 * instante `updatedAt` (ms Unix): mientras suena, la actual es positionMs + (ahora - updatedAt) * rate.
 */
export interface MediaTimeline {
    positionMs: number;
    durationMs: number;
    updatedAt: number;
    rate: number;
    canSeek: boolean;
}

/** Estado multimedia tal como lo envía el proceso principal (electron/windows-media.cjs). */
export interface DockMediaState {
    title: string;
    artist: string;
    album: string;
    app: string;
    status: "playing" | "paused" | "stopped";
    canPrevious: boolean;
    canNext: boolean;
    thumbnail?: string;
}
