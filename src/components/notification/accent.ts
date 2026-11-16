import { useEffect, useState } from "react";
import { Bell, Gamepad2, Mail, MessageCircle, MessagesSquare, Music, Send, Smartphone, type LucideIcon } from "lucide-react";
import type { DockNotification, NotificationVariant } from "@/types/notification";

// ---------------------------------------------------------------------------
// Color de acento de cada aviso: identifica la app de un vistazo
// ---------------------------------------------------------------------------

interface Brand {
    match: RegExp;
    color: string;
    icon: LucideIcon;
}

const BRANDS: Brand[] = [
    { match: /whatsapp/i, color: "#25d366", icon: MessageCircle },
    { match: /telegram/i, color: "#2aabee", icon: Send },
    { match: /discord/i, color: "#5865f2", icon: MessagesSquare },
    { match: /slack/i, color: "#e01e5a", icon: MessagesSquare },
    { match: /teams/i, color: "#6264a7", icon: MessagesSquare },
    { match: /mail|gmail|outlook/i, color: "#ea4335", icon: Mail },
    { match: /spotify/i, color: "#1db954", icon: Music },
    { match: /steam/i, color: "#66c0f4", icon: Gamepad2 },
    { match: /tel[eé]fono|phone|enlace m[oó]vil/i, color: "#8b5cf6", icon: Smartphone },
];

const VARIANT_COLORS: Partial<Record<NotificationVariant, string>> = {
    success: "#22c55e",
    info: "#3b82f6",
    warning: "#f59e0b",
    danger: "#ef4444",
};

const brandOf = (source?: string) => (source ? BRANDS.find((b) => b.match.test(source)) : undefined);

export const fallbackIcon = (source?: string): LucideIcon => brandOf(source)?.icon ?? Bell;

// Color estable a partir de un texto: la misma app siempre tiene el mismo tono
export function hashColor(text: string) {
    let hash = 0;
    for (const ch of text) hash = (hash * 31 + ch.charCodeAt(0)) | 0;
    return `hsl(${Math.abs(hash) % 360} 70% 58%)`;
}

// ---------------------------------------------------------------------------
// Color dominante del icono real de la app (se calcula una vez por icono)
// ---------------------------------------------------------------------------

const iconColors = new Map<string, string | null>();

function rgbToHsl(r: number, g: number, b: number) {
    r /= 255; g /= 255; b /= 255;
    const max = Math.max(r, g, b), min = Math.min(r, g, b);
    const l = (max + min) / 2;
    if (max === min) return { h: 0, s: 0, l };
    const d = max - min;
    const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    const h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    return { h: h * 60, s, l };
}

function dominantColor(src: string): Promise<string | null> {
    return new Promise((resolve) => {
        const img = new Image();
        img.onload = () => {
            const size = 16;
            const canvas = document.createElement("canvas");
            canvas.width = canvas.height = size;
            const ctx = canvas.getContext("2d", { willReadFrequently: true });
            if (!ctx) return resolve(null);
            ctx.drawImage(img, 0, 0, size, size);
            const { data } = ctx.getImageData(0, 0, size, size);

            // Promedio ponderado por saturación: el fondo blanco/negro del logo pesa poco
            let r = 0, g = 0, b = 0, weight = 0;
            for (let i = 0; i < data.length; i += 4) {
                if (data[i + 3] < 128) continue;
                const { s, l } = rgbToHsl(data[i], data[i + 1], data[i + 2]);
                const w = s * (1 - Math.abs(l - 0.5)) + 0.02;
                r += data[i] * w; g += data[i + 1] * w; b += data[i + 2] * w; weight += w;
            }
            if (!weight) return resolve(null);

            const { h, s } = rgbToHsl(r / weight, g / weight, b / weight);
            if (s < 0.12) return resolve(null); // logo gris: mejor un color por nombre
            // Saturación y luz suficientes para brillar sobre el fondo oscuro
            resolve(`hsl(${Math.round(h)} ${Math.round(Math.max(s, 0.55) * 100)}% 58%)`);
        };
        img.onerror = () => resolve(null);
        img.src = src;
    });
}

function useIconColor(icon?: string) {
    // Resultado asíncrono, asociado al icono para no mostrar el color de uno anterior
    const [result, setResult] = useState<{ icon: string; color: string | null } | null>(null);

    useEffect(() => {
        if (!icon || iconColors.has(icon)) return;
        let alive = true;
        void dominantColor(icon).then((color) => {
            iconColors.set(icon, color);
            if (alive) setResult({ icon, color });
        });
        return () => {
            alive = false;
        };
    }, [icon]);

    if (!icon) return null;
    if (iconColors.has(icon)) return iconColors.get(icon) ?? null;
    return result?.icon === icon ? result.color : null;
}

/** Marca conocida > tipo del aviso > color del icono real > color estable por nombre */
export function useAccent(notification: Pick<DockNotification, "source" | "variant">, icon?: string) {
    const iconColor = useIconColor(icon);
    const brand = brandOf(notification.source);
    if (brand) return brand.color;
    const variant = notification.variant && VARIANT_COLORS[notification.variant];
    if (variant) return variant;
    return iconColor ?? hashColor(notification.source ?? "Sistema");
}

// ---------------------------------------------------------------------------
// Tiempo relativo
// ---------------------------------------------------------------------------

const timeFormat = new Intl.DateTimeFormat("es-MX", { hour: "numeric", minute: "2-digit" });
const dayFormat = new Intl.DateTimeFormat("es-MX", { day: "numeric", month: "short" });

export function formatAgo(ms: number, now = Date.now()) {
    // Sin hora conocida (datos antiguos): mejor nada que un error al formatear
    if (!Number.isFinite(ms) || ms <= 0) return "";
    const minutes = Math.floor((now - ms) / 60_000);
    if (minutes < 1) return "ahora";
    if (minutes < 60) return `hace ${minutes} min`;
    const date = new Date(ms);
    if (new Date(now).toDateString() === date.toDateString()) return timeFormat.format(date);
    return dayFormat.format(date);
}
