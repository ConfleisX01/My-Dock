/** Acciones con atajo global. Cada píldora se abre/cierra con el suyo (ver electron/shortcuts.cjs). */
export type ShortcutAction =
    | "keyboard"
    | "notifications"
    | "player"
    | "launcher"
    | "productivity"
    | "weather"
    | "calendar"
    | "clock"
    | "settings"
    | "dnd"
    | "timer"
    | "clipboard"
    | "palette";

/** Acelerador de Electron ("CommandOrControl+Alt+D"); null = sin atajo */
export type ShortcutMap = Record<ShortcutAction, string | null>;

export type ShortcutStatus = "ok" | "taken" | "invalid" | "duplicate";

export const SHORTCUT_ACTIONS: { action: ShortcutAction; label: string; hint: string }[] = [
    { action: "palette", label: "Paleta de comandos", hint: "Buscar apps, juegos y acciones del dock; también calcula" },
    { action: "keyboard", label: "Modo teclado", hint: "Recorre las píldoras con Tab; Escape vuelve a tu app" },
    { action: "notifications", label: "Notificaciones", hint: "Abre o cierra la lista de notificaciones" },
    { action: "player", label: "Música", hint: "Controles de lo que suena (si hay algo sonando)" },
    { action: "launcher", label: "Juegos", hint: "Lanzador de juegos de Steam" },
    { action: "productivity", label: "Productividad", hint: "Tareas, notas y recordatorios" },
    { action: "weather", label: "Clima", hint: "Pronóstico de los próximos días" },
    { action: "calendar", label: "Calendario", hint: "Calendario del mes" },
    { action: "clock", label: "Reloj", hint: "Hora con segundos" },
    { action: "settings", label: "Configuración", hint: "Abre o cierra esta ventana" },
    { action: "dnd", label: "No molestar", hint: "Activa o desactiva los avisos (sin límite de tiempo)" },
    { action: "clipboard", label: "Portapapeles", hint: "Historial de lo copiado (Win+V es el de Windows)" },
    { action: "timer", label: "Temporizador", hint: "Empieza un pomodoro, o pausa y reanuda el que esté en marcha" },
];

// Pocos por defecto: un atajo global se lo quita a todas las apps (p. ej. Ctrl+Alt+S es
// "Configuración" en los IDE de JetBrains). El resto se asignan a mano
export const DEFAULT_SHORTCUTS: ShortcutMap = {
    keyboard: "CommandOrControl+Alt+D",
    notifications: "CommandOrControl+Alt+N",
    player: "CommandOrControl+Alt+M",
    launcher: "CommandOrControl+Alt+G",
    productivity: null,
    weather: null,
    calendar: null,
    clock: null,
    settings: null,
    dnd: null,
    timer: null,
    clipboard: null,
    palette: "CommandOrControl+Alt+Space",
};

// ---------------------------------------------------------------------------
// Grabar un atajo a partir de una pulsación
// ---------------------------------------------------------------------------

// Teclas por su posición física (e.code): no dependen de la distribución del teclado
function keyName(code: string) {
    if (/^Key[A-Z]$/.test(code)) return code.slice(3);
    if (/^Digit\d$/.test(code)) return code.slice(5);
    if (/^F([1-9]|1\d|2[0-4])$/.test(code)) return code;
    const named: Record<string, string> = {
        Space: "Space", ArrowUp: "Up", ArrowDown: "Down", ArrowLeft: "Left", ArrowRight: "Right",
        Home: "Home", End: "End", PageUp: "PageUp", PageDown: "PageDown", Insert: "Insert", Delete: "Delete",
    };
    return named[code] ?? null;
}

export type RecordResult =
    | { kind: "done"; accelerator: string }
    | { kind: "partial" } // solo modificadores por ahora: seguir esperando
    | { kind: "needs-modifier" }
    | { kind: "unsupported" };

/**
 * Convierte una pulsación en acelerador. Exige Ctrl, Alt o Win: un atajo global sin ellos
 * (o solo con Mayús) dejaría de escribir esa tecla en todas las apps.
 */
export function acceleratorFrom(e: KeyboardEvent): RecordResult {
    if (["Control", "Alt", "Shift", "Meta", "AltGraph"].includes(e.key)) return { kind: "partial" };
    const key = keyName(e.code);
    if (!key) return { kind: "unsupported" };
    if (!e.ctrlKey && !e.altKey && !e.metaKey) return { kind: "needs-modifier" };

    const parts = [
        e.ctrlKey && "CommandOrControl",
        e.altKey && "Alt",
        e.shiftKey && "Shift",
        e.metaKey && "Super",
        key,
    ].filter(Boolean);
    return { kind: "done", accelerator: parts.join("+") };
}

const DISPLAY: Record<string, string> = {
    CommandOrControl: "Ctrl", Alt: "Alt", Shift: "Mayús", Super: "Win", Space: "Espacio",
    Up: "↑", Down: "↓", Left: "←", Right: "→", PageUp: "RePág", PageDown: "AvPág", Insert: "Insert", Delete: "Supr",
    Home: "Inicio", End: "Fin",
};

/** "CommandOrControl+Alt+D" -> ["Ctrl", "Alt", "D"] */
export const shortcutKeys = (accelerator: string) => accelerator.split("+").map((k) => DISPLAY[k] ?? k);

/**
 * Ctrl+Alt equivale a AltGr en teclados en español: un atajo así impediría escribir el carácter
 * de esa tecla (p. ej. Ctrl+Alt+Q es "@" en el latinoamericano). Solo se avisa, no se impide.
 */
const ALTGR_KEYS = new Set(["Q", "E", "1", "2", "3", "4", "5", "6", "7", "8", "9", "0"]);

export function altGrConflict(accelerator: string) {
    const parts = accelerator.split("+");
    const key = parts[parts.length - 1];
    return parts.includes("CommandOrControl") && parts.includes("Alt") && !parts.includes("Super") && ALTGR_KEYS.has(key);
}
