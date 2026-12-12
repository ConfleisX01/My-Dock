import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, Pin, PinOff, Plus, Search, StickyNote, Trash2 } from "lucide-react";
import { Button } from "@heroui/react";
import { formatAgo } from "@/components/notification/accent";
import { fold } from "@/lib/text";
import { noteParts, useNotesStore, type Note } from "@/stores/notes.store";
import { useProductivityStore } from "@/stores/productivity.store";
import { SectionHeader } from "./SectionHeader";

const SAVE_DELAY_MS = 400; // se guarda al dejar de escribir un momento (y siempre al salir)

const iconButton = "size-7 min-w-0 rounded-full text-pill-fg/50 hover:bg-pill-fg/10 hover:text-pill-fg";

/** Notas rápidas: lista con buscador y editor que guarda solo. */
export function NotesSection() {
    const noteId = useProductivityStore((s) => s.noteId);
    const openNote = useProductivityStore((s) => s.openNote);
    const exists = useNotesStore((s) => (noteId ? s.notes.some((n) => n.id === noteId) : false));

    // Al salir de la sección, las notas vacías se descartan
    useEffect(() => () => useNotesStore.getState().prune(), []);

    return noteId && exists ? <NoteEditor key={noteId} id={noteId} onBack={() => openNote(null)} /> : <NotesList />;
}

function NotesList() {
    const notes = useNotesStore((s) => s.notes);
    const create = useNotesStore((s) => s.create);
    const openNote = useProductivityStore((s) => s.openNote);
    const [query, setQuery] = useState("");

    const shown = useMemo(() => {
        const q = fold(query.trim());
        const matches = (q ? notes.filter((n) => fold(n.text).includes(q)) : notes).filter((n) => n.text.trim());
        const byDate = (a: Note, b: Note) => b.updatedAt - a.updatedAt;
        return [...matches.filter((n) => n.pinned).sort(byDate), ...matches.filter((n) => !n.pinned).sort(byDate)];
    }, [notes, query]);

    const count = notes.filter((n) => n.text.trim()).length;

    return (
        <div className="flex flex-col gap-3">
            <SectionHeader
                title="Notas"
                description={count ? `${count} ${count === 1 ? "nota" : "notas"}` : "Apuntes rápidos"}
                action={
                    <Button
                        size="sm"
                        onPress={() => openNote(create())}
                        className="h-7 gap-1 rounded-full bg-pill-accent px-2.5 text-xs font-medium text-pill-on-accent"
                    >
                        <Plus className="size-3.5" />
                        Nueva
                    </Button>
                }
            />

            {count > 4 && (
                <label className="flex items-center gap-2 rounded-xl bg-pill-fg/5 px-2.5 py-1.5 focus-within:bg-pill-fg/10">
                    <Search className="size-3.5 shrink-0 text-pill-fg/45" />
                    <input
                        data-autofocus
                        value={query}
                        onChange={(e) => setQuery(e.target.value)}
                        placeholder="Buscar en las notas…"
                        aria-label="Buscar en las notas"
                        className="min-w-0 flex-1 bg-transparent text-xs outline-none placeholder:text-pill-fg/35"
                    />
                </label>
            )}

            {count === 0 ? (
                <div className="flex flex-col items-center gap-1.5 py-6 text-center">
                    <StickyNote className="size-6 text-pill-fg/30" />
                    <p className="text-xs text-pill-fg/50">Sin notas todavía</p>
                    <p className="max-w-52 text-[10px] text-pill-fg/35">La primera línea de cada nota es su título</p>
                </div>
            ) : shown.length === 0 ? (
                <p className="py-6 text-center text-xs text-pill-fg/45">Nada coincide con “{query.trim()}”</p>
            ) : (
                <ul className="flex flex-col gap-1">
                    {shown.map((note) => {
                        const { title, preview } = noteParts(note.text);
                        return (
                            <li key={note.id}>
                                <button
                                    type="button"
                                    onClick={() => openNote(note.id)}
                                    className="flex w-full flex-col gap-0.5 rounded-xl bg-pill-fg/5 px-3 py-2 text-left outline-none transition-colors hover:bg-pill-fg/10 focus-visible:ring-2 focus-visible:ring-pill-accent/60"
                                >
                                    <span className="flex items-center gap-1.5">
                                        {note.pinned && <Pin className="size-3 shrink-0 text-pill-accent" fill="currentColor" />}
                                        <span className="truncate text-xs font-semibold">{title}</span>
                                    </span>
                                    {preview && <span className="line-clamp-2 text-[11px] text-pill-fg/55">{preview}</span>}
                                    <span className="text-[10px] tabular-nums text-pill-fg/35">{formatAgo(note.updatedAt)}</span>
                                </button>
                            </li>
                        );
                    })}
                </ul>
            )}
        </div>
    );
}

function NoteEditor({ id, onBack }: { id: string; onBack: () => void }) {
    const note = useNotesStore((s) => s.notes.find((n) => n.id === id));
    const update = useNotesStore((s) => s.update);
    const remove = useNotesStore((s) => s.remove);
    const togglePin = useNotesStore((s) => s.togglePin);
    const [text, setText] = useState(note?.text ?? "");
    const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
    const latest = useRef(text);

    // Guarda al dejar de escribir y, pase lo que pase, al salir del editor
    useEffect(
        () => () => {
            clearTimeout(timer.current);
            useNotesStore.getState().update(id, latest.current);
        },
        [id]
    );

    const change = (value: string) => {
        setText(value);
        latest.current = value;
        clearTimeout(timer.current);
        timer.current = setTimeout(() => update(id, value), SAVE_DELAY_MS);
    };

    if (!note) return null;

    return (
        <div className="flex h-full flex-col gap-2">
            <div className="flex items-center gap-1">
                <Button variant="ghost" size="sm" onPress={onBack} className="h-7 gap-1 rounded-full px-2 text-xs font-normal text-pill-fg/70 hover:bg-pill-fg/10 hover:text-pill-fg">
                    <ArrowLeft className="size-3.5" />
                    Notas
                </Button>
                <span className="flex-1" />
                <Button isIconOnly variant="ghost" size="sm" aria-label={note.pinned ? "Desfijar" : "Fijar arriba"} onPress={() => togglePin(id)} className={iconButton}>
                    {note.pinned ? <PinOff className="size-3.5" /> : <Pin className="size-3.5" />}
                </Button>
                <Button
                    isIconOnly
                    variant="ghost"
                    size="sm"
                    aria-label="Borrar la nota"
                    onPress={() => {
                        clearTimeout(timer.current);
                        latest.current = "";
                        remove(id);
                        onBack();
                    }}
                    className={`${iconButton} hover:text-red-400`}
                >
                    <Trash2 className="size-3.5" />
                </Button>
            </div>

            <textarea
                data-autofocus
                autoFocus
                value={text}
                onChange={(e) => change(e.target.value)}
                placeholder={"Título\nY aquí lo demás…"}
                aria-label="Texto de la nota"
                className="min-h-52 flex-1 resize-none rounded-xl bg-pill-fg/5 p-3 text-xs leading-relaxed outline-none placeholder:text-pill-fg/30 focus:bg-pill-fg/[0.07]"
            />

            <p className="flex justify-between px-1 text-[10px] tabular-nums text-pill-fg/35">
                <span>{text === note.text ? "Guardada" : "Guardando…"}</span>
                <span>{text.length} caracteres</span>
            </p>
        </div>
    );
}
