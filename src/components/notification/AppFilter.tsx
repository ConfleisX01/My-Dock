import { createElement, type ReactNode } from "react";
import { Bell } from "lucide-react";
import GlassIcons, { type GlassIconsItem } from "@/components/react-bits/GlassIcons";
import { luminance, mixHex } from "@/lib/color";
import { useNotificationMetaStore } from "@/stores/notification-meta.store";
import { useThemeStore } from "@/stores/theme.store";
import type { DockNotification } from "@/types/notification";
import { accentOf, fallbackIcon, useImageColors } from "./accent";

/** Avisos de una app, del más reciente al más antiguo (la clave es appKey) */
export type AppGroup = [key: string, items: DockNotification[]];

// Medidas fijas de la fila: 6 iconos por fila en el ancho de la lista y como mucho 2 filas
const TILE = 40;
const GAP = 12;
const COLUMNS = 6;
const MAX_TILES = COLUMNS * 2; // "Todas" + 11 apps; las demás siguen en "Todas"
// El contenido de cada icono vive en un hueco centrado del 40 % (ver GLYPH en GlassIcons), que es
// el que sirve de referencia para colocar el contador y la marca de seleccionado
const INSET = TILE * 0.3;

// Placa de color que asoma tras el cristal: el acento con algo de luz arriba y sombra abajo
const plate = (hex: string) => `linear-gradient(135deg, ${mixHex("#ffffff", hex, 0.25)}, ${mixHex("#000000", hex, 0.3)})`;

function TileContent({ icon, count, selected }: { icon: ReactNode; count: number; selected: boolean }) {
    return (
        <>
            {icon}
            <span
                className="absolute flex h-3.5 min-w-3.5 items-center justify-center rounded-full bg-black/60 px-1 text-[9px] font-semibold tabular-nums leading-none text-white"
                style={{ top: -INSET - 5, right: -INSET - 5 }}
            >
                {count > 99 ? "99+" : count}
            </span>
            {selected && (
                <span className="absolute left-1/2 size-1 -translate-x-1/2 rounded-full bg-pill-fg" style={{ bottom: -INSET - 7 }} />
            )}
        </>
    );
}

/**
 * Fila de iconos de cristal (GlassIcons de React Bits) con las apps que tienen avisos: elegir una
 * deja en la lista solo los suyos; "Todas" vuelve a la lista completa.
 */
export function AppFilter({ groups, selected, onSelect }: {
    groups: AppGroup[];
    selected: string | null;
    onSelect: (key: string | null) => void;
}) {
    const icons = useNotificationMetaStore((s) => s.icons);
    const pill = useThemeStore((s) => s.pill);
    const shown = groups.slice(0, MAX_TILES - 1);
    const srcs = shown.map(([, items]) => (items[0].appId ? icons[items[0].appId] : undefined));
    const colors = useImageColors(srcs);
    const total = groups.reduce((sum, [, items]) => sum + items.length, 0);

    const items: GlassIconsItem[] = [
        {
            id: "all",
            label: `Todas (${total})`,
            color: plate(pill.accent),
            pressed: selected === null,
            onClick: () => onSelect(null),
            icon: <TileContent icon={<Bell />} count={total} selected={selected === null} />,
        },
        ...shown.map(([key, items], i): GlassIconsItem => {
            const latest = items[0];
            const src = srcs[i];
            const name = latest.source ?? "Sistema";
            return {
                id: key,
                label: `${name} (${items.length})`,
                color: plate(accentOf(latest, colors[i])),
                pressed: selected === key,
                onClick: () => onSelect(selected === key ? null : key),
                icon: (
                    <TileContent
                        count={items.length}
                        selected={selected === key}
                        icon={
                            src ? (
                                // Más grande que el hueco del glifo: un logo a 16 px se pierde
                                <img src={src} alt="" draggable={false} className="size-[22px] max-w-none object-contain" />
                            ) : (
                                createElement(fallbackIcon(latest.source))
                            )
                        }
                    />
                ),
            };
        }),
    ];

    return (
        // Margen para la placa inclinada, el contador y la marca, que salen del icono
        <div className="px-1 pb-3 pt-3" role="group" aria-label="Filtrar por app">
            <GlassIcons
                items={items}
                size={TILE}
                gap={GAP}
                columns={COLUMNS}
                tilt={15}
                hover="lift"
                labels="none"
                theme={luminance(pill.text) <= 0.4 ? "light" : "dark"}
            />
        </div>
    );
}
