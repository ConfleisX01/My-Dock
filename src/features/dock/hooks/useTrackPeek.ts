import { useEffect } from "react";
import { useDockStore } from "../store/dock.store";

const PEEK_MS = 4000; // cuánto dura el aviso
const HOVER_RETRY_MS = 1500; // si el mouse está encima, espera y vuelve a comprobar

const keyOf = (track: { title: string; artist: string } | null) =>
    track ? `${track.title}|${track.artist}` : null;

/**
 * Cuando empieza a sonar una canción (o cambia) con el dock en reposo,
 * lo "asoma" unos segundos para mostrar título y artista, y luego vuelve a reposo.
 *
 * Reglas:
 *  - Se anuncia una canción una sola vez: pausar y reanudar la misma NO repite el aviso.
 *  - Si el dock ya está expandido, no se muestra (el reproductor ya está a la vista).
 *  - Si el mouse está encima, el aviso espera a que salga.
 *  - Si no suena nada, se olvida la última canción (al reabrir el reproductor se vuelve a anunciar).
 */
export function useTrackPeek() {
    useEffect(() => {
        let timer: number | undefined;
        let announced: string | null = null;

        const clear = () => {
            window.clearTimeout(timer);
            timer = undefined;
        };

        const scheduleHide = (ms: number) => {
            clear();
            timer = window.setTimeout(() => {
                const state = useDockStore.getState();
                if (state.hovering) return scheduleHide(HOVER_RETRY_MS);
                state.setPeeking(false);
            }, ms);
        };

        const check = () => {
            const { track, isPlaying, expanded, setPeeking } = useDockStore.getState();
            const key = keyOf(track);

            if (!key) {
                announced = null; // nada sonando: olvida la última
                return;
            }
            if (!isPlaying || key === announced) return; // pausada, o ya anunciada

            announced = key;
            if (expanded) return;

            setPeeking(true);
            scheduleHide(PEEK_MS);
        };

        const unsubscribe = useDockStore.subscribe((state, prev) => {
            if (state.track !== prev.track || state.isPlaying !== prev.isPlaying) check();

            // Si el usuario expande el dock, el aviso sobra
            if (state.expanded && !prev.expanded) {
                clear();
                state.setPeeking(false);
            }
        });

        check(); // por si ya hay música al arrancar

        return () => {
            clear();
            unsubscribe();
        };
    }, []);
}