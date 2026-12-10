import { create } from "zustand";
import { persist } from "zustand/middleware";
import { dockStorage } from "@/lib/storage";
import type { GameModeGame } from "@/types/game-mode";
import type { HueState } from "@/types/hue";

/** Partida en curso tal como la ve la UI (no se guarda: la sabe Rust) */
export interface GameSession {
    key: string; // `${pid}:${processStartedAt}`
    game: GameModeGame;
    startedAt: number;
}

/**
 * Lo que el modo juego cambió al empezar, para deshacerlo al terminar. Se guarda: si el dock se
 * reinicia a mitad de partida no se repite ni se pierde (y si el juego terminó con el dock
 * cerrado, se deshace al volver a abrirlo).
 */
export interface GameModeRecord {
    key: string;
    startedAt: number;
    dnd: boolean; // No molestar lo puso el modo juego
    hueBefore: HueState | null; // cómo estaba la luz antes de la escena
}

interface GameModeState {
    session: GameSession | null;
    record: GameModeRecord | null;
}

export const useGameModeStore = create<GameModeState>()(
    persist(
        (): GameModeState => ({ session: null, record: null }),
        {
            name: "my-dock:game-mode",
            storage: dockStorage,
            partialize: (s) => ({ record: s.record }),
        }
    )
);
