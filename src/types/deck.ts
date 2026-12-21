// Botones del teléfono, como un Stream Deck (src-tauri/src/deck.rs)

export type DeckMedia = "play-pause" | "next" | "previous" | "volume-up" | "volume-down" | "mute";

export type DeckDockFunction = "dnd" | "timer" | "toggle-dock" | "light" | "lock";

/** Lo que hace un botón en la PC */
export type DeckAction =
    | { type: "keys"; keys: string } // "Ctrl+Shift+F13"
    | { type: "media"; command: DeckMedia }
    | { type: "app"; kind: "app" | "file"; target: string; name: string }
    | { type: "open"; target: string } // web (https://…) o ruta de un archivo o carpeta
    | { type: "text"; text: string; enter: boolean }
    | { type: "dock"; function: DeckDockFunction };

export type DeckActionType = DeckAction["type"];

export interface DeckButton {
    id: string;
    label: string;
    icon: string; // nombre de un icono de src-tauri/src/deck-icons.json (o, de antes, unas letras o un emoji)
    color: string; // "#rrggbb" o "" (el de las tarjetas)
    image?: string | null; // icono de la app (data URL PNG)
    action: DeckAction;
}

/** Un botón a medio crear: sin id todavía */
export type DeckDraft = Omit<DeckButton, "id"> & { id?: string };

/** Fondo de la botonera (src-tauri/src/deck-themes.css): menos "classic", negro AMOLED con algo de color */
export type DeckBackground = "classic" | "black" | "aurora" | "nebula" | "sunset" | "ocean" | "grid";

/** Cómo se ven los botones: rellenos, translúcidos o negros con borde de neón */
export type DeckKeyStyle = "solid" | "glass" | "neon";

export interface DeckState {
    enabled: boolean;
    columns: number;
    background: DeckBackground;
    keys: DeckKeyStyle;
    buttons: DeckButton[];
    max: number;
}

export type DeckPatch = Partial<Pick<DeckState, "enabled" | "columns" | "background" | "keys">>;

export interface DeckSaveResult {
    ok: boolean;
    id?: string;
    error?: string;
    state: DeckState | null;
}
