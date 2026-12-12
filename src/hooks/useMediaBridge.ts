import { useEffect } from "react";
import { useMediaStore } from "@/stores/media.store";
import type { DockMediaState, MediaTimeline } from "@/types/media";

/** Sincroniza el estado multimedia del sistema (proceso principal) con el store. */
export function useMediaBridge() {
    useEffect(() => {
        const api = window.dockApi;
        if (!api) return;

        const { setMedia, setTimeline, setVolume } = useMediaStore.getState();
        const apply = (state: DockMediaState | null) => setMedia(state);
        const applyTimeline = (timeline: MediaTimeline | null) => setTimeline(timeline);

        // El estado primero: setMedia(null) borra la línea de tiempo
        api.getMedia()
            .then(apply)
            .then(() => api.getMediaTimeline?.())
            .then((timeline) => timeline !== undefined && applyTimeline(timeline))
            .catch(() => { });

        const offMedia = api.onMedia(apply);
        // Opcional: un preload antiguo (dock sin reiniciar) no la tiene
        const offTimeline = api.onMediaTimeline?.(applyTimeline);
        const offVolume = api.onMediaVolume?.(setVolume);
        return () => {
            offMedia();
            offTimeline?.();
            offVolume?.();
        };
    }, []);
}
