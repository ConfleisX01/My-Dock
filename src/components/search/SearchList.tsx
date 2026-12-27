import { useEffect, useRef } from "react";
import * as motion from "motion/react-client";
import { cn } from "cn";
import GlassIcons, { type GlassIconsItem } from "@/components/react-bits/GlassIcons";
import { useImageColors } from "@/components/notification/accent";
import { mixHex } from "@/lib/color";
import { optionId, type ResultGroup } from "@/lib/search/arrange";
import type { SearchResult } from "@/lib/search/results";
import { Keys } from "./SearchPreview";
import { ResultTile } from "./ResultIcon";

// El resaltado de la fila elegida se desliza a la nueva: rápido y casi sin rebote
const SELECTION = { type: "spring", duration: 0.22, bounce: 0.1 } as const;

const GROUP_TITLE = "mb-1 ml-2.5 mt-1.5 text-[11px] font-semibold uppercase tracking-[0.04em] text-pill-fg/55";

/** Lista de resultados: apps fijadas (sin texto), grupos y filas. Las flechas se llevan en SearchPanel */
export function SearchList({ groups, selectedId, pinned, light, empty, onHover, onRun }: {
    groups: ResultGroup[];
    selectedId: string | undefined;
    /** Apps fijadas en el Dock (sin texto, en Todo y Apps) */
    pinned: SearchResult[];
    light: boolean;
    /** Lo que se lee si no hay nada */
    empty: string | null;
    onHover: (result: SearchResult) => void;
    onRun: (result: SearchResult) => void;
}) {
    const scroller = useRef<HTMLDivElement>(null);

    // La fila elegida siempre a la vista (al moverse con las flechas)
    useEffect(() => {
        scroller.current?.querySelector<HTMLElement>("[data-selected]")?.scrollIntoView({ block: "nearest" });
    }, [selectedId]);

    let index = 0;
    return (
        <motion.div
            ref={scroller}
            layoutScroll
            className="relative w-[430px] shrink-0 overflow-y-auto border-r border-pill-fg/6 px-2 pb-2.5 pt-1.5 [scrollbar-width:thin] [scrollbar-color:color-mix(in_srgb,var(--pill-fg)_18%,transparent)_transparent]"
        >
            {pinned.length > 0 && <PinnedApps apps={pinned} light={light} onRun={onRun} />}

            <div id="search-results" role="listbox" aria-label="Resultados">
                {groups.map((group) => (
                    <div key={group.id} role="group" aria-labelledby={`search-group-${group.id}`} className="pt-1.5">
                        <motion.p
                            id={`search-group-${group.id}`}
                            initial={{ opacity: 0 }}
                            animate={{ opacity: 1 }}
                            transition={{ duration: 0.14 }}
                            className={GROUP_TITLE}
                        >
                            {group.title}
                        </motion.p>
                        {group.items.map((result) => {
                            const at = index++;
                            return (
                                <ResultRow
                                    key={result.id}
                                    result={result}
                                    index={at}
                                    selected={result.id === selectedId}
                                    onHover={onHover}
                                    onRun={onRun}
                                />
                            );
                        })}
                    </div>
                ))}
            </div>

            {empty && (
                <motion.p initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.14 }} className="mx-4 my-10 text-center text-[13px] text-pill-fg/55">
                    {empty}
                </motion.p>
            )}
        </motion.div>
    );
}

function ResultRow({ result, index, selected, onHover, onRun }: {
    result: SearchResult;
    index: number;
    selected: boolean;
    onHover: (result: SearchResult) => void;
    onRun: (result: SearchResult) => void;
}) {
    return (
        <motion.div
            id={optionId(index)}
            role="option"
            aria-selected={selected}
            data-selected={selected || undefined}
            // El foco se queda en el campo de búsqueda
            onMouseDown={(e) => e.preventDefault()}
            onPointerMove={() => !selected && onHover(result)}
            onClick={() => onRun(result)}
            initial={{ opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            // En cascada al aparecer, pero corta: las de abajo no esperan
            transition={{ duration: 0.14, ease: "easeOut", delay: Math.min(index, 8) * 0.012 }}
            className="relative isolate flex cursor-pointer items-center gap-3 rounded-xl px-2.5 py-1.75"
        >
            {selected && <motion.span layoutId="search-selection" transition={SELECTION} className="absolute inset-0 -z-10 rounded-xl bg-pill-accent/16" />}
            <ResultTile result={result} selected={selected} />
            <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className={cn("truncate text-sm text-pill-fg", result.big ? "font-bold tabular-nums" : "font-medium")}>{result.title}</span>
                {result.subtitle && <span className="truncate text-[11px] text-pill-fg/55">{result.subtitle}</span>}
            </span>
            <span className="shrink-0 text-[11px] text-pill-fg/55">{result.label}</span>
            {selected && <Keys keys={["↵"]} className="text-pill-fg/65" />}
        </motion.div>
    );
}

// Placa de color tras el cristal: el color del icono con algo de luz arriba y sombra abajo
const plate = (hex: string) => `linear-gradient(135deg, ${mixHex("#ffffff", hex, 0.25)}, ${mixHex("#000000", hex, 0.3)})`;

// Nombres cortos bajo el icono: sin el fabricante delante
const VENDOR = /^(microsoft|google|adobe|mozilla|jetbrains|autodesk|apple)\s+/i;

const COLUMNS = 6;
const TILE = 40;

/** Las apps fijadas del Dock, en cristal (GlassIcons de React Bits) */
function PinnedApps({ apps, light, onRun }: { apps: SearchResult[]; light: boolean; onRun: (result: SearchResult) => void }) {
    const shown = apps.slice(0, COLUMNS);
    const colors = useImageColors(shown.map((r) => r.image));
    const items: GlassIconsItem[] = shown.map((result, i) => {
        const Icon = result.icon;
        return {
            id: result.id,
            label: result.title.replace(VENDOR, ""),
            color: plate(colors[i] ?? "#3a3a44"),
            onClick: () => onRun(result),
            icon: result.image ? <img src={result.image} alt="" draggable={false} className="size-[22px] max-w-none object-contain" /> : <Icon />,
        };
    });

    return (
        <section aria-labelledby="search-pinned" className="px-2 pb-1.5 pt-2.5">
            <p id="search-pinned" className="mb-3 ml-1 text-[11px] font-semibold uppercase tracking-[0.04em] text-pill-fg/55">
                Apps fijadas
            </p>
            <div className="pb-6" onMouseDown={(e) => e.preventDefault()}>
                <GlassIcons
                    items={items}
                    size={TILE}
                    gap={30}
                    columns={COLUMNS}
                    tilt={15}
                    hover="lift"
                    labels="always"
                    theme={light ? "light" : "dark"}
                    // Nombres más pequeños que los de React Bits, recortados al ancho de su columna y
                    // con el color de texto del tema (React Bits solo tiene claro y oscuro)
                    className="[&_[data-glass-icon]>span:last-child]:max-w-16 [&_[data-glass-icon]>span:last-child]:truncate [&_[data-glass-icon]>span:last-child]:text-[11px] [&_[data-glass-icon]>span:last-child]:text-pill-fg/80"
                />
            </div>
        </section>
    );
}
