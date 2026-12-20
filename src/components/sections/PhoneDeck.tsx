import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import {
    AppWindow, ChevronLeft, ChevronRight, Columns3, File, FolderOpen, Globe, Keyboard, LayoutGrid, LoaderCircle, MessageSquareText, Music,
    Play, Plus, Search, Sparkles, Trash2, X, type LucideIcon,
} from "lucide-react";
import { Button } from "@heroui/react";
import { useAppsStore } from "@/stores/apps.store";
import type { InstalledApp } from "@/types/apps";
import type { DeckAction, DeckActionType, DeckButton, DeckDockFunction, DeckDraft, DeckMedia, DeckState } from "@/types/deck";
import { Segmented, SettingsGroup, SettingsRow, SettingsSwitch } from "./SettingsControls";

// Botones del teléfono, como un Stream Deck (src-tauri/src/deck.rs): la botonera y el editor de
// cada botón. Lo que hace cada uno se guarda en la PC; el teléfono solo dice cuál se pulsó

const COLUMNS = [3, 4, 5, 6].map((value) => ({ value, label: String(value) }));

const COLORS = ["", "#ef4444", "#f97316", "#eab308", "#22c55e", "#06b6d4", "#3b82f6", "#8b5cf6", "#ec4899", "#64748b"];

const EMOJIS = ["🎬", "🎙️", "🔇", "🔴", "📸", "💬", "👋", "⏯️", "⏭️", "🔊", "💡", "🌙", "⏱️", "🔒", "🌐", "📁", "🎮", "⭐"];

const TYPES: { value: DeckActionType; label: string; icon: LucideIcon }[] = [
    { value: "keys", label: "Atajo", icon: Keyboard },
    { value: "media", label: "Multimedia", icon: Music },
    { value: "app", label: "App", icon: AppWindow },
    { value: "open", label: "Abrir", icon: Globe },
    { value: "text", label: "Texto", icon: MessageSquareText },
    { value: "dock", label: "Dock", icon: Sparkles },
];

const MEDIA: { value: DeckMedia; label: string; icon: string }[] = [
    { value: "play-pause", label: "Play/Pausa", icon: "⏯️" },
    { value: "previous", label: "Anterior", icon: "⏮️" },
    { value: "next", label: "Siguiente", icon: "⏭️" },
    { value: "volume-down", label: "Volumen −", icon: "🔉" },
    { value: "volume-up", label: "Volumen +", icon: "🔊" },
    { value: "mute", label: "Silencio", icon: "🔇" },
];

const DOCK: { value: DeckDockFunction; label: string; hint: string; icon: string }[] = [
    { value: "dnd", label: "No molestar", hint: "Activa o desactiva los avisos", icon: "🌙" },
    { value: "timer", label: "Temporizador", hint: "Empieza un pomodoro, o pausa y reanuda", icon: "⏱️" },
    { value: "toggle-dock", label: "Mostrar u ocultar el dock", hint: "Como en el icono de la bandeja", icon: "🙈" },
    { value: "light", label: "Luz Hue", hint: "Enciende o apaga el foco (si está conectado)", icon: "💡" },
    { value: "lock", label: "Bloquear la PC", hint: "Como Win+L", icon: "🔒" },
];

/** Acción vacía de cada tipo, para empezar */
const EMPTY: { [T in DeckActionType]: Extract<DeckAction, { type: T }> } = {
    keys: { type: "keys", keys: "" },
    media: { type: "media", command: "play-pause" },
    app: { type: "app", kind: "app", target: "", name: "" },
    open: { type: "open", target: "" },
    text: { type: "text", text: "", enter: false },
    dock: { type: "dock", function: "dnd" },
};

const NEW_BUTTON: DeckDraft = { label: "", icon: "", color: "", image: null, action: EMPTY.keys };

/** Para saber si hay cambios sin guardar: lo que se ve y lo que hace, sin depender del orden de las claves */
function fingerprint(button: DeckDraft) {
    const action = Object.fromEntries(Object.entries(button.action).sort(([a], [b]) => a.localeCompare(b)));
    return JSON.stringify([button.label, button.icon, button.color, button.image ?? null, action]);
}

/** Nombre e icono que se proponen para una acción (se ponen solos si no los has cambiado) */
function suggestion(action: DeckAction): { label: string; icon: string } {
    switch (action.type) {
        case "media": {
            const m = MEDIA.find((o) => o.value === action.command);
            return { label: m?.label ?? "", icon: m?.icon ?? "" };
        }
        case "dock": {
            const d = DOCK.find((o) => o.value === action.function);
            return { label: d?.label ?? "", icon: d?.icon ?? "" };
        }
        case "app":
            return { label: action.name.slice(0, 24), icon: "" };
        case "open":
            return { label: "", icon: /^https?:|^[^\\/:]+\.[a-z]/i.test(action.target) ? "🌐" : action.target ? "📁" : "" };
        case "text":
            return { label: "", icon: "💬" };
        case "keys":
            return { label: action.keys, icon: "⌨️" };
    }
}

// ---------------------------------------------------------------------------
// Teclas: grabar una combinación (cualquier tecla, con o sin modificadores)
// ---------------------------------------------------------------------------

const MODIFIERS = ["Ctrl", "Alt", "Shift", "Win"];

// Por su posición física (e.code), con los nombres que entiende src-tauri/src/keys.rs
function keyFromCode(code: string): string | null {
    if (/^Key[A-Z]$/.test(code)) return code.slice(3);
    if (/^Digit\d$/.test(code)) return code.slice(5);
    if (/^F([1-9]|1\d|2[0-4])$/.test(code)) return code;
    if (/^Numpad\d$/.test(code)) return "Num" + code.slice(6);
    const named: Record<string, string> = {
        Space: "Space", Enter: "Enter", NumpadEnter: "Enter", Tab: "Tab", Escape: "Escape", Backspace: "Backspace",
        Delete: "Delete", Insert: "Insert", Home: "Home", End: "End", PageUp: "PageUp", PageDown: "PageDown",
        ArrowUp: "Up", ArrowDown: "Down", ArrowLeft: "Left", ArrowRight: "Right", PrintScreen: "PrintScreen", Pause: "Pause",
        NumpadAdd: "NumAdd", NumpadSubtract: "NumSubtract", NumpadMultiply: "NumMultiply", NumpadDivide: "NumDivide", NumpadDecimal: "NumDecimal",
        MediaPlayPause: "PlayPause", MediaTrackNext: "NextTrack", MediaTrackPrevious: "PrevTrack", MediaStop: "MediaStop",
        AudioVolumeUp: "VolumeUp", AudioVolumeDown: "VolumeDown", AudioVolumeMute: "VolumeMute",
    };
    return named[code] ?? null;
}

/** La combinación de teclas: se escribe a mano o se graba pulsándola */
function KeysField({ value, onChange }: { value: string; onChange: (keys: string) => void }) {
    const [recording, setRecording] = useState(false);
    const [message, setMessage] = useState<string | null>(null);
    const input = useRef<HTMLInputElement>(null);

    // Mientras graba, los atajos globales del dock se sueltan para que la pulsación llegue aquí
    useEffect(() => {
        if (!recording) return;
        void window.dockApi?.suspendShortcuts?.(true);
        return () => void window.dockApi?.suspendShortcuts?.(false);
    }, [recording]);

    const stop = () => {
        setRecording(false);
        setMessage(null);
    };

    const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
        if (!recording) return;
        const plain = !e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey;
        if (plain && e.key === "Tab") return stop();
        e.preventDefault();
        e.stopPropagation(); // Escape no debe cerrar Configuración
        if (plain && e.key === "Escape") return stop();
        if (["Control", "Alt", "Shift", "Meta", "AltGraph"].includes(e.key)) return;
        const key = keyFromCode(e.code);
        if (!key) return setMessage("Esa tecla no se puede usar");
        onChange([e.ctrlKey && "Ctrl", e.altKey && "Alt", e.shiftKey && "Shift", e.metaKey && "Win", key].filter(Boolean).join("+"));
        stop();
    };

    // F13–F24: casi ningún teclado las tiene, así que no chocan con nada (perfectas para OBS)
    const setExtra = (key: string) => {
        const mods = value.split("+").filter((part) => MODIFIERS.includes(part));
        onChange([...mods, key].join("+"));
    };

    return (
        <div className="flex flex-col gap-2">
            <div className="flex items-center gap-2">
                <input
                    ref={input}
                    value={recording ? (message ?? "Pulsa la combinación…") : value}
                    readOnly={recording}
                    onChange={(e) => onChange(e.target.value)}
                    onKeyDown={onKeyDown}
                    onBlur={stop}
                    placeholder="Ej. Ctrl+Shift+M o F13"
                    spellCheck={false}
                    aria-label="Combinación de teclas"
                    className={`h-8 min-w-0 flex-1 rounded-lg px-2.5 text-xs outline-none transition-colors placeholder:text-pill-fg/30 ${
                        recording ? "animate-pulse bg-pill-accent/15 ring-1 ring-pill-accent" : "bg-pill-fg/5 focus:bg-pill-fg/10"
                    }`}
                />
                <Button
                    size="sm"
                    variant={recording ? "secondary" : "ghost"}
                    onPress={() => {
                        if (recording) return stop();
                        setRecording(true);
                        input.current?.focus(); // el campo es el que recibe las teclas
                    }}
                    className="h-8 px-3 text-xs"
                >
                    {recording ? "Cancelar" : "Grabar"}
                </Button>
            </div>
            <div className="flex flex-wrap items-center gap-1">
                <span className="mr-1 text-[10px] text-pill-fg/40">Teclas extra:</span>
                {Array.from({ length: 12 }, (_, i) => `F${13 + i}`).map((key) => (
                    <button
                        key={key}
                        type="button"
                        onClick={() => setExtra(key)}
                        className={`rounded-md px-1.5 py-0.5 text-[10px] tabular-nums transition-colors ${
                            value.split("+").includes(key) ? "bg-pill-accent/20 text-pill-fg" : "bg-pill-fg/5 text-pill-fg/55 hover:bg-pill-fg/10"
                        }`}
                    >
                        {key}
                    </button>
                ))}
            </div>
            <p className="text-[10px] leading-relaxed text-pill-fg/40">
                Llega a la ventana activa. F13–F24 no chocan con nada: para asignarlas en OBS o Discord, deja seleccionado el campo de su atajo y
                pulsa el botón en el teléfono.
            </p>
        </div>
    );
}

// ---------------------------------------------------------------------------
// App: las fijadas en la barra, las instaladas o un ejecutable
// ---------------------------------------------------------------------------

type AppChoice = { kind: "app" | "file"; target: string; name: string; icon: string | null };

function AppField({ action, image, onChoose }: {
    action: Extract<DeckAction, { type: "app" }>;
    image: string | null | undefined;
    onChoose: (choice: AppChoice) => void;
}) {
    const pinned = useAppsStore((s) => s.pinned);
    const [installed, setInstalled] = useState<InstalledApp[] | null>(null);
    const [query, setQuery] = useState("");
    const [picking, setPicking] = useState(!action.target);
    const api = window.dockApi;

    useEffect(() => {
        if (!picking || installed) return;
        let alive = true;
        void api?.listApps(false).then((result) => alive && setInstalled(result.ok ? result.apps : [])).catch(() => alive && setInstalled([]));
        return () => {
            alive = false;
        };
    }, [picking, installed, api]);

    const results = useMemo(() => {
        const q = query.trim().toLowerCase();
        const fromBar: AppChoice[] = pinned.map((p) => ({ kind: p.kind, target: p.target, name: p.name, icon: p.icon }));
        const all: AppChoice[] = (installed ?? []).map((a) => ({ kind: "app", target: a.id, name: a.name, icon: a.icon }));
        const seen = new Set<string>();
        return [...fromBar, ...all]
            .filter((a) => !seen.has(a.target.toLowerCase()) && seen.add(a.target.toLowerCase()))
            .filter((a) => !q || a.name.toLowerCase().includes(q))
            .slice(0, 8);
    }, [pinned, installed, query]);

    const choose = async (choice: AppChoice) => {
        setPicking(false);
        setQuery("");
        // El icono de la lista es pequeño: mejor uno nítido, si lo hay
        const crisp = choice.kind === "app" ? await api?.getAppIcon(choice.target).catch(() => null) : null;
        onChoose({ ...choice, icon: crisp || choice.icon });
    };

    const fromFile = async () => {
        const item = await api?.pickAppFile().catch(() => null);
        if (item) void choose({ kind: item.kind, target: item.target, name: item.name, icon: item.icon });
    };

    if (!picking && action.target) {
        return (
            <div className="flex items-center gap-2.5 rounded-lg bg-pill-fg/5 px-2.5 py-2">
                {image ? <img src={image} alt="" className="size-6 object-contain" /> : <AppWindow className="size-5 text-pill-fg/40" />}
                <span className="min-w-0 flex-1 truncate text-xs text-pill-fg/80">{action.name || action.target}</span>
                <Button size="sm" variant="ghost" onPress={() => setPicking(true)} className="h-7 px-2.5 text-xs">
                    Cambiar
                </Button>
            </div>
        );
    }

    return (
        <div className="flex flex-col gap-1.5">
            <label className="flex items-center gap-2 rounded-lg bg-pill-fg/5 px-2.5 py-2 focus-within:bg-pill-fg/10">
                <Search className="size-3.5 shrink-0 text-pill-fg/50" />
                <input
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Buscar entre las fijadas y las instaladas…"
                    className="min-w-0 flex-1 bg-transparent text-xs outline-none placeholder:text-pill-fg/30"
                />
            </label>
            <div className="flex flex-col">
                {!installed && pinned.length === 0 && (
                    <p className="flex items-center gap-2 px-2 py-2 text-[11px] text-pill-fg/40">
                        <LoaderCircle className="size-3.5 animate-spin" /> Leyendo las apps…
                    </p>
                )}
                {results.map((app) => (
                    <button
                        key={app.target}
                        type="button"
                        onClick={() => void choose(app)}
                        className="flex items-center gap-2.5 rounded-lg px-2 py-1.5 text-left text-xs text-pill-fg/80 hover:bg-pill-fg/5"
                    >
                        {app.icon ? <img src={app.icon} alt="" className="size-5 object-contain" /> : <AppWindow className="size-5 text-pill-fg/30" />}
                        <span className="truncate">{app.name}</span>
                    </button>
                ))}
            </div>
            <div className="flex justify-end gap-1">
                {action.target && (
                    <Button size="sm" variant="ghost" onPress={() => setPicking(false)} className="h-7 px-2.5 text-xs text-pill-fg/60">
                        Cancelar
                    </Button>
                )}
                <Button size="sm" variant="ghost" onPress={() => void fromFile()} className="h-7 gap-1.5 px-2.5 text-xs text-pill-fg/60 hover:text-pill-fg">
                    <File className="size-3.5" /> Otro programa…
                </Button>
            </div>
        </div>
    );
}

// ---------------------------------------------------------------------------
// La botonera (como se verá en el teléfono) y el editor
// ---------------------------------------------------------------------------

function Face({ button, size }: { button: DeckDraft; size: "sm" | "lg" }) {
    const big = size === "lg";
    return (
        <>
            {button.image ? (
                <img src={button.image} alt="" className={big ? "size-9 object-contain" : "size-[42%] object-contain"} draggable={false} />
            ) : button.icon ? (
                <span className={`leading-none ${big ? "text-3xl" : "text-[26px]"}`}>{button.icon}</span>
            ) : null}
            {button.label && (
                <span className={`max-w-full truncate px-1 font-medium text-pill-fg/90 ${big ? "text-[11px]" : "text-[10px]"}`}>{button.label}</span>
            )}
        </>
    );
}

const tileStyle = (color: string) =>
    color
        ? { background: `color-mix(in srgb, ${color} 32%, transparent)`, borderColor: `color-mix(in srgb, ${color} 60%, transparent)` }
        : undefined;

function DeckPreview({ state, selected, onSelect, onAdd }: {
    state: DeckState;
    selected: string | null;
    onSelect: (button: DeckButton) => void;
    onAdd: () => void;
}) {
    return (
        <div className="grid gap-2" style={{ gridTemplateColumns: `repeat(${state.columns}, minmax(0, 1fr))` }}>
            {state.buttons.map((button) => (
                <button
                    key={button.id}
                    type="button"
                    onClick={() => onSelect(button)}
                    title={button.label || undefined}
                    className={`flex aspect-square min-w-0 flex-col items-center justify-center gap-1 overflow-hidden rounded-xl border border-pill-fg/10 bg-pill-fg/5 transition-transform hover:scale-[1.03] ${
                        selected === button.id ? "ring-2 ring-pill-accent" : ""
                    }`}
                    style={tileStyle(button.color)}
                >
                    <Face button={button} size="sm" />
                </button>
            ))}
            {state.buttons.length < state.max && (
                <button
                    type="button"
                    onClick={onAdd}
                    aria-label="Añadir un botón"
                    className={`flex aspect-square flex-col items-center justify-center gap-1 rounded-xl border border-dashed border-pill-fg/20 text-pill-fg/40 transition-colors hover:border-pill-fg/40 hover:text-pill-fg/70 ${
                        selected === "new" ? "ring-2 ring-pill-accent" : ""
                    }`}
                >
                    <Plus className="size-5" />
                    <span className="text-[10px]">Añadir</span>
                </button>
            )}
        </div>
    );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
    return (
        <div className="flex flex-col gap-1.5">
            <p className="text-[10px] font-medium uppercase tracking-wide text-pill-fg/40">{label}</p>
            {children}
        </div>
    );
}

function Chip({ selected, onPress, children, title }: { selected: boolean; onPress: () => void; children: ReactNode; title?: string }) {
    return (
        <button
            type="button"
            onClick={onPress}
            title={title}
            aria-pressed={selected}
            className={`flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[11px] transition-colors ${
                selected ? "bg-pill-accent/20 text-pill-fg ring-1 ring-pill-accent/60" : "bg-pill-fg/5 text-pill-fg/60 hover:bg-pill-fg/10"
            }`}
        >
            {children}
        </button>
    );
}

const inputClass = "h-8 min-w-0 rounded-lg bg-pill-fg/5 px-2.5 text-xs outline-none transition-colors placeholder:text-pill-fg/30 focus:bg-pill-fg/10";

function ButtonEditor({ draft, saved, index, total, onChange, onSave, onDelete, onMove, onClose, error, busy }: {
    draft: DeckDraft;
    saved: DeckButton | null;
    index: number;
    total: number;
    onChange: (draft: DeckDraft) => void;
    onSave: () => void;
    onDelete: () => void;
    onMove: (to: number) => void;
    onClose: () => void;
    error: string | null;
    busy: boolean;
}) {
    const api = window.dockApi?.deck;
    // Lo escrito en cada tipo de acción se conserva al cambiar de tipo y volver
    const cache = useRef<Partial<Record<DeckActionType, DeckAction>>>({});
    const [trying, setTrying] = useState<{ ok: boolean; text: string } | null>(null);
    const dirty = !saved || fingerprint(saved) !== fingerprint(draft);
    const action = draft.action;

    /** Cambia la acción; el nombre y el icono propuestos se actualizan si no los has tocado */
    const setAction = (next: DeckAction, image = draft.image) => {
        cache.current[action.type] = action;
        const before = suggestion(action), after = suggestion(next);
        onChange({
            ...draft,
            action: next,
            image,
            label: !draft.label || draft.label === before.label ? after.label : draft.label,
            icon: !draft.icon || draft.icon === before.icon ? after.icon : draft.icon,
        });
    };
    const setType = (type: DeckActionType) => {
        if (type === action.type) return;
        // Al dejar de ser una app, su icono deja de tener sentido
        setAction(cache.current[type] ?? EMPTY[type], type === "app" ? draft.image : null);
    };

    const tryIt = async () => {
        if (!api || !saved) return;
        setTrying(null);
        const result = await api.try(saved.id).catch(() => ({ ok: false, error: "No se pudo probar" }));
        setTrying({ ok: result.ok, text: result.ok ? "Hecho" : (result.error ?? "No se pudo") });
    };
    // Las teclas y el texto irían a esta misma ventana: se prueban desde el teléfono
    const canTry = saved && !dirty && !["keys", "text"].includes(action.type);

    return (
        <SettingsGroup
            title={saved ? "Editar botón" : "Botón nuevo"}
            action={
                <Button isIconOnly size="sm" variant="ghost" aria-label="Cerrar el editor" onPress={onClose} className="size-6 min-w-0 text-pill-fg/40 hover:text-pill-fg">
                    <X className="size-3.5" />
                </Button>
            }
        >
            <div className="flex flex-col gap-4 p-3">
                {/* Aspecto */}
                <div className="flex gap-3">
                    <div
                        className="flex size-20 shrink-0 flex-col items-center justify-center gap-1 overflow-hidden rounded-2xl border border-pill-fg/10 bg-pill-fg/5"
                        style={tileStyle(draft.color)}
                        aria-hidden
                    >
                        <Face button={draft} size="lg" />
                    </div>
                    <div className="flex min-w-0 flex-1 flex-col gap-2">
                        <div className="flex gap-2">
                            <input
                                value={draft.label}
                                maxLength={24}
                                onChange={(e) => onChange({ ...draft, label: e.target.value })}
                                placeholder="Nombre"
                                aria-label="Nombre del botón"
                                className={`${inputClass} flex-1`}
                            />
                            <input
                                value={draft.icon}
                                onChange={(e) => onChange({ ...draft, icon: e.target.value })}
                                placeholder="🙂"
                                aria-label="Icono: un emoji o unas letras"
                                title="Un emoji o unas letras (Win+. abre los emojis)"
                                className={`${inputClass} w-14 text-center`}
                            />
                            {draft.image && (
                                <Button size="sm" variant="ghost" onPress={() => onChange({ ...draft, image: null })} className="h-8 px-2 text-[11px] text-pill-fg/50">
                                    Quitar logo
                                </Button>
                            )}
                        </div>
                        <div className="flex flex-wrap gap-0.5">
                            {EMOJIS.map((emoji) => (
                                <button
                                    key={emoji}
                                    type="button"
                                    onClick={() => onChange({ ...draft, icon: emoji })}
                                    className={`flex size-6 items-center justify-center rounded-md text-sm hover:bg-pill-fg/10 ${draft.icon === emoji ? "bg-pill-fg/10" : ""}`}
                                >
                                    {emoji}
                                </button>
                            ))}
                        </div>
                        <div className="flex items-center gap-1.5">
                            {COLORS.map((color) => (
                                <button
                                    key={color || "none"}
                                    type="button"
                                    onClick={() => onChange({ ...draft, color })}
                                    aria-label={color ? `Color ${color}` : "Sin color"}
                                    aria-pressed={draft.color === color}
                                    className={`size-5 rounded-full border border-pill-fg/15 transition-transform hover:scale-110 ${
                                        draft.color === color ? "ring-2 ring-pill-fg/70 ring-offset-1 ring-offset-transparent" : ""
                                    }`}
                                    style={{ background: color || "transparent" }}
                                >
                                    {!color && <X className="m-auto size-3 text-pill-fg/40" />}
                                </button>
                            ))}
                        </div>
                    </div>
                </div>

                {/* Qué hace */}
                <Field label="Al pulsarlo">
                    <div className="flex flex-wrap gap-1">
                        {TYPES.map(({ value, label, icon: Icon }) => (
                            <Chip key={value} selected={action.type === value} onPress={() => setType(value)}>
                                <Icon className="size-3.5" /> {label}
                            </Chip>
                        ))}
                    </div>
                </Field>

                {action.type === "keys" && <KeysField value={action.keys} onChange={(keys) => setAction({ type: "keys", keys })} />}

                {action.type === "media" && (
                    <div className="flex flex-wrap gap-1">
                        {MEDIA.map((m) => (
                            <Chip key={m.value} selected={action.command === m.value} onPress={() => setAction({ type: "media", command: m.value })}>
                                <span>{m.icon}</span> {m.label}
                            </Chip>
                        ))}
                    </div>
                )}

                {action.type === "app" && (
                    <AppField
                        action={action}
                        image={draft.image}
                        onChoose={(app) => setAction({ type: "app", kind: app.kind, target: app.target, name: app.name }, app.icon)}
                    />
                )}

                {action.type === "open" && (
                    <div className="flex flex-col gap-1.5">
                        <div className="flex gap-2">
                            <input
                                value={action.target}
                                onChange={(e) => setAction({ type: "open", target: e.target.value })}
                                placeholder="https://… o C:\ruta\al\archivo"
                                spellCheck={false}
                                aria-label="Web, archivo o carpeta"
                                className={`${inputClass} flex-1`}
                            />
                            <Button size="sm" variant="ghost" onPress={() => void api?.pick(false).then((p) => p && setAction({ type: "open", target: p }))} className="h-8 gap-1 px-2.5 text-xs">
                                <File className="size-3.5" /> Archivo…
                            </Button>
                            <Button size="sm" variant="ghost" onPress={() => void api?.pick(true).then((p) => p && setAction({ type: "open", target: p }))} className="h-8 gap-1 px-2.5 text-xs">
                                <FolderOpen className="size-3.5" /> Carpeta…
                            </Button>
                        </div>
                        <p className="text-[10px] text-pill-fg/40">Una web se abre en el navegador; un archivo o carpeta, con su programa.</p>
                    </div>
                )}

                {action.type === "text" && (
                    <div className="flex flex-col gap-2">
                        <textarea
                            value={action.text}
                            maxLength={2000}
                            rows={3}
                            onChange={(e) => setAction({ ...action, text: e.target.value })}
                            placeholder="¡Gracias por el follow! 💜"
                            aria-label="Texto que se escribe"
                            className="min-h-16 resize-y rounded-lg bg-pill-fg/5 px-2.5 py-2 text-xs outline-none placeholder:text-pill-fg/30 focus:bg-pill-fg/10"
                        />
                        <div className="flex items-center justify-between gap-3">
                            <p className="text-[10px] text-pill-fg/40">Se escribe en la ventana activa, sin tocar el portapapeles.</p>
                            <div className="flex shrink-0 items-center gap-2 text-[11px] text-pill-fg/70">
                                Pulsar Enter al final
                                <SettingsSwitch isSelected={action.enter} onChange={(enter) => setAction({ ...action, enter })} label="Pulsar Enter al final" />
                            </div>
                        </div>
                    </div>
                )}

                {action.type === "dock" && (
                    <div className="flex flex-col">
                        {DOCK.map((d) => (
                            <button
                                key={d.value}
                                type="button"
                                onClick={() => setAction({ type: "dock", function: d.value })}
                                aria-pressed={action.function === d.value}
                                className={`flex items-center gap-2.5 rounded-lg px-2 py-1.5 text-left transition-colors ${
                                    action.function === d.value ? "bg-pill-accent/15" : "hover:bg-pill-fg/5"
                                }`}
                            >
                                <span className="w-5 text-center">{d.icon}</span>
                                <span className="min-w-0 flex-1">
                                    <span className="block text-xs text-pill-fg/85">{d.label}</span>
                                    <span className="block text-[10px] text-pill-fg/40">{d.hint}</span>
                                </span>
                            </button>
                        ))}
                    </div>
                )}

                {error && <p className="text-[11px] text-amber-500">{error}</p>}
                {trying && <p className={`text-[11px] ${trying.ok ? "text-emerald-400" : "text-amber-500"}`}>{trying.text}</p>}

                <div className="flex items-center gap-1">
                    {saved && (
                        <>
                            <Button size="sm" variant="ghost" onPress={onDelete} className="h-8 gap-1 px-2.5 text-xs text-pill-fg/50 hover:text-red-400">
                                <Trash2 className="size-3.5" /> Eliminar
                            </Button>
                            <Button isIconOnly size="sm" variant="ghost" aria-label="Mover antes" isDisabled={index <= 0} onPress={() => onMove(index - 1)} className="size-8 min-w-0">
                                <ChevronLeft className="size-4" />
                            </Button>
                            <Button isIconOnly size="sm" variant="ghost" aria-label="Mover después" isDisabled={index >= total - 1} onPress={() => onMove(index + 1)} className="size-8 min-w-0">
                                <ChevronRight className="size-4" />
                            </Button>
                        </>
                    )}
                    <span className="flex-1" />
                    {canTry && (
                        <Button size="sm" variant="ghost" onPress={() => void tryIt()} className="h-8 gap-1 px-3 text-xs">
                            <Play className="size-3.5" /> Probar
                        </Button>
                    )}
                    <Button size="sm" variant="primary" onPress={onSave} isDisabled={busy || !dirty} className="h-8 px-4 text-xs">
                        {busy ? <LoaderCircle className="size-3.5 animate-spin" /> : saved ? "Guardar" : "Añadir"}
                    </Button>
                </div>
            </div>
        </SettingsGroup>
    );
}

/** Botones del teléfono: activarlos, la botonera y el editor del botón elegido */
export function DeckGroup() {
    const api = window.dockApi?.deck;
    const [state, setState] = useState<DeckState | null>(null);
    const [selected, setSelected] = useState<string | null>(null); // id, "new" o null
    const [draft, setDraft] = useState<DeckDraft | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);

    useEffect(() => {
        if (!api) return;
        let alive = true;
        void api.get().then((next) => alive && next && setState(next)).catch(() => {});
        return () => {
            alive = false;
        };
    }, [api]);

    if (!api || !state) return null;

    const saved = state.buttons.find((b) => b.id === selected) ?? null;
    const apply = (next: DeckState | null) => next && setState(next);
    const open = (id: string | null, next: DeckDraft | null) => {
        setSelected(id);
        setDraft(next);
        setError(null);
    };

    const save = async () => {
        if (!draft) return;
        setBusy(true);
        const result = await api.save(saved ? { ...draft, id: saved.id } : draft).catch(() => null);
        setBusy(false);
        if (!result) return setError("No se pudo guardar");
        apply(result.state);
        if (!result.ok) return setError(result.error ?? "No se pudo guardar");
        const now = result.state?.buttons.find((b) => b.id === result.id);
        open(result.id ?? null, now ? structuredClone(now) : null);
    };

    return (
        <>
            <SettingsGroup title="Botones del teléfono">
                <SettingsRow label="Botones en el teléfono" hint="Una botonera en la página del teléfono, como un Stream Deck" icon={LayoutGrid}>
                    <SettingsSwitch isSelected={state.enabled} onChange={(enabled) => void api.set({ enabled }).then(apply)} label="Botones en el teléfono" />
                </SettingsRow>
                <SettingsRow label="Columnas" hint="Con el teléfono en vertical; a pantalla completa se reparten solas" icon={Columns3}>
                    <Segmented label="Columnas" value={state.columns} options={COLUMNS} onChange={(columns) => void api.set({ columns }).then(apply)} />
                </SettingsRow>
                <div className="flex flex-col gap-2 p-3">
                    <div className="mx-auto w-full max-w-md">
                        <DeckPreview
                            state={state}
                            selected={selected}
                            onSelect={(button) => open(button.id, structuredClone(button))}
                            onAdd={() => open("new", { ...NEW_BUTTON })}
                        />
                    </div>
                    <p className="text-center text-[10px] text-pill-fg/40">
                        {state.buttons.length === 0
                            ? "Añade el primero: atajos de OBS o Discord, multimedia, apps, webs, textos para el chat…"
                            : "Toca un botón para cambiarlo. En el teléfono están en la pestaña Botones"}
                    </p>
                </div>
            </SettingsGroup>

            {draft && (
                <ButtonEditor
                    key={selected ?? "none"}
                    draft={draft}
                    saved={saved}
                    index={saved ? state.buttons.indexOf(saved) : -1}
                    total={state.buttons.length}
                    onChange={(next) => {
                        setDraft(next);
                        setError(null);
                    }}
                    onSave={() => void save()}
                    onDelete={() => {
                        if (!saved) return;
                        open(null, null);
                        void api.remove(saved.id).then(apply);
                    }}
                    onMove={(to) => {
                        if (saved) void api.move(saved.id, to).then(apply);
                    }}
                    onClose={() => open(null, null)}
                    error={error}
                    busy={busy}
                />
            )}
        </>
    );
}
