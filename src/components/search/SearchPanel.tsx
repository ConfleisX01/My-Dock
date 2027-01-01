import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, MotionConfig } from "motion/react";
import * as motion from "motion/react-client";
import { SearchField, Tabs } from "@heroui/react";
import type { Key, KeyboardEvent as AriaKeyboardEvent } from "react-aria-components";
import { useOpenWindows } from "@/hooks/useOpenWindows";
import { useSearchState } from "@/hooks/useSearchState";
import { luminance } from "@/lib/color";
import { holdFocus, settle } from "@/lib/focus";
import { calendarCommands, clipCommands, clockCommands, dockActions, productivityCommands } from "@/lib/palette/commands";
import { arrange, nextTab, optionId, TABS, type SearchTab } from "@/lib/search/arrange";
import { cancelPendingIcons } from "@/lib/search/icons";
import { askDock, failed, failureText, needsDock, reportToDock, showSearchFailure } from "@/lib/search/remote";
import {
    appResults, dockResult, fileFromPath, fileResults, gameResults, knownApps, programFromPath, programResults, quickResults, specialResults,
    webResults,
    windowResults,
    windowsResults,
    type ActionKeys,
    type ResultAction,
    type SearchResult,
} from "@/lib/search/results";
import { shortcutKeys } from "@/lib/shortcuts";
import { fold } from "@/lib/text";
import { useAppsStore } from "@/stores/apps.store";
import { useClipboardStore } from "@/stores/clipboard.store";
import { useHueStore } from "@/stores/hue.store";
import { usePaletteStore } from "@/stores/palette.store";
import { useSettingsStore } from "@/stores/settings.store";
import { useThemeStore } from "@/stores/theme.store";
import type { InstalledApp } from "@/types/apps";
import type { Game } from "@/types/games";
import type { SearchHits, SearchState } from "@/types/search";
import { SearchList } from "./SearchList";
import { Keys, SearchPreview } from "./SearchPreview";

// Espera tras la última tecla antes de preguntar al índice (las apps y ajustes no esperan)
const DEBOUNCE_MS = 60;

// Sin texto: qué sugerir en cada pestaña mientras hay poco historial
const SUGGESTED: Partial<Record<SearchTab, string[]>> = {
    all: ["timer:pomodoro", "sys:display", "pill:clipboard", "sys:sound", "pill:system"],
    sys: ["sys:display", "sys:sound", "sys:bluetooth", "sys:network-wifi", "sys:windowsupdate", "cmd:lock"],
    dock: ["timer:pomodoro", "pill:clipboard", "pill:system", "settings:appearance", "dnd:1 h"],
};

// Abrir, apagar… cierran el buscador; copiar y fijar no (se ve aquí que se hizo)
const STAYS: ActionKeys[] = ["ctrl+c", "ctrl+p"];

/**
 * Dónde sale: en el dock, arriba y centrado, con lo de detrás oscurecido (sin `placement`); en la
 * ventana del escritorio, pegado a la barra de tareas como el de Windows: a `offset` píxeles del
 * borde `edge` de la ventana, sin oscurecer nada (los clics fuera van a las apps y lo cierran)
 */
export interface SearchPlacement {
    edge: "bottom" | "top" | "left" | "right";
    offset: number;
    /** Lo que queda libre de la ventana en el otro sentido (para que no se salga) */
    room: number;
}

/**
 * Buscador del dock (la tecla Windows, Win+S, el botón Buscar de la barra o su atajo): apps,
 * archivos y carpetas del índice propio, ajustes y comandos de Windows, lo del dock, cuentas y la
 * web. Mientras está abierto retiene el foco del teclado; se cierra al hacer clic en otra app.
 * `remote`: en la ventana del escritorio, lo que lleva el dock se lo pide a él (lib/search/remote)
 */
export function SearchPanel({ placement, remote = false }: { placement?: SearchPlacement; remote?: boolean }) {
    const isOpen = usePaletteStore((s) => s.isOpen);
    const close = usePaletteStore((s) => s.close);

    // Foco: lo retiene mientras está abierto; al cerrarse lo devuelve (salvo que otra cosa lo
    // retenga, p. ej. la píldora que se acaba de abrir desde aquí)
    useEffect(() => {
        if (!isOpen) return;
        holdFocus("palette", true);
        return () => {
            holdFocus("palette", false);
            settle();
            cancelPendingIcons();
        };
    }, [isOpen]);

    return (
        <MotionConfig reducedMotion="user">
            <AnimatePresence>
                {isOpen &&
                    (placement ? (
                        // Sin fondo: lo de alrededor sigue siendo de la barra y de las apps
                        <div key="search" data-island-exclude className={`pointer-events-none absolute inset-0 z-950 flex ${PLACED[placement.edge]}`} style={{ [PADDING[placement.edge]]: placement.offset }}>
                            <Search onClose={close} placement={placement} remote={remote} />
                        </div>
                    ) : (
                        <div key="search" data-island-exclude className="absolute inset-0 z-950 flex justify-center pt-[12vh]">
                            <motion.div
                                data-interactive
                                aria-hidden
                                onClick={close}
                                initial={{ opacity: 0 }}
                                animate={{ opacity: 1 }}
                                exit={{ opacity: 0 }}
                                transition={{ duration: 0.12 }}
                                className="absolute inset-0 bg-black/25"
                            />
                            <Search onClose={close} remote={remote} />
                        </div>
                    ))}
            </AnimatePresence>
        </MotionConfig>
    );
}

// Pegado a la barra: centrado a lo largo de su borde
const PLACED: Record<SearchPlacement["edge"], string> = {
    bottom: "items-end justify-center",
    top: "items-start justify-center",
    left: "items-center justify-start",
    right: "items-center justify-end",
};
const PADDING = { bottom: "paddingBottom", top: "paddingTop", left: "paddingLeft", right: "paddingRight" } as const;
// De dónde llega: de la barra hacia fuera
const FROM: Record<SearchPlacement["edge"], { x?: number; y?: number }> = { bottom: { y: 14 }, top: { y: -10 }, left: { x: -14 }, right: { x: 14 } };

/** Su tamaño: el de siempre, sin salirse de lo que queda libre */
function panelSize(placement: SearchPlacement | undefined) {
    if (!placement) return { width: "min(760px, calc(100vw - 32px))", height: "min(600px, calc(88vh - 24px))" };
    const across = placement.edge === "bottom" || placement.edge === "top";
    return across
        ? { width: "min(760px, calc(100vw - 32px))", height: `${Math.max(320, Math.min(600, placement.room - 24))}px` }
        : { width: `${Math.max(420, Math.min(760, placement.room - 24))}px`, height: "min(600px, calc(100vh - 48px))" };
}

function statusText(state: SearchState | null) {
    if (!state) return null;
    const { files, scanning } = state.status;
    if (scanning && files === 0) return "Índice propio · preparando…";
    return `Índice propio · ${files.toLocaleString("es-MX")} archivos · ${scanning ? "actualizando…" : "al día"}`;
}

function flashText(result: SearchResult, action: ResultAction) {
    if (action.id === "pin") return "Fijada en el Dock";
    if (action.id === "unpin") return "Quitada del Dock";
    if (result.kind === "window") return "Título copiado";
    if (result.kind === "file") return "Ruta copiada";
    if (result.kind === "sys") return "Enlace copiado";
    return "Copiado";
}

/** Qué teclas son (null: ninguna de las de las acciones) */
function keysOf(e: AriaKeyboardEvent): ActionKeys | null {
    if (e.metaKey || e.shiftKey) return null;
    const key = e.key.toLowerCase();
    if (key === "enter") return e.ctrlKey ? (e.altKey ? null : "ctrl+enter") : e.altKey ? "alt+enter" : "enter";
    if (e.ctrlKey && !e.altKey && key === "p") return "ctrl+p";
    if (e.ctrlKey && !e.altKey && key === "c") return "ctrl+c";
    return null;
}

// Qué hace Ctrl+Enter con lo elegido, para el pie
const CTRL_HINT: Record<string, string> = { admin: "como administrador", openwith: "abrir con…", calculator: "en la Calculadora" };

function Search({ onClose, placement, remote }: { onClose: () => void; placement?: SearchPlacement; remote: boolean }) {
    const [query, setQuery] = useState("");
    const [tab, setTab] = useState<SearchTab>("all");
    const [picked, setPicked] = useState<string | null>(null); // elegido con las flechas o el puntero
    const [confirming, setConfirming] = useState<string | null>(null); // «id:acción» que espera otra pulsación
    const [flash, setFlash] = useState<string | null>(null);
    const [installed, setInstalled] = useState<InstalledApp[]>([]);
    const [games, setGames] = useState<Game[]>([]);
    const [hits, setHits] = useState<{ query: string; hits: SearchHits } | null>(null);
    const [state] = useSearchState();
    const pinned = useAppsStore((s) => s.pinned);
    const recent = usePaletteStore((s) => s.recent);
    const used = usePaletteStore((s) => s.used);
    const paletteKeys = useSettingsStore((s) => s.shortcuts.palette);
    const light = useThemeStore((s) => luminance(s.pill.text) <= 0.4);
    const input = useRef<HTMLInputElement>(null);

    // Lo que tarda: apps instaladas (Rust las guarda 10 min) y juegos. El índice se pone al día si
    // ya tiene un rato
    useEffect(() => {
        let alive = true;
        void window.dockApi?.listApps().then((r) => alive && r.ok && setInstalled(r.apps)).catch(() => {});
        void window.dockApi?.getGames().then((g) => alive && setGames(g)).catch(() => {});
        window.dockApi?.search?.refresh(false);
        const frame = requestAnimationFrame(() => input.current?.focus());
        return () => {
            alive = false;
            cancelAnimationFrame(frame);
        };
    }, []);

    // Clic en otra app (o Alt+Tab): se cierra, como el de Windows. Lo primero, al abrirse, se ignora
    useEffect(() => {
        const openedAt = performance.now();
        const onBlur = () => performance.now() - openedAt > 300 && onClose();
        window.addEventListener("blur", onBlur);
        return () => window.removeEventListener("blur", onBlur);
    }, [onClose]);

    useEffect(() => {
        if (!flash) return;
        const timer = setTimeout(() => setFlash(null), 1800);
        return () => clearTimeout(timer);
    }, [flash]);

    // Archivos y programas del índice, un momento después de la última tecla (y otra vez cuando
    // termina de recorrerse una carpeta o un disco: así sale lo que acaba de aparecer)
    const trimmed = query.trim();
    const indexedAt = state?.status.updatedAt;
    useEffect(() => {
        const api = window.dockApi?.search;
        if (!api || !trimmed) return;
        let alive = true;
        const timer = setTimeout(() => {
            void api
                .query(trimmed)
                .then((result) => alive && result && setHits({ query: trimmed, hits: result }))
                .catch(() => {});
        }, DEBOUNCE_MS);
        return () => {
            alive = false;
            clearTimeout(timer);
        };
    }, [trimmed, indexedAt]);

    // Lo del dock y Windows se lee al abrir (depende del estado: temporizador, No molestar...); lo
    // copiado, también cuando llega (en la ventana del escritorio se pide al abrir: DeskSearch)
    const [commands] = useState(() => [...dockActions(), ...productivityCommands(), ...calendarCommands(), ...clockCommands()].map(dockResult));
    const clips = useClipboardStore((s) => s.items);
    const dock = useMemo(() => [...commands, ...(clips.length ? clipCommands().map(dockResult) : [])], [commands, clips]);
    const [windows] = useState(windowsResults);
    const known = useMemo(() => knownApps(installed, pinned), [installed, pinned]);
    const apps = useMemo(() => appResults(installed, pinned), [installed, pinned]);
    // Las ventanas abiertas, al momento: mientras el buscador está abierto, el helper avisa de cada cambio
    const openWindows = useOpenWindows();
    const open = useMemo(() => windowResults(openWindows, pinned), [openWindows, pinned]);
    const local = useMemo(() => [...open, ...apps, ...gameResults(games), ...windows, ...dock], [open, apps, games, windows, dock]);

    const indexed = useMemo(() => {
        if (!hits || !trimmed) return { files: [], programs: [] };
        const files = fileResults(hits.hits.files, known);
        const programs = programResults(hits.hits.programs, known);
        if (hits.query === trimmed) return { files, programs };
        // Mientras llega lo nuevo: lo anterior que sigue casando (al seguir escribiendo, se afina)
        const words = fold(trimmed).split(/\s+/);
        const still = (r: SearchResult) => words.every((w) => fold(r.title).includes(w));
        return { files: files.filter(still), programs: programs.filter(still) };
    }, [hits, trimmed, known]);

    // Lo usado hace poco que no está en esta sesión: archivos y programas, por su ruta
    const folders = state?.folders;
    const resolve = useCallback(
        (id: string) => (id.startsWith("file:") ? fileFromPath(id.slice(5), folders) : id.startsWith("program:") ? programFromPath(id.slice(8)) : undefined),
        [folders]
    );

    const special = useMemo(() => specialResults(query), [query]);
    const web = useMemo(() => webResults(query), [query]);
    // Acciones rápidas: el foco Hue, al momento (se conecta o cambia mientras el buscador está abierto)
    const hueStatus = useHueStore((s) => s.status);
    const huePower = useHueStore((s) => s.state?.power ?? null);
    const hueBrightness = useHueStore((s) => s.state?.brightness ?? null);
    const hueName = useHueStore((s) => s.state?.name ?? null);
    const quick = useMemo(
        () => (window.dockApi?.hue ? quickResults({ status: hueStatus, power: huePower, brightness: hueBrightness, name: hueName }) : []),
        [hueStatus, huePower, hueBrightness, hueName]
    );
    const arranged = useMemo(
        () => arrange({ query, tab, local, files: indexed.files, programs: indexed.programs, special, web, recent, suggested: SUGGESTED, resolve, quick }),
        [query, tab, local, indexed, special, web, recent, resolve, quick]
    );

    // Apps fijadas en el Dock, como en el inicio de Windows (sin texto, en Todo y Apps)
    const pinnedApps = useMemo(() => {
        if (trimmed || (tab !== "all" && tab !== "app")) return [];
        const byId = new Map(apps.map((r) => [r.id.toLowerCase(), r]));
        return pinned.map((p) => byId.get(`app:${p.target}`.toLowerCase())).filter((r): r is SearchResult => !!r);
    }, [apps, pinned, trimmed, tab]);

    // Cada búsqueda o filtro nuevo empieza por el primero (el mejor resultado)
    const [lastKey, setLastKey] = useState(`${tab}\n${trimmed}`);
    if (lastKey !== `${tab}\n${trimmed}`) {
        setLastKey(`${tab}\n${trimmed}`);
        setPicked(null);
        setConfirming(null);
    }
    const { flat } = arranged;
    const found = picked ? flat.findIndex((r) => r.id === picked) : -1;
    const index = found >= 0 ? found : 0;
    const current: SearchResult | undefined = flat[index];

    const move = (step: 1 | -1) => {
        if (flat.length === 0) return;
        setPicked(flat[(index + step + flat.length) % flat.length].id);
        setConfirming(null);
    };

    const run = (result: SearchResult, action: ResultAction | undefined = result.actions()[0]) => {
        if (!action) return;
        const key = `${result.id}:${action.id}`;
        // Apagar y reiniciar: la primera pulsación solo pregunta
        if (action.confirm && confirming !== key) {
            setPicked(result.id);
            setConfirming(key);
            return;
        }
        // Una ventana no se recuerda: al cerrarla, deja de existir
        if (result.kind !== "web" && result.kind !== "calc" && result.kind !== "window") used(result.id);
        // Primero la acción (si abre una píldora, retiene ella el foco); después se cierra. Lo que
        // lleva el dock, desde la ventana del escritorio lo hace el dock (y él avisa si sale mal)
        const inDock = remote && needsDock(result, action);
        let outcome: unknown;
        try {
            outcome = inDock ? askDock(result, action, query) : action.run();
        } catch {
            outcome = false;
        }
        if (STAYS.includes(action.keys)) {
            setConfirming(null);
            setFlash(flashText(result, action));
        } else {
            onClose();
        }
        if (inDock) return;
        const report = () => (remote ? reportToDock : showSearchFailure)(failureText(result, action));
        void Promise.resolve(outcome).then((value) => failed(value) && report(), report);
    };

    const onKeyDown = (e: AriaKeyboardEvent) => {
        if (e.nativeEvent.isComposing) return e.continuePropagation();
        switch (e.key) {
            case "ArrowDown":
            case "ArrowUp":
                e.preventDefault();
                move(e.key === "ArrowDown" ? 1 : -1);
                return;
            case "Tab":
                // Tab cambia de filtro sin salir del campo
                e.preventDefault();
                setTab((t) => nextTab(t, e.shiftKey ? -1 : 1));
                return;
            case "Escape":
                // Con texto, SearchField ya lo borró; sin texto, se cierra
                if (!query) {
                    e.preventDefault();
                    onClose();
                }
                return;
        }
        const keys = keysOf(e);
        if (!keys) return e.continuePropagation();
        if (keys === "ctrl+p") e.preventDefault(); // nunca el diálogo de imprimir
        // Ctrl+C con texto seleccionado en el campo copia ese texto
        const field = input.current;
        if (keys === "ctrl+c" && field && field.selectionStart !== field.selectionEnd) return e.continuePropagation();
        const action = current?.actions().find((a) => a.keys === keys);
        if (!current || !action) return;
        e.preventDefault();
        run(current, action);
    };

    const onTab = (key: Key) => {
        setTab(key as SearchTab);
        requestAnimationFrame(() => input.current?.focus()); // el clic en la pestaña se llevó el foco
    };

    const ctrlAction = current?.actions().find((a) => a.keys === "ctrl+enter");
    const ctrlHint = ctrlAction ? CTRL_HINT[ctrlAction.id] ?? ctrlAction.label.toLowerCase() : null;
    const shortcut = state?.winKey ? ["Win"] : paletteKeys ? shortcutKeys(paletteKeys) : null;
    const status = statusText(state);
    const empty = emptyText(trimmed, tab, flat.length, pinnedApps.length);

    return (
        <motion.div
            data-interactive
            role="dialog"
            aria-modal
            aria-label="Buscador"
            initial={{ opacity: 0, ...(placement ? FROM[placement.edge] : { y: -8 }), scale: 0.97 }}
            animate={{ opacity: 1, x: 0, y: 0, scale: 1 }}
            exit={{ opacity: 0, ...(placement ? FROM[placement.edge] : { y: -6 }), scale: 0.98, transition: { duration: 0.11, ease: "easeIn" } }}
            transition={{ type: "spring", duration: 0.26, bounce: 0.12 }}
            style={panelSize(placement)}
            // Debajo, el fondo opaco de Configuración (sale del tema): la ventana del dock no puede
            // desenfocar lo que hay detrás y, con un tema transparente como Cristal, el texto quedaría
            // encima de lo que haya en la pantalla (al 95 % aún se adivinaba el de una ventana clara)
            className="pill-scope pointer-events-auto rounded-[18px] bg-(--panel-bg) text-pill-fg shadow-[0_30px_80px_rgb(0_0_0/0.5)]"
        >
            {/* Encima, la superficie del tema, la de las píldoras y los menús de la barra: su color,
                degradado, borde y cristal */}
            <div className="pill-surface frost-panel relative flex size-full flex-col overflow-hidden rounded-[18px] border border-(--pill-border) shadow-[inset_0_1px_0_rgb(255_255_255/0.06)]">
                <div className="flex h-14.5 shrink-0 items-center gap-3 border-b border-pill-fg/8 pl-4.5 pr-4">
                    <SearchField aria-label="Buscar" value={query} onChange={setQuery} onKeyDown={onKeyDown} fullWidth className="min-w-0 flex-1">
                        <SearchField.Group className="h-14 gap-0 overflow-visible rounded-none border-0 bg-transparent shadow-none hover:bg-transparent focus-within:ring-0 data-[focus-within=true]:ring-0">
                            <SearchField.SearchIcon className="size-4.5 shrink-0 text-pill-fg/55" />
                            <SearchField.Input
                                ref={input}
                                placeholder="Busca apps, archivos, ajustes… o escribe una cuenta"
                                role="combobox"
                                aria-expanded
                                aria-controls="search-results"
                                aria-autocomplete="list"
                                aria-activedescendant={current ? optionId(index) : undefined}
                                className="min-w-0 flex-1 py-0 ps-3 pe-2 text-[17px] text-pill-fg placeholder:text-pill-fg/50 sm:text-[17px]"
                            />
                            {query && <SearchField.ClearButton className="size-6.5 shrink-0 rounded-full bg-pill-fg/8 text-pill-fg/70" />}
                        </SearchField.Group>
                    </SearchField>
                    {shortcut && <Keys keys={shortcut} />}
                </div>

                <div className="flex shrink-0 items-center gap-1 border-b border-pill-fg/6 px-3 py-2">
                    <Tabs selectedKey={tab} onSelectionChange={onTab} className="gap-0">
                        <Tabs.List aria-label="Filtros" className="w-auto min-w-0 gap-1 p-0">
                            {TABS.map((t) => (
                                <Tabs.Tab
                                    key={t.id}
                                    id={t.id}
                                    className="h-7.5 w-auto gap-1.5 rounded-full px-3 text-[13px] font-medium text-pill-fg/70 data-[selected=true]:text-pill-fg"
                                >
                                    {t.label}
                                    {trimmed && <span className="text-[11px] tabular-nums text-pill-fg/55">{arranged.counts[t.id]}</span>}
                                    <Tabs.Indicator className="rounded-full bg-pill-fg/11 shadow-none" />
                                </Tabs.Tab>
                            ))}
                        </Tabs.List>
                    </Tabs>
                    <span className="ml-auto text-[11px] text-pill-fg/50">Tab cambia de filtro</span>
                </div>

                <div className="flex min-h-0 flex-1">
                    <SearchList
                        groups={arranged.groups}
                        selectedId={current?.id}
                        pinned={pinnedApps}
                        light={light}
                        empty={empty}
                        onHover={(r) => {
                            setPicked(r.id);
                            setConfirming(null);
                        }}
                        onRun={(r) => run(r)}
                    />
                    {current ? (
                        <SearchPreview result={current} confirming={confirming} light={light} onAction={(action) => run(current, action)} />
                    ) : (
                        <div className="flex-1" />
                    )}
                </div>

                <div className="flex h-9.5 shrink-0 items-center gap-3.5 border-t border-pill-fg/8 px-4 text-[11px] text-pill-fg/55">
                    <span>↑ ↓ moverse</span>
                    <span>↵ abrir</span>
                    {ctrlHint && <span>Ctrl ↵ {ctrlHint}</span>}
                    <span>Esc {query ? "borrar" : "cerrar"}</span>
                    <AnimatePresence mode="wait" initial={false}>
                        <motion.span
                            key={flash ?? "status"}
                            initial={{ opacity: 0, y: 3 }}
                            animate={{ opacity: 1, y: 0 }}
                            exit={{ opacity: 0, y: -3 }}
                            transition={{ duration: 0.12 }}
                            className={flash ? "ml-auto text-pill-accent" : "ml-auto"}
                        >
                            {flash ?? status}
                        </motion.span>
                    </AnimatePresence>
                </div>
            </div>
        </motion.div>
    );
}

function emptyText(query: string, tab: SearchTab, results: number, pinned: number): string | null {
    if (results > 0) return null;
    if (query) return "Nada en este filtro. Prueba en «Todo».";
    if (tab === "file") return "Escribe al menos dos letras para buscar en tus carpetas.";
    if (tab === "web") return "Escribe algo para buscarlo en la web.";
    return pinned > 0 ? null : "Escribe para buscar apps, archivos y ajustes.";
}
