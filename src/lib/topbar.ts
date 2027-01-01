import type { TopBarSize } from "@/stores/settings.store";
import type { NetworkState } from "@/types/topbar";

/** Alto de la barra superior en píxeles CSS */
export const TOPBAR_HEIGHTS: Record<TopBarSize, number> = { compact: 28, normal: 32, large: 38 };

/** Lo que abre cada botón de la barra (uno a la vez) */
export type TopBarPanel = "clock" | "quick" | "keyboard" | "packages" | "expenses" | "hue" | "camera" | "privacy" | "stats" | "tray" | "ai";

/** Monitor del sistema: cada cuánto mide mientras se ve en la barra (y con su menú abierto) */
export const STATS_MS = 2000;
export const STATS_OPEN_MS = 1000;

const weekday = new Intl.DateTimeFormat("es-MX", { weekday: "short" });
const dayMonth = new Intl.DateTimeFormat("es-MX", { day: "numeric", month: "short" });

/** «lun 29 dic» (sin los puntos de las abreviaturas, como en GNOME) */
export function barDate(now: Date): string {
    return `${weekday.format(now)} ${dayMonth.format(now)}`.replace(/\./g, "");
}

/** «14:05» o «14:05:09» (como el reloj del sistema: 24 h) */
export function barTime(now: Date, seconds: boolean): string {
    const pad = (n: number) => String(n).padStart(2, "0");
    const hm = `${pad(now.getHours())}:${pad(now.getMinutes())}`;
    return seconds ? `${hm}:${pad(now.getSeconds())}` : hm;
}

/** «820 KB/s», «1.2 MB/s» */
export function rate(bytesPerSecond: number): string {
    const kb = bytesPerSecond / 1024;
    if (kb < 1) return "0 KB/s";
    if (kb < 1000) return `${Math.round(kb)} KB/s`;
    const mb = kb / 1024;
    return `${mb < 10 ? mb.toFixed(1) : Math.round(mb)} MB/s`;
}

/** «7.9 GB» */
export function gigabytes(bytes: number): string {
    const gb = bytes / 1024 ** 3;
    return `${gb < 10 ? gb.toFixed(1) : Math.round(gb)} GB`;
}

export const percent = (part: number, total: number) => (total > 0 ? Math.round((part / total) * 100) : 0);

/** Lo que dice la red, para el menú y los lectores de pantalla */
export function networkText(network: NetworkState | null): string {
    if (!network) return "Red";
    if (network.kind === "none") return "Sin conexión";
    const kind = network.kind === "wifi" ? "Wi-Fi" : network.kind === "cellular" ? "Datos móviles" : "Ethernet";
    return network.internet ? kind : `${kind} · sin internet`;
}

/** Desplazar la rueda sobre los escritorios: uno a la izquierda o a la derecha, sin salirse */
export function nextDesktop(current: number, count: number, deltaY: number): number | null {
    const next = current + (deltaY > 0 ? 1 : -1);
    return deltaY === 0 || next < 0 || next >= count ? null : next;
}
