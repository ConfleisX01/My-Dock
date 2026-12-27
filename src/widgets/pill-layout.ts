// Distribución de las píldoras de la barra superior: qué zona ocupa cada una, en qué orden y si
// se muestra. Sin componentes a propósito: el store de ajustes lo importa y registry.ts (que sí
// importa las píldoras) depende de él, no al revés.

export type PillZone = "left" | "right";

export interface PillLayoutItem {
    id: string;
    zone: PillZone;
    visible: boolean;
}

/** Siempre visible (dentro de la barra de apps, o arriba si la ocultas); sí se puede mover. */
export const LOCKED_PILLS = new Set(["settings"]);

/** Orden de fábrica, por zona. */
export const DEFAULT_PILL_LAYOUT: readonly PillLayoutItem[] = [
    { id: "clock", zone: "left", visible: true },
    { id: "calendar", zone: "left", visible: true },
    { id: "weather", zone: "left", visible: true },
    { id: "system", zone: "left", visible: true },
    // Solo aparece con el micrófono o la cámara en uso; la primera de la derecha, cerca del centro
    { id: "privacy", zone: "right", visible: true },
    { id: "player", zone: "right", visible: true },
    // Luz Hue por Bluetooth: solo aparece mientras el foco está conectado
    { id: "hue", zone: "right", visible: true },
    // Tus paquetes (desde el correo): solo aparece mientras algo va en camino
    { id: "packages", zone: "right", visible: true },
    // Lo gastado este mes (src/lib/expenses.ts): solo aparece si hay movimientos
    { id: "expenses", zone: "right", visible: true },
    { id: "launcher", zone: "right", visible: true },
    { id: "productivity", zone: "right", visible: true },
    { id: "clipboard", zone: "right", visible: true },
    { id: "notifications", zone: "right", visible: true },
    { id: "settings", zone: "right", visible: true },
];

const isZone = (z: unknown): z is PillZone => z === "left" || z === "right";

/**
 * Distribución guardada → distribución válida: conserva el orden guardado, descarta las píldoras
 * que ya no existen (y las repetidas) y añade al final de su zona las nuevas que aún no estaban.
 */
export function normalizePillLayout(saved: unknown): PillLayoutItem[] {
    const defaults = new Map(DEFAULT_PILL_LAYOUT.map((p) => [p.id, p]));
    const seen = new Set<string>();
    const out: PillLayoutItem[] = [];

    for (const raw of Array.isArray(saved) ? saved : []) {
        const item = raw as Partial<PillLayoutItem> | null;
        const base = typeof item?.id === "string" ? defaults.get(item.id) : undefined;
        if (!base || seen.has(base.id)) continue;
        seen.add(base.id);
        out.push({
            id: base.id,
            zone: isZone(item!.zone) ? item!.zone : base.zone,
            visible: LOCKED_PILLS.has(base.id) || typeof item!.visible !== "boolean" ? true : item!.visible,
        });
    }

    for (const base of DEFAULT_PILL_LAYOUT) if (!seen.has(base.id)) out.push({ ...base });
    return out;
}

/** Mueve la píldora una posición dentro de su zona (el resto no cambia de sitio). */
export function movePillInLayout(layout: PillLayoutItem[], id: string, dir: -1 | 1): PillLayoutItem[] {
    const item = layout.find((p) => p.id === id);
    if (!item) return layout;
    const zone = layout.filter((p) => p.zone === item.zone);
    const target = zone[zone.indexOf(item) + dir];
    if (!target) return layout;
    const next = [...layout];
    const a = next.indexOf(item);
    const b = next.indexOf(target);
    [next[a], next[b]] = [next[b], next[a]];
    return next;
}

/**
 * Cambia la píldora de zona: pasa al final de la nueva (el orden de la lista es el de cada zona,
 * así que se coloca tras la última píldora de esa zona).
 */
export function setPillZone(layout: PillLayoutItem[], id: string, zone: PillZone): PillLayoutItem[] {
    const item = layout.find((p) => p.id === id);
    if (!item || item.zone === zone) return layout;
    const rest = layout.filter((p) => p.id !== id);
    let at = rest.length;
    for (let i = rest.length - 1; i >= 0; i--) if (rest[i].zone === zone) { at = i + 1; break; }
    return [...rest.slice(0, at), { ...item, zone }, ...rest.slice(at)];
}

/**
 * Coloca la píldora junto a otra (antes o después), en la zona de esa otra; sin `targetId`, al final
 * de `zone`. Es lo que hace soltar una píldora al arrastrarla en Configuración › Píldoras.
 */
export function placePillInLayout(
    layout: PillLayoutItem[],
    id: string,
    zone: PillZone,
    targetId: string | null,
    position: "before" | "after" = "after",
): PillLayoutItem[] {
    const item = layout.find((p) => p.id === id);
    if (!item || item.id === targetId) return layout;
    const rest = layout.filter((p) => p.id !== id);
    const target = targetId ? rest.findIndex((p) => p.id === targetId) : -1;
    let at: number;
    if (target >= 0) {
        at = position === "before" ? target : target + 1;
        zone = rest[target].zone;
    } else {
        at = rest.length;
        for (let i = rest.length - 1; i >= 0; i--) if (rest[i].zone === zone) { at = i + 1; break; }
    }
    return [...rest.slice(0, at), { ...item, zone }, ...rest.slice(at)];
}
