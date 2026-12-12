import { endDnd, startDnd } from "@/lib/dnd";
import { sendHue } from "@/lib/hue";
import { useActivityStore } from "@/stores/activity.store";
import { isDndActive, useDndStore } from "@/stores/dnd.store";
import { useGameModeStore, type GameModeRecord } from "@/stores/game-mode.store";
import { useHueStore } from "@/stores/hue.store";
import { useNotificationStore } from "@/stores/notification.store";
import { useSettingsStore } from "@/stores/settings.store";
import type { GameModeState } from "@/types/game-mode";
import type { HueState } from "@/types/hue";

const MIN = 60_000;
/** Partidas más cortas no merecen resumen (abrir y cerrar un juego, una herramienta…) */
const MIN_SUMMARY_MS = 2 * MIN;

const settings = () => useSettingsStore.getState().gameMode;
const sessionKey = (state: GameModeState) => `${state.pid}:${state.processStartedAt}`;

/** "1 h 20 min" · "45 min" · "menos de 1 min" */
export function formatPlayed(ms: number) {
    const minutes = Math.floor(ms / MIN);
    if (minutes < 1) return "menos de 1 min";
    const h = Math.floor(minutes / 60);
    const m = minutes % 60;
    if (h === 0) return `${m} min`;
    return m === 0 ? `${h} h` : `${h} h ${m} min`;
}

/**
 * Estado del modo juego que llega de Rust. `initial`: el que se pide al cargar la UI (sin
 * partida significa que la que hubiera terminó con el dock cerrado).
 */
export function handleGameMode(state: GameModeState, { initial = false } = {}) {
    const store = useGameModeStore.getState();

    if (state.active && state.game && state.startedAt !== undefined) {
        const key = sessionKey(state);
        // La misma partida (el dock se reinició): se conserva su inicio y no se repite nada
        if (store.record?.key === key) {
            useGameModeStore.setState({ session: { key, game: state.game, startedAt: store.record.startedAt } });
            return;
        }
        if (store.record) restore(store.record); // una anterior que terminó sin que la UI lo viera
        start(key, state);
        return;
    }

    // Termina una partida que esta UI conoce
    if (!initial && state.endedAt !== undefined && store.record?.key === sessionKey(state)) {
        const { record } = store;
        const missed = restore(record);
        useGameModeStore.setState({ session: null, record: null });
        const played = state.endedAt - record.startedAt;
        if (state.reason !== "cancelled" && settings().summary && played >= MIN_SUMMARY_MS && state.game) {
            useActivityStore.getState().show({
                kind: "game",
                phase: "end",
                name: state.game.name,
                image: state.game.coverUrl ?? state.game.iconUrl,
                playedMs: played,
                missed,
            });
        }
        return;
    }

    // Sin partida al cargar: si había una a medias, terminó con el dock cerrado
    if (initial && !state.active && store.record) {
        restore(store.record);
        useGameModeStore.setState({ session: null, record: null });
    }
}

function start(key: string, state: GameModeState) {
    const s = settings();
    const game = state.game!;
    const startedAt = state.startedAt!;

    // No molestar: solo si no estaba ya puesto (si lo puso otro, que lo quite quien lo puso)
    let dnd = false;
    if (s.dnd && !isDndActive()) {
        startDnd("forever");
        dnd = true;
    }

    // La luz: la escena elegida, recordando cómo estaba
    let hueBefore: HueState | null = null;
    const hue = useHueStore.getState();
    if (s.hueScene && hue.status === "connected" && hue.state && hue.catalog?.scenes.some((sc) => sc.key === s.hueScene)) {
        hueBefore = hue.state;
        sendHue({ cmd: "scene", key: s.hueScene });
    }

    const record: GameModeRecord = { key, startedAt, dnd, hueBefore };
    useGameModeStore.setState({ session: { key, game, startedAt }, record });
    useActivityStore.getState().show({
        kind: "game",
        phase: "start",
        name: game.name,
        image: game.coverUrl ?? game.iconUrl,
        dnd,
    });
}

/** Deshace lo que hizo el modo juego. Devuelve cuántos avisos llegaron con su No molestar */
function restore(record: GameModeRecord): number {
    let missed = 0;
    // Si se quitó a mano (o lo cambió otro), ya no es suyo
    if (record.dnd && isDndActive() && useDndStore.getState().until === null) {
        const { suppressed } = useDndStore.getState();
        missed = useNotificationStore.getState().notifications.filter((n) => suppressed.includes(n.id)).length;
        endDnd({ summary: false }); // el resumen de la partida ya lo cuenta
    }
    if (record.hueBefore) restoreHue(record.hueBefore);
    return missed;
}

function restoreHue(before: HueState) {
    if (useHueStore.getState().status !== "connected") return;
    if (before.power === false) {
        sendHue({ cmd: "power", on: false });
        return;
    }
    if (before.power) sendHue({ cmd: "power", on: true });
    if (before.brightness !== null) sendHue({ cmd: "brightness", value: before.brightness });
    if (before.mode === "temperature" && before.kelvin !== null) sendHue({ cmd: "temperature", kelvin: before.kelvin });
    else if (before.color) sendHue({ cmd: "color", color: before.color });
}
