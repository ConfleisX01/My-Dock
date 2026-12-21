// Iconos de los botones del teléfono: una selección de Lucide con palabras en español para buscar.
// La misma lista con la que la PC le da los dibujos al teléfono (src-tauri/src/deck.rs); sale de
// scripts/deck-icons.mjs
import iconSetText from "../../src-tauri/src/deck-icons.json?raw";

/** El dibujo de un icono: [etiqueta SVG, atributos][] (viewBox 0 0 24 24, de trazo) */
export type GlyphNode = [string, Record<string, string>][];

export interface DeckIconCategory {
    id: string;
    label: string;
    icons: string[];
}

interface IconSet {
    categories: DeckIconCategory[];
    icons: Record<string, { tags: string; node: GlyphNode }>;
}

const iconSet = JSON.parse(iconSetText) as IconSet;

export const DECK_ICON_CATEGORIES = iconSet.categories;

/** El dibujo de un icono de la lista, o null (no es un icono: un emoji o unas letras de antes) */
export const glyphNode = (name: string): GlyphNode | null => iconSet.icons[name]?.node ?? null;

/** Palabras con las que se encuentra un icono (para el título) */
export const glyphTags = (name: string) => iconSet.icons[name]?.tags ?? name;

const fold = (text: string) => text.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();

// Qué palabras tiene cada icono: su nombre (en inglés), las de la lista y su categoría
const searchable = DECK_ICON_CATEGORIES.flatMap((category) =>
    category.icons.map((name) => ({ name, words: fold(`${name.replace(/-/g, " ")} ${iconSet.icons[name]?.tags ?? ""} ${category.label}`) })),
);

/** Iconos que tienen todas las palabras buscadas; primero los que empiezan por la primera */
export function searchIcons(query: string): string[] {
    const words = fold(query).split(/\s+/).filter(Boolean);
    if (words.length === 0) return [];
    const found = searchable.filter((icon) => words.every((word) => icon.words.includes(word)));
    const first = words[0];
    const starts = (icon: { words: string }) => icon.words.split(" ").some((w) => w.startsWith(first));
    return [...found.filter(starts), ...found.filter((icon) => !starts(icon))].map((icon) => icon.name);
}
