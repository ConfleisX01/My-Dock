import { useEffect } from "react";
import { useActivityStore } from "@/stores/activity.store";
import { isDndActive } from "@/stores/dnd.store";
import { useMediaStore } from "@/stores/media.store";
import { useSettingsStore } from "@/stores/settings.store";
import { useToastStore } from "@/stores/toast.store";
import { useWidgetsStore } from "@/stores/widgets.store";

const LOW_BATTERY = 0.15;

// API de batería de Chromium (no está en los tipos de TS del DOM)
interface BatteryManager extends EventTarget {
    charging: boolean;
    level: number; // 0-1
}

const enabled = () => useSettingsStore.getState().activities;
const show = useActivityStore.getState().show;

/**
 * Detecta las actividades en vivo y las pasa a la isla central (ver ActivityIsland):
 *   · cambio de canción (mientras suena; no con la píldora de música abierta ni en No molestar)
 *   · volumen cambiado fuera del dock (las teclas de volumen, Windows u otra app)
 *   · nueva salida de audio (auriculares conectados, cambio de altavoces)
 *   · cargador conectado o desconectado y batería baja (solo en equipos con batería)
 * Una notificación que llega aparta la actividad visible.
 */
export function useActivities() {
    // Canción: solo un cambio real de pista (no el primer estado al arrancar, ni pausar y seguir)
    useEffect(() => {
        let lastKey: string | null = null;
        let first = true;
        return useMediaStore.subscribe((state) => {
            const track = state.track;
            const key = track ? `${track.app}|${track.title}|${track.artist}` : null;
            if (key === lastKey) {
                // La portada suele llegar un momento después: se completa la actividad visible
                const current = useActivityStore.getState().current;
                if (track?.coverUrl && current?.kind === "song" && !current.cover && current.title === track.title) {
                    show({ kind: "song", title: track.title, artist: track.artist, cover: track.coverUrl });
                }
                return;
            }
            lastKey = key;
            if (first) {
                first = false;
                return;
            }
            if (!track || !state.isPlaying || !enabled().song || isDndActive()) return;
            if (useWidgetsStore.getState().activeId === "player") return; // ya se ve en la píldora
            show({ kind: "song", title: track.title, artist: track.artist, cover: track.coverUrl });
        });
    }, []);

    // Volumen cambiado fuera del dock (los del propio dock ya tienen su indicador en la píldora)
    useEffect(
        () =>
            useMediaStore.subscribe((state, prev) => {
                const volume = state.volume;
                if (!volume?.external || volume === prev.volume || !enabled().volume) return;
                if (useWidgetsStore.getState().activeId === "player") return; // su control ya se mueve
                show({ kind: "volume", level: volume.level, muted: volume.muted });
            }),
        []
    );

    // Nueva salida de audio
    useEffect(
        () =>
            window.dockApi?.onAudioDevice?.((device) => {
                if (device && enabled().audioDevice) show({ kind: "audio-device", name: device.name });
            }),
        []
    );

    // Batería: en un PC de sobremesa nunca cambia, así que nunca aparece
    useEffect(() => {
        const getBattery = (navigator as Navigator & { getBattery?: () => Promise<BatteryManager> }).getBattery;
        if (!getBattery) return;
        let battery: BatteryManager | null = null;
        let wasLow = false;

        const onCharging = () => {
            if (!battery || !enabled().power) return;
            show({ kind: "power", charging: battery.charging, level: Math.round(battery.level * 100), low: false });
        };
        const onLevel = () => {
            if (!battery) return;
            const low = !battery.charging && battery.level <= LOW_BATTERY;
            // Solo al cruzar el umbral, no en cada punto que baja
            if (low && !wasLow && enabled().power) {
                show({ kind: "power", charging: false, level: Math.round(battery.level * 100), low: true });
            }
            wasLow = low;
        };

        let alive = true;
        void getBattery.call(navigator).then((b) => {
            if (!alive) return;
            battery = b;
            wasLow = !b.charging && b.level <= LOW_BATTERY;
            b.addEventListener("chargingchange", onCharging);
            b.addEventListener("levelchange", onLevel);
        });
        return () => {
            alive = false;
            battery?.removeEventListener("chargingchange", onCharging);
            battery?.removeEventListener("levelchange", onLevel);
        };
    }, []);

    // Llega una notificación: tiene prioridad, la actividad se aparta
    useEffect(
        () =>
            useToastStore.subscribe((state, prev) => {
                if (state.current && state.current !== prev.current) useActivityStore.getState().hide();
            }),
        []
    );
}
