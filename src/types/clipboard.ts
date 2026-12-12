/** Elemento del historial del portapapeles (electron/clipboard.cjs) */
export interface ClipItem {
    id: string;
    kind: "text" | "image";
    text?: string;
    thumb?: string; // miniatura (data URL) de una imagen
    width?: number; // tamaño original de la imagen
    height?: number;
    at: number; // ms
    pinned: boolean;
}
