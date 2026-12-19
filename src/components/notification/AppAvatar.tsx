import { createElement } from "react";
import * as motion from "motion/react-client";
import { fallbackIcon } from "./accent";

// Icono de la app de origen: el logo real que da Windows o, si no hay, un icono sobre su color
export function AppAvatar({ icon, source, accent, size = 40, pop = false }: {
    icon?: string;
    source?: string;
    accent: string;
    size?: number;
    pop?: boolean; // entrada con rebote, para el aviso que acaba de llegar
}) {
    const style = { width: size, height: size, borderRadius: size * 0.3 };

    const content = icon ? (
        // Margen en px: un padding en % se calcula sobre el ancho del contenedor, no del icono (en
        // una tarjeta de 300 px daba 45 px por lado y el logo se quedaba sin sitio)
        <span className="flex shrink-0 items-center justify-center bg-current/10" style={{ ...style, padding: Math.round(size * 0.15) }}>
            <img src={icon} alt="" className="size-full object-contain" draggable={false} />
        </span>
    ) : (
        <span
            className="flex shrink-0 items-center justify-center text-white"
            style={{ ...style, background: `linear-gradient(135deg, ${accent}, color-mix(in srgb, ${accent} 55%, black))` }}
        >
            {/* Icono de lucide elegido por la app (una referencia fija, no un componente nuevo) */}
            {createElement(fallbackIcon(source), { style: { width: size * 0.5, height: size * 0.5 } })}
        </span>
    );

    if (!pop) return content;

    return (
        <motion.span
            className="shrink-0"
            initial={{ scale: 0.3, rotate: -25, opacity: 0 }}
            animate={{ scale: 1, rotate: 0, opacity: 1 }}
            transition={{ type: "spring", duration: 0.6, bounce: 0.5, delay: 0.1 }}
        >
            {content}
        </motion.span>
    );
}
