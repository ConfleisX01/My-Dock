import { useMemo, useState } from "react";
import { ClipboardPeek } from "./peeks";
import { AnimatePresence } from "motion/react";
import * as motion from "motion/react-client";
import { Check, ClipboardList, Copy, Pin, PinOff, Search, Trash2, X } from "lucide-react";
import { Button } from "@heroui/react";
import { PillContainer } from "@/components/PillContainer";
import { TimeAgo } from "@/components/TimeAgo";
import { useFlash } from "@/hooks/useFlash";
import { fold, pasteClip } from "@/lib/clipboard";
import { useClipboardStore } from "@/stores/clipboard.store";
import { useSettingsStore } from "@/stores/settings.store";
import type { ClipItem } from "@/types/clipboard";

const api = () => window.dockApi?.clipboard;

const iconButton = "size-6 min-w-0 rounded-full text-pill-fg/45 hover:bg-pill-fg/10 hover:text-pill-fg";

function ClipRow({ item }: { item: ClipItem }) {
    const [copied, flashCopied] = useFlash(1200);
    const name = item.kind === "text" ? (item.text ?? "").slice(0, 80) : `Imagen de ${item.width}×${item.height}`;

    const copy = async () => {
        if (await api()?.copy(item.id)) flashCopied();
    };

    return (
        <motion.li
            layout
            initial={{ opacity: 0, y: -6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, x: 24, transition: { duration: 0.15 } }}
            className="group relative rounded-xl bg-pill-fg/5 transition-colors hover:bg-pill-fg/10"
        >
            {/* Toda la fila pega; las acciones van aparte (no se anidan botones) */}
            <button
                type="button"
                onClick={() => void pasteClip(item.id)}
                aria-label={`Pegar: ${name}`}
                title="Pegar en la app que estabas usando"
                className="flex w-full flex-col gap-1 rounded-xl p-2.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-pill-accent/60"
            >
                {item.kind === "text" ? (
                    <p className="line-clamp-3 whitespace-pre-wrap break-words text-xs leading-snug">{item.text}</p>
                ) : (
                    <img src={item.thumb} alt="" draggable={false} className="max-h-24 max-w-full rounded-lg object-contain ring-1 ring-pill-fg/10" />
                )}
                <span className="flex items-center gap-1.5 text-[10px] tabular-nums text-pill-fg/40">
                    {item.pinned && <Pin className="size-2.5 text-pill-accent" fill="currentColor" />}
                    <TimeAgo at={item.at} />
                    {item.kind === "image" && ` · ${item.width}×${item.height}`}
                    {item.kind === "text" && (item.text?.length ?? 0) > 200 && ` · ${item.text!.length} caracteres`}
                </span>
            </button>

            {/* Flotan sobre el texto (con fondo propio) solo al pasar el puntero: el texto usa todo el ancho */}
            <div className="pill-surface absolute right-1.5 top-1.5 flex gap-0.5 rounded-full border border-(--pill-border) p-0.5 opacity-0 shadow-md shadow-black/30 backdrop-blur-md transition-opacity focus-within:opacity-100 group-hover:opacity-100">
                <Button
                    isIconOnly
                    variant="ghost"
                    size="sm"
                    aria-label={item.pinned ? "Desfijar" : "Fijar (no se borra al vaciar)"}
                    onPress={() => api()?.pin(item.id, !item.pinned)}
                    className={iconButton}
                >
                    {item.pinned ? <PinOff className="size-3.5" /> : <Pin className="size-3.5" />}
                </Button>
                <Button isIconOnly variant="ghost" size="sm" aria-label="Copiar sin pegar" onPress={() => void copy()} className={iconButton}>
                    {copied ? <Check className="size-3.5 text-pill-accent" /> : <Copy className="size-3.5" />}
                </Button>
                <Button isIconOnly variant="ghost" size="sm" aria-label="Quitar del historial" onPress={() => api()?.remove(item.id)} className={`${iconButton} hover:text-red-400`}>
                    <X className="size-3.5" />
                </Button>
            </div>
        </motion.li>
    );
}

function ClipboardPanel() {
    const items = useClipboardStore((s) => s.items);
    const [query, setQuery] = useState("");

    const shown = useMemo(() => {
        const q = fold(query.trim());
        const matches = q ? items.filter((i) => i.kind === "text" && fold(i.text ?? "").includes(q)) : items;
        // Fijados arriba; dentro de cada grupo, el más reciente primero (ya viene así)
        return [...matches.filter((i) => i.pinned), ...matches.filter((i) => !i.pinned)];
    }, [items, query]);

    const unpinned = items.filter((i) => !i.pinned).length;

    return (
        // Evita que los clics dentro de la lista cierren la píldora
        <div className="flex w-80 cursor-default flex-col gap-2" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between px-1">
                <h3 className="text-sm font-semibold">Portapapeles</h3>
                {unpinned > 0 && (
                    <Button
                        variant="ghost"
                        size="sm"
                        onPress={() => api()?.clear()}
                        className="h-6 gap-1 px-2 text-xs font-normal text-pill-fg/60 hover:bg-pill-fg/10 hover:text-pill-fg"
                    >
                        <Trash2 className="size-3" />
                        Vaciar
                    </Button>
                )}
            </div>

            {items.length > 3 && (
                <label className="flex items-center gap-2 rounded-xl bg-pill-fg/5 px-2.5 py-1.5 focus-within:bg-pill-fg/10">
                    <Search className="size-3.5 shrink-0 text-pill-fg/45" />
                    <input
                        value={query}
                        onChange={(e) => setQuery(e.target.value)}
                        placeholder="Buscar en lo copiado…"
                        aria-label="Buscar en el historial del portapapeles"
                        className="min-w-0 flex-1 bg-transparent text-xs outline-none placeholder:text-pill-fg/35"
                    />
                </label>
            )}

            {items.length === 0 ? (
                <div className="flex flex-col items-center gap-1 py-6 text-center">
                    <ClipboardList className="size-6 text-pill-fg/30" />
                    <p className="text-sm text-pill-fg/50">Copia algo y aparecerá aquí</p>
                    <p className="max-w-60 text-[10px] text-pill-fg/35">
                        Solo se guarda mientras el dock está abierto, y nunca lo que copian los gestores de contraseñas
                    </p>
                </div>
            ) : shown.length === 0 ? (
                <p className="py-6 text-center text-xs text-pill-fg/45">Nada coincide con “{query.trim()}”</p>
            ) : (
                <ul className="flex max-h-96 flex-col gap-1.5 overflow-y-auto pr-1 [scrollbar-width:thin] [scrollbar-color:color-mix(in_srgb,var(--pill-fg)_20%,transparent)_transparent]">
                    <AnimatePresence initial={false}>
                        {shown.map((item) => (
                            <ClipRow key={item.id} item={item} />
                        ))}
                    </AnimatePresence>
                </ul>
            )}

            {items.length > 0 && <p className="px-1 text-[10px] text-pill-fg/35">Clic para pegar en la app que estabas usando</p>}
        </div>
    );
}

/** Historial del portapapeles; desactivado en Configuración › Portapapeles no se muestra ni se guarda nada. */
export function ClipboardWidget() {
    const enabled = useSettingsStore((s) => s.pills.clipboard);
    const count = useClipboardStore((s) => s.items.length);
    if (!enabled) return null;

    return (
        <PillContainer
            id="clipboard"
            settingsSection="clipboard"
            peek={<ClipboardPeek />}
            circular
            label={`Portapapeles${count ? `, ${count} ${count === 1 ? "elemento" : "elementos"}` : ""}`}
            collapsed={<ClipboardList className="w-5" />}
            compact={<ClipboardList className="w-5" />}
            expanded={<ClipboardPanel />}
        />
    );
}
