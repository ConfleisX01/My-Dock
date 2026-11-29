import { fold } from "@/lib/text";

/**
 * Puntuación de un texto para la búsqueda (null = no coincide). Exacto > empieza por >
 * empieza una palabra > contiene > letras en orden con saltos ("nmol" -> "No molestar").
 * `query` ya debe venir normalizada con fold().
 */
export function matchScore(text: string, query: string): number | null {
    if (!query) return 0;
    const t = fold(text);
    if (t === query) return 100;
    if (t.startsWith(query)) return 85;
    const at = t.indexOf(query);
    if (at >= 0) return /[\s\-_./:(]/.test(t[at - 1]) ? 70 : 50;

    // Letras en orden: menos saltos (y que empiecen palabra) puntúan más
    let from = 0;
    let gaps = 0;
    let starts = 0;
    for (const ch of query) {
        if (ch === " ") continue;
        const found = t.indexOf(ch, from);
        if (found < 0) return null;
        gaps += found - from;
        if (found === 0 || /[\s\-_./:(]/.test(t[found - 1])) starts++;
        from = found + 1;
    }
    return Math.max(5, Math.min(40, 32 - gaps + starts * 4));
}

/** La mejor puntuación entre el título y sus palabras clave */
export function bestScore(texts: string[], query: string) {
    let best: number | null = null;
    for (const text of texts) {
        const score = matchScore(text, query);
        if (score !== null && (best === null || score > best)) best = score;
    }
    return best;
}
