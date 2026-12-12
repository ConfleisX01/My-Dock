import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { AnimatePresence } from "motion/react";
import * as motion from "motion/react-client";
import { CornerDownLeft, Search } from "lucide-react";
import { holdFocus, settle } from "@/lib/focus";
import { calculate, formatResult } from "@/lib/palette/calc";
import {
    appCommands, calcCommand, calendarCommands, clipCommands, clockCommands, dockActions, gameCommands, KIND_LABEL, productivityCommands, webCommand,
    type CommandKind,
    type PaletteCommand,
} from "@/lib/palette/commands";
import { bestScore } from "@/lib/palette/match";
import { fold } from "@/lib/text";
import { useAppsStore } from "@/stores/apps.store";
import { usePaletteStore } from "@/stores/palette.store";
import type { InstalledApp } from "@/types/apps";
import type { Game } from "@/types/games";

const MAX_RESULTS = 40;
const MAX_EMPTY = 8; // sin escribir: lo usado hace poco y algunas sugerencias

// Desempate entre resultados igual de buenos: lo que más se busca suele ser una app
const KIND_WEIGHT: Record<CommandKind, number> = { app: 6, pill: 5, action: 4, game: 3, event: 3, note: 2, setting: 2, clip: 1, calc: 0, web: 0 };

// Sugerencias sin escribir nada (si no hay suficiente historial de uso)
const SUGGESTED = ["timer:pomodoro", "pill:clipboard", "pill:system", "settings:appearance", "dnd:1 h"];

/**
 * Paleta de comandos (Ctrl+Alt+Espacio): busca apps, juegos, acciones y ajustes del dock, lo
 * copiado y calcula. Mientras está abierta retiene el foco del teclado.
 */
export function CommandPalette() {
    const isOpen = usePaletteStore((s) => s.isOpen);
    const close = usePaletteStore((s) => s.close);

    // Foco: lo retiene mientras está abierta; al cerrarse lo devuelve (salvo que otra cosa lo
    // retenga, p. ej. la píldora que se acaba de abrir desde aquí)
    useEffect(() => {
        if (!isOpen) return;
        holdFocus("palette", true);
        return () => {
            holdFocus("palette", false);
            settle();
        };
    }, [isOpen]);

    return (
        <AnimatePresence>
            {isOpen && (
                <div key="palette" data-island-exclude className="absolute inset-0 z-950 flex justify-center pt-[12vh]">
                    <motion.div
                        data-interactive
                        aria-hidden
                        onClick={close}
                        initial={{ opacity: 0 }}
                        animate={{ opacity: 1 }}
                        exit={{ opacity: 0 }}
                        transition={{ duration: 0.15 }}
                        className="absolute inset-0 bg-black/30"
                    />
                    <Palette onClose={close} />
                </div>
            )}
        </AnimatePresence>
    );
}

function Palette({ onClose }: { onClose: () => void }) {
    const [query, setQuery] = useState("");
    const [selected, setSelected] = useState(0);
    const [installed, setInstalled] = useState<InstalledApp[]>([]);
    const [games, setGames] = useState<Game[]>([]);
    const pinned = useAppsStore((s) => s.pinned);
    const recent = usePaletteStore((s) => s.recent);
    const used = usePaletteStore((s) => s.used);
    const input = useRef<HTMLInputElement>(null);
    const list = useRef<HTMLUListElement>(null);

    // Datos que tardan: apps instaladas (el proceso principal las guarda 10 min) y juegos
    useEffect(() => {
        let alive = true;
        void window.dockApi?.listApps().then((r) => alive && r.ok && setInstalled(r.apps)).catch(() => {});
        void window.dockApi?.getGames().then((g) => alive && setGames(g)).catch(() => {});
        const frame = requestAnimationFrame(() => input.current?.focus());
        return () => {
            alive = false;
            cancelAnimationFrame(frame);
        };
    }, []);

    // Acciones y portapapeles se leen al abrir (dependen del estado: temporizador, No molestar...)
    const [actions] = useState(() => [...dockActions(), ...productivityCommands(), ...calendarCommands(), ...clockCommands()]);
    const [clips] = useState(clipCommands);
    const apps = useMemo(() => appCommands(installed, pinned), [installed, pinned]);
    const gameItems = useMemo(() => gameCommands(games), [games]);

    const results = useMemo(() => {
        const q = fold(query.trim());
        const all = [...apps, ...actions, ...gameItems, ...clips];

        if (!q) {
            const byId = new Map(all.map((c) => [c.id, c]));
            const ids = [...recent, ...SUGGESTED.filter((id) => !recent.includes(id))];
            return ids.map((id) => byId.get(id)).filter((c): c is PaletteCommand => !!c).slice(0, MAX_EMPTY);
        }

        const scored = all
            .map((command) => {
                const score = bestScore([command.title, ...(command.keywords ?? [])], q);
                if (score === null) return null;
                const recency = recent.indexOf(command.id);
                // Lo usado hace poco sube (más cuanto más reciente)
                const boost = recency >= 0 ? 12 - recency : 0;
                return { command, rank: score + boost + KIND_WEIGHT[command.kind] };
            })
            .filter((r): r is { command: PaletteCommand; rank: number } => r !== null)
            .sort((a, b) => b.rank - a.rank)
            .slice(0, MAX_RESULTS)
            .map((r) => r.command);

        // La cuenta va primero; la web, siempre al final
        const value = calculate(query);
        return [
            ...(value !== null ? [calcCommand(query, formatResult(value))] : []),
            ...scored,
            webCommand(query),
        ];
    }, [query, apps, actions, gameItems, clips, recent]);

    // Cada búsqueda nueva empieza por el primer resultado
    const [lastQuery, setLastQuery] = useState(query);
    if (lastQuery !== query) {
        setLastQuery(query);
        setSelected(0);
    }

    // El seleccionado siempre a la vista
    useEffect(() => {
        list.current?.querySelector<HTMLElement>(`[data-index="${selected}"]`)?.scrollIntoView({ block: "nearest" });
    }, [selected]);

    const run = (command: PaletteCommand) => {
        used(command.id);
        // Primero el comando (si abre una píldora, retiene él el foco); después se cierra la paleta
        void Promise.resolve(command.run()).catch(() => {});
        onClose();
    };

    const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
        if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            const step = e.key === "ArrowDown" ? 1 : -1;
            setSelected((i) => (results.length ? (i + step + results.length) % results.length : 0));
        } else if (e.key === "Enter") {
            e.preventDefault();
            const command = results[selected];
            if (command) run(command);
        } else if (e.key === "Escape") {
            e.preventDefault();
            e.stopPropagation(); // no cierra además el modo teclado ni otra cosa abierta
            onClose();
        }
    };

    const active = results[selected];

    return (
        <motion.div
            data-interactive
            role="dialog"
            aria-modal
            aria-label="Paleta de comandos"
            initial={{ opacity: 0, scale: 0.96, y: -8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.97, y: -6, transition: { duration: 0.12 } }}
            transition={{ type: "spring", duration: 0.3, bounce: 0.15 }}
            className="pill-scope relative flex h-fit max-h-[70vh] w-[560px] flex-col overflow-hidden rounded-2xl border border-pill-fg/10 bg-(--panel-bg) text-pill-fg shadow-2xl shadow-black/50"
        >
            <div className="flex items-center gap-3 border-b border-pill-fg/10 px-4">
                <Search className="size-4 shrink-0 text-pill-fg/45" />
                <input
                    ref={input}
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    onKeyDown={onKeyDown}
                    placeholder="Buscar apps, juegos y acciones… o escribe una cuenta"
                    aria-label="Buscar"
                    role="combobox"
                    aria-expanded
                    aria-controls="palette-results"
                    aria-activedescendant={active ? `palette-${selected}` : undefined}
                    className="h-13 min-w-0 flex-1 bg-transparent text-[15px] outline-none placeholder:text-pill-fg/35"
                />
                <kbd className="rounded-md border border-pill-fg/15 px-1.5 py-0.5 text-[10px] text-pill-fg/45">Esc</kbd>
            </div>

            {results.length === 0 ? (
                <p className="px-4 py-8 text-center text-sm text-pill-fg/45">Escribe para buscar</p>
            ) : (
                <ul
                    ref={list}
                    id="palette-results"
                    role="listbox"
                    aria-label="Resultados"
                    className="min-h-0 overflow-y-auto p-1.5 [scrollbar-width:thin] [scrollbar-color:color-mix(in_srgb,var(--pill-fg)_20%,transparent)_transparent]"
                >
                    {!query.trim() && <li className="px-2.5 pb-1 pt-1.5 text-[10px] uppercase tracking-wide text-pill-fg/40">Usado hace poco y sugerencias</li>}
                    {results.map((command, index) => (
                        <ResultRow
                            key={command.id}
                            command={command}
                            index={index}
                            selected={index === selected}
                            onHover={() => setSelected(index)}
                            onRun={() => run(command)}
                        />
                    ))}
                </ul>
            )}

            <div className="flex items-center gap-3 border-t border-pill-fg/10 px-4 py-2 text-[10px] text-pill-fg/40">
                <span>↑ ↓ moverse</span>
                <span>Enter ejecutar</span>
                <span className="ml-auto">Esc cerrar</span>
            </div>
        </motion.div>
    );
}

function ResultRow({ command, index, selected, onHover, onRun }: {
    command: PaletteCommand;
    index: number;
    selected: boolean;
    onHover: () => void;
    onRun: () => void;
}) {
    const Icon = command.icon;
    return (
        <li
            id={`palette-${index}`}
            data-index={index}
            role="option"
            aria-selected={selected}
            onPointerMove={onHover}
            onClick={onRun}
            className={`flex cursor-pointer items-center gap-3 rounded-xl px-2.5 py-2 ${selected ? "bg-pill-accent/15" : ""}`}
        >
            <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-pill-fg/5">
                {command.image ? (
                    <img src={command.image} alt="" draggable={false} className="size-6 object-contain" />
                ) : Icon ? (
                    <Icon className={`size-4 ${selected ? "text-pill-accent" : "text-pill-fg/65"}`} />
                ) : null}
            </span>
            <div className="min-w-0 flex-1 leading-tight">
                <p className={`truncate text-sm ${command.kind === "calc" ? "font-semibold tabular-nums" : ""}`}>{command.title}</p>
                {command.subtitle && <p className="truncate text-[11px] text-pill-fg/45">{command.subtitle}</p>}
            </div>
            <span className="shrink-0 text-[10px] text-pill-fg/40">{KIND_LABEL[command.kind]}</span>
            {selected && <CornerDownLeft className="size-3.5 shrink-0 text-pill-fg/45" />}
        </li>
    );
}
