import type { AppBarSize } from "@/types/apps";

/** Lado de cada icono de la barra de apps (sin lupa) */
export const SIZES: Record<AppBarSize, number> = { sm: 38, md: 46, lg: 56 };

// Relleno (p-2) y borde de la barra, y su separación del borde de la pantalla (p-3)
const BAR_CHROME = 2 * 8 + 2;
const EDGE_GAP = 12;

/** Grosor de la barra sin lupa (lo que la barra de tareas reserva para que no la tapen) */
export const barThickness = (size: AppBarSize) => SIZES[size] + BAR_CHROME + EDGE_GAP;
