export type GameStore = "steam" | "epic" | "gog";

/** Juego instalado (src-tauri/src/games.rs). El id lleva la tienda delante: "steam:730", "epic:...", "gog:..." */
export interface Game {
    id: string;
    store: GameStore;
    name: string;
    lastPlayed: number; // ms; 0 si nunca se jugó o la tienda no lo guarda (Epic, GOG)
    playtimeMin: number | null; // solo Steam
    coverUrl: string | null; // portada vertical (Steam)
    iconUrl: string | null; // icono del ejecutable (Epic, GOG)
}

export const STORE_LABEL: Record<GameStore, string> = { steam: "Steam", epic: "Epic Games", gog: "GOG" };
