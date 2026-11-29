import { useEffect, useState } from "react";

/**
 * Los logos de las apps de la Microsoft Store traen mucho margen transparente (están pensados
 * para mosaicos): junto a los iconos de escritorio se verían diminutos. Se recorta ese margen
 * dejando un respiro uniforme. Se calcula una vez por icono.
 */

const cache = new Map<string, string>();
const MARGIN = 0.06; // respiro alrededor del contenido, en proporción al lado

function trim(src: string): Promise<string> {
    return new Promise((resolve) => {
        const img = new Image();
        img.onload = () => {
            const { naturalWidth: w, naturalHeight: h } = img;
            const canvas = document.createElement("canvas");
            canvas.width = w;
            canvas.height = h;
            const ctx = canvas.getContext("2d", { willReadFrequently: true });
            if (!ctx || !w || !h) return resolve(src);
            ctx.drawImage(img, 0, 0);
            const { data } = ctx.getImageData(0, 0, w, h);

            let minX = w, minY = h, maxX = -1, maxY = -1;
            for (let y = 0; y < h; y++) {
                for (let x = 0; x < w; x++) {
                    if (data[(y * w + x) * 4 + 3] > 12) {
                        if (x < minX) minX = x;
                        if (x > maxX) maxX = x;
                        if (y < minY) minY = y;
                        if (y > maxY) maxY = y;
                    }
                }
            }
            if (maxX < 0) return resolve(src); // todo transparente

            const content = Math.max(maxX - minX + 1, maxY - minY + 1);
            // Si el margen ya es pequeño, no merece la pena tocarlo
            if (content >= Math.max(w, h) * 0.86) return resolve(src);

            const side = Math.ceil(content * (1 + MARGIN * 2));
            const out = document.createElement("canvas");
            out.width = out.height = side;
            const octx = out.getContext("2d");
            if (!octx) return resolve(src);
            // Centrado en un cuadrado: los logos no siempre son simétricos
            const cx = (minX + maxX + 1) / 2;
            const cy = (minY + maxY + 1) / 2;
            octx.drawImage(canvas, cx - side / 2, cy - side / 2, side, side, 0, 0, side, side);
            resolve(out.toDataURL("image/png"));
        };
        img.onerror = () => resolve(src);
        img.src = src;
    });
}

/** Icono sin el margen sobrante; mientras se calcula devuelve el original */
export function useTrimmedIcon(src: string | null) {
    const [result, setResult] = useState<{ src: string; trimmed: string } | null>(null);

    useEffect(() => {
        if (!src || cache.has(src)) return;
        let alive = true;
        void trim(src).then((trimmed) => {
            cache.set(src, trimmed);
            if (alive) setResult({ src, trimmed });
        });
        return () => {
            alive = false;
        };
    }, [src]);

    if (!src) return null;
    return cache.get(src) ?? (result?.src === src ? result.trimmed : src);
}
