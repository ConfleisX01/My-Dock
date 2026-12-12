// Utilidades de color compartidas por el tema y los colores extraídos de imágenes

const toHex = (n: number) => Math.round(Math.min(255, Math.max(0, n))).toString(16).padStart(2, "0");

export const rgbToHex = (r: number, g: number, b: number) => `#${toHex(r)}${toHex(g)}${toHex(b)}`;

/** "#rrggbb" (o "rrggbb") -> { r, g, b } de 0 a 255 */
export function hexToRgb(hex: string) {
    const n = parseInt(hex.replace("#", "").padEnd(6, "0").slice(0, 6), 16);
    return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
}

/** r, g y b de 0 a 255 -> h en grados, s y l de 0 a 1 */
export function rgbToHsl(r: number, g: number, b: number) {
    r /= 255; g /= 255; b /= 255;
    const max = Math.max(r, g, b), min = Math.min(r, g, b);
    const l = (max + min) / 2;
    if (max === min) return { h: 0, s: 0, l };
    const d = max - min;
    const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    const h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    return { h: h * 60, s, l };
}

export function hexToHsl(hex: string) {
    const { r, g, b } = hexToRgb(hex);
    return rgbToHsl(r, g, b);
}

/** h en grados, s y l de 0 a 1 */
export function hslToHex(h: number, s: number, l: number) {
    const a = s * Math.min(l, 1 - l);
    const f = (n: number) => {
        const k = (n + h / 30) % 12;
        return 255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)));
    };
    return rgbToHex(f(0), f(8), f(4));
}

// Luminancia relativa (WCAG) de un color #rrggbb
export function luminance(hex: string) {
    const { r, g, b } = hexToRgb(hex);
    const channel = (c: number) => {
        const v = c / 255;
        return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    };
    return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

/** Texto legible sobre `hex`: negro o blanco, el que más contraste tenga */
export const onColor = (hex: string) => (luminance(hex) > 0.179 ? "#000000" : "#ffffff");

/** Mezcla `amount` (0-1) de `a` con el resto de `b`, ambos #rrggbb */
export function mixHex(a: string, b: string, amount: number) {
    const x = hexToRgb(a), y = hexToRgb(b);
    const mix = (p: number, q: number) => p * amount + q * (1 - amount);
    return rgbToHex(mix(x.r, y.r), mix(x.g, y.g), mix(x.b, y.b));
}
