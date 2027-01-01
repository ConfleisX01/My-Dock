// La API para la IA local (src-tauri/src/ai_api.rs), sus avisos y el salvapantallas
// (src-tauri/src/screensaver.rs)

/** Cómo está la API (Configuración › IA local) */
export interface AiApiInfo {
    enabled: boolean;
    listening: boolean;
    /** Por qué no escucha (el puerto ocupado) */
    error: string | null;
    port: number;
    url: string;
    token: string;
    /** Cuándo mandó el dock su estado por última vez (ms) */
    publishedAt: number | null;
    /** Peticiones con token atendidas desde que arrancó el dock */
    served: number;
    lastRequestAt: number | null;
}

/** Las categorías de los avisos de la IA (las mismas que entiende Rust) */
export const AI_CATEGORIES = ["finanzas", "paquetes", "hogar", "descanso", "agenda", "clima", "sistema", "otro"] as const;
export type AiCategory = (typeof AI_CATEGORIES)[number];

export const AI_PRIORITIES = ["baja", "normal", "alta"] as const;
export type AiPriority = (typeof AI_PRIORITIES)[number];

/** Lo que puede abrir el botón de un aviso, en el dock */
export const AI_PLACES = ["expenses", "packages", "hue", "calendar", "timer", "weather", "notifications", "productivity", "media", "system"] as const;
export type AiPlace = (typeof AI_PLACES)[number];

/** Un aviso de la IA, comprobado por Rust (o hecho aquí: los de prueba) */
export interface AiNotification {
    id: string;
    title: string;
    message: string;
    category: AiCategory;
    priority: AiPriority;
    /** El modelo que lo sugiere («llama3.2») */
    model?: string;
    /** 0-1: lo seguro que está */
    confidence?: number;
    action?: { label: string; open: AiPlace };
    /** Si llega más tarde que esto (en la cola), ya no sale */
    ttlMinutes?: number;
    receivedAt: number;
    /** El número de la petición que espera la respuesta (los de la API) */
    request?: number;
    test?: boolean;
}

/** La tarjeta de un aviso de la IA (src/alert/AiCard.tsx) */
export interface AiAlert {
    type: "ai";
    notification: AiNotification;
    durationMs: number;
    /** Con botón: recibe el ratón */
    interactive: boolean;
}

/** Lo que pulsa la tarjeta (lo hace el dock) */
export interface AiAlertAction {
    type: "ai";
    action: "open" | "dismiss";
    id: string;
    open?: AiPlace;
}

/** Salvapantallas: lo que guarda Rust (cuándo sale y Win+L) */
export interface SaverConfig {
    enabled: boolean;
    idleMinutes: number;
    monitors: "all" | "primary";
    skipFullscreen: boolean;
    skipBusy: boolean;
    winL: boolean;
}

export interface SaverState {
    config: SaverConfig;
    showing: boolean;
    idleSeconds: number;
    /** Win+L abre el salvapantallas ahora (la directiva de Windows está puesta) */
    winLActive: boolean;
    winLError: string | null;
}

/** Para la ventana del salvapantallas: si es la del monitor principal */
export interface SaverInfo {
    primary: boolean;
    reason: "manual" | "win-l" | "idle" | null;
    monitors: number;
}

/** Un programa que trabaja ahora (src-tauri/src/processes.rs) */
export interface BusyProgram {
    name: string;
    exe: string;
    cpu: number;
    memoryMb: number;
    processes: number;
}
