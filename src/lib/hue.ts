import { useHueStore } from "@/stores/hue.store";
import type { HueCommand, HueState } from "@/types/hue";

/**
 * Envía un comando a la luz, con cambio inmediato en la UI cuando se sabe el resultado. Devuelve
 * si el servicio lo aceptó (undefined fuera de la app de escritorio).
 */
export function sendHue(command: HueCommand): Promise<boolean> | undefined {
    const { patch, state } = useHueStore.getState();
    const optimistic: Partial<HueState> | null =
        command.cmd === "power" ? { power: command.on }
        : command.cmd === "toggle" ? { power: !state?.power }
        : command.cmd === "brightness" ? { brightness: command.value, power: true }
        : command.cmd === "color" ? { color: command.color, mode: "color", power: true, animation: null, effect: null }
        : command.cmd === "temperature" ? { color: kelvinToHex(command.kelvin), kelvin: command.kelvin, mode: "temperature", power: true, animation: null, effect: null }
        : command.cmd === "stop" ? { animation: null, effect: null }
        : command.cmd === "timer_cancel" ? { timerEndsAt: null }
        : null;
    if (optimistic) patch(optimistic);
    return window.dockApi?.hue?.command(command);
}

const clamp = (n: number) => Math.min(255, Math.max(0, n));
const hex = (r: number, g: number, b: number) =>
    `#${[r, g, b].map((c) => Math.round(clamp(c)).toString(16).padStart(2, "0")).join("")}`;

/** Color aproximado de un blanco en Kelvin (Tanner Helland), para las muestras. */
export function kelvinToHex(kelvin: number): string {
    const t = Math.min(40000, Math.max(1000, kelvin)) / 100;
    const r = t <= 66 ? 255 : 329.698727446 * (t - 60) ** -0.1332047592;
    const g = t <= 66 ? 99.4708025861 * Math.log(t) - 161.1195681661 : 288.1221695283 * (t - 60) ** -0.0755148492;
    const b = t >= 66 ? 255 : t <= 19 ? 0 : 138.5177312231 * Math.log(t - 10) - 305.0447927307;
    return hex(r, g, b);
}

/** Minutos y segundos que faltan hasta `endsAt` ("12:05" / "1 h 03 min"). */
export function formatRemaining(endsAt: number, now: number): string {
    const s = Math.max(0, Math.round((endsAt - now) / 1000));
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    if (h) return `${h} h ${String(m).padStart(2, "0")} min`;
    return `${m}:${String(s % 60).padStart(2, "0")}`;
}
