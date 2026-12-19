import { useEffect, useReducer, useState } from "react";
import { AlarmClock, Bell, CalendarDays, Gamepad2, Mail, MessageCircle, MessagesSquare, Moon, Music, Send, Smartphone, Timer, type LucideIcon } from "lucide-react";
import { hslToHex, rgbToHsl } from "@/lib/color";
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
    // Avisos del propio dock (resumen y confirmación de No molestar)
    { match: /^no molestar$/i, color: "#a78bfa", icon: Moon },
    { match: /^temporizador$/i, color: "#f97316", icon: Timer },
    { match: /^recordatorios$/i, color: "#f59e0b", icon: AlarmClock },
    { match: /^calendario$/i, color: "#38bdf8", icon: CalendarDays },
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
    // En hex (como el resto de acentos) para poder calcular el contraste del texto encima
    return hslToHex(Math.abs(hash) % 360, 0.7, 0.58);
}

// ---------------------------------------------------------------------------
// Color dominante de una imagen: icono real de la app, portada de la canción...
// (se calcula una vez por imagen)
// ---------------------------------------------------------------------------

// Caché limitada: las portadas son data URL grandes y cambian con cada canción
const MAX_CACHED = 48;
const imageColors = new Map<string, string | null>();

function remember(src: string, color: string | null) {
    imageColors.delete(src);
    imageColors.set(src, color);
    // Map conserva el orden de inserción: el primero es el más antiguo
    if (imageColors.size > MAX_CACHED) imageColors.delete(imageColors.keys().next().value!);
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
            // Saturación y luz suficientes para brillar sobre el fondo oscuro (en hex para poder
            // calcular el contraste del texto encima)
            resolve(hslToHex(h, Math.max(s, 0.55), 0.58));
        };
        img.onerror = () => resolve(null);
        img.src = src;
    });
}

/**
 * Color dominante (#rrggbb) de la imagen `src`, o null si no hay imagen, aún se está
 * calculando o es casi gris (un logo blanco y negro no tiene un color que destacar).
 */
export function useImageColor(src?: string) {
    // Resultado asíncrono, asociado a la imagen para no mostrar el color de una anterior
    const [result, setResult] = useState<{ src: string; color: string | null } | null>(null);

    useEffect(() => {
        if (!src || imageColors.has(src)) return;
        let alive = true;
        void dominantColor(src).then((color) => {
            remember(src, color);
            if (alive) setResult({ src, color });
        });
        return () => {
            alive = false;
        };
    }, [src]);

    if (!src) return null;
    if (imageColors.has(src)) return imageColors.get(src) ?? null;
    return result?.src === src ? result.color : null;
}

/**
 * Color dominante de varias imágenes a la vez (mismo orden; null como en useImageColor). Las que
 * no estén en caché se calculan juntas y se repinta una sola vez al tenerlas.
 */
export function useImageColors(srcs: (string | undefined)[]) {
    const [, repaint] = useReducer((n: number) => n + 1, 0);
    // Las data URL no llevan saltos de línea: sirven de separador para usar la lista como dependencia
    const key = srcs.filter(Boolean).join("\n");

    useEffect(() => {
        const missing = [...new Set(key.split("\n"))].filter((src) => src && !imageColors.has(src));
        if (missing.length === 0) return;
        let alive = true;
        void Promise.all(missing.map((src) => dominantColor(src).then((color) => remember(src, color)))).then(
            () => alive && repaint()
        );
        return () => {
            alive = false;
        };
    }, [key]);

    return srcs.map((src) => (src ? imageColors.get(src) ?? null : null));
}

/** Marca conocida > tipo del aviso > color del icono real > color estable por nombre */
export function accentOf(notification: Pick<DockNotification, "source" | "variant">, iconColor: string | null) {
    const brand = brandOf(notification.source);
    if (brand) return brand.color;
    const variant = notification.variant && VARIANT_COLORS[notification.variant];
    if (variant) return variant;
    return iconColor ?? hashColor(notification.source ?? "Sistema");
}

export function useAccent(notification: Pick<DockNotification, "source" | "variant">, icon?: string) {
    return accentOf(notification, useImageColor(icon));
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
