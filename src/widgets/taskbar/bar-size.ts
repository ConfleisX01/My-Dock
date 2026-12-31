import type { AppBarShape, AppBarSize } from "@/types/apps";

/**
 * Lado de cada hueco de la barra de apps (sin lupa), como los del dock de Ubuntu: la barra casi no
 * tiene relleno, el icono ocupa el 72 % del hueco y debajo, dentro, van los puntos de las abiertas.
 * Los iconos se ven del mismo tamaño que cuando ocupaban el 78 % de 38, 46 y 56
 */
export const SIZES: Record<AppBarSize, number> = { sm: 42, md: 50, lg: 60 };

// Relleno (p-0.5) y borde de la barra, y su separación del borde de la pantalla (pb-2)
const BAR_CHROME = 2 * 2 + 2;
const EDGE_GAP = 8;

/** Radio de las esquinas de la barra flotante (px): poco redondeada, como la del dock de Ubuntu */
export const barRadius = (size: AppBarSize) => Math.round(SIZES[size] * 0.12 + 1);

/** Grosor de la barra sin lupa (lo que la barra de tareas reserva para que no la tapen). En notch
 * va pegada al borde: sin separación ni borde por ese lado */
export const barThickness = (size: AppBarSize, shape: AppBarShape = "floating") =>
    shape === "notch" ? SIZES[size] + BAR_CHROME - 1 : SIZES[size] + BAR_CHROME + EDGE_GAP;
