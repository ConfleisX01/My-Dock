import type { SearchPlacement } from "@/components/search/SearchPanel";
import type { DeskLayout, DeskRect } from "@/types/desk";

// Dónde sale el buscador en la ventana del escritorio (DeskSearch): pegado a la barra de tareas

/** Entre la barra y el buscador (píxeles CSS) */
const GAP = 12;

/** El borde de la ventana en el que va la barra de tareas: el que toca su franja */
export function edgeOf(bar: DeskRect, width: number, height: number): SearchPlacement["edge"] {
    const near = (a: number, b: number) => Math.abs(a - b) < 2;
    if (bar.width >= bar.height) return near(bar.y, 0) && !near(bar.y + bar.height, height) ? "top" : "bottom";
    return near(bar.x, 0) && !near(bar.x + bar.width, width) ? "left" : "right";
}

/** Lo que reservan las barras en ese borde (la de Windows o las del dock) */
function inset(edge: SearchPlacement["edge"], work: DeskRect, width: number, height: number) {
    if (edge === "bottom") return height - (work.y + work.height);
    if (edge === "top") return work.y;
    if (edge === "left") return work.x;
    return width - (work.x + work.width);
}

/**
 * Pegado a la barra de tareas, como el de Windows: a su lado hacia dentro y centrado a lo largo.
 * Sin barra del dock en este monitor, encima de la de Windows (lo que reserva el área de trabajo).
 * `bar`: el grosor de la barra si se ve siempre (si no reserva su franja, no sale en el área de trabajo)
 */
export function placeSearch(layout: DeskLayout, width: number, height: number, bar: number): SearchPlacement {
    const work = layout.work ?? { x: 0, y: 0, width, height };
    const edge = layout.taskbar ? edgeOf(layout.taskbar, width, height) : "bottom";
    const offset = Math.max(0, inset(edge, work, width, height), layout.taskbar ? bar : 0) + GAP;
    const across = edge === "bottom" || edge === "top";
    // Lo que queda en el otro sentido, sin lo que reserva el borde de enfrente
    const opposite = across ? (edge === "bottom" ? work.y : height - (work.y + work.height)) : edge === "left" ? width - (work.x + work.width) : work.x;
    const room = (across ? height : width) - offset - Math.max(0, opposite);
    return { edge, offset, room };
}
