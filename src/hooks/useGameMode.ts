import { useEffect } from "react";
import { handleGameMode } from "@/lib/game-mode";
import { useGameModeStore } from "@/stores/game-mode.store";
import { useSettingsStore } from "@/stores/settings.store";
import type { GameModeState } from "@/types/game-mode";

const RESUME_GRACE_MS = 8000;

/**
 * Modo juego: manda los ajustes a Rust (que detecta las partidas) y aplica lo que toca al
 * empezar y al terminar (ver lib/game-mode.ts). Sin la versión con Tauri no hace nada.
 */
export function useGameMode() {
    const enabled = useSettingsStore((s) => s.gameMode.enabled);
    const fullscreen = useSettingsStore((s) => s.gameMode.fullscreen);
    const excluded = useSettingsStore((s) => s.gameMode.excluded);
    const boost = useSettingsStore((s) => s.gameMode.boost);

    // Solo lo que usa Rust (la detección y la prioridad): cambiar la escena de la luz no hace falta mandarlo
    useEffect(() => {
        void window.dockApi?.gameMode?.configure({ enabled, fullscreen, excluded: excluded.map((e) => e.id), boost });
    }, [enabled, fullscreen, excluded, boost]);

    useEffect(() => {
        const api = window.dockApi?.gameMode;
        if (!api) return;
        let alive = true;
        let timer: ReturnType<typeof setTimeout> | undefined;
        const off = api.onChange((state) => handleGameMode(state));

        // Estado al cargar. Si quedó una partida a medias y Rust aún no la ve, se le da un margen:
        // tras reiniciar el dock tarda un momento en reconocer el juego que sigue abierto
        const initial = (state: GameModeState) => alive && handleGameMode(state, { initial: true });
        void api.get().then((state) => {
            if (state.active || !useGameModeStore.getState().record) initial(state);
            else timer = setTimeout(() => void api.get().then(initial), RESUME_GRACE_MS);
        });
        return () => {
            alive = false;
            clearTimeout(timer);
            off();
        };
    }, []);
}
