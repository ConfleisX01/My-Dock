import { useEffect, useRef, useState, type WheelEvent } from "react";
import { AppWindow, Bell } from "lucide-react";
import { LevelBar, MuteButton } from "@/components/media/Volume";
import type { AudioSession, MediaCommand } from "@/types/media";

const send = (command: MediaCommand) => window.dockApi?.mediaCommand(command);

// La lista se vuelve a pedir mientras el mezclador está abierto (apps que empiezan o dejan de sonar)
const POLL_MS = 2000;
// Tras tocar una barra, la lista que llegue durante este rato no pisa el valor puesto a mano
// (podía ser una respuesta pedida antes del cambio)
const LOCAL_HOLD_MS = 1500;

type Local = { level: number; muted: boolean; until: number };
const holdUntil = () => Date.now() + LOCAL_HOLD_MS;

/** Sonidos del sistema al final; el resto por nombre (sin reordenar según suenen o no) */
const byName = (a: AudioSession, b: AudioSession) =>
    Number(a.system) - Number(b.system) || a.name.localeCompare(b.name, "es", { sensitivity: "base" });

function SessionIcon({ session }: { session: AudioSession }) {
    if (session.iconUrl) return <img src={session.iconUrl} alt="" draggable={false} className="size-4 shrink-0" />;
    const Icon = session.system ? Bell : AppWindow;
    return <Icon className="size-4 shrink-0 text-pill-fg/50" />;
}

function SessionRow({ session, onLevel, onMute }: {
    session: AudioSession;
    onLevel: (level: number) => void;
    onMute: () => void;
}) {
    const level = session.muted ? 0 : session.level;
    return (
        <li className={`flex items-center gap-2 transition-opacity ${session.active ? "" : "opacity-60"}`}>
            <MuteButton
                volume={{ level: session.level, muted: session.muted }}
                label={session.muted ? `Quitar silencio a ${session.name}` : `Silenciar ${session.name}`}
                onPress={onMute}
            >
                <SessionIcon session={session} />
            </MuteButton>
            <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className={`truncate text-[11px] ${session.muted ? "text-pill-fg/40 line-through" : "text-pill-fg/75"}`}>
                    {session.name}
                </span>
                <LevelBar level={level} muted={session.muted} label={`Volumen de ${session.name}`} onChange={onLevel} />
            </div>
            <span className="w-8 shrink-0 text-right text-[10px] tabular-nums text-pill-fg/45">{level}%</span>
        </li>
    );
}

/** Volumen de cada app que tiene una sesión de audio abierta (lo que muestra el mezclador de Windows) */
export function Mixer() {
    const [sessions, setSessions] = useState<AudioSession[] | null>(null);
    // Valores puestos a mano hace poco: se aplican sobre la lista que llega (solo se lee fuera del render)
    const held = useRef(new Map<string, Local>());

    useEffect(() => {
        const api = window.dockApi;
        if (!api?.onAudioSessions) return;
        const off = api.onAudioSessions((list) => {
            const now = Date.now();
            setSessions(
                list
                    .map((s) => {
                        const entry = held.current.get(s.id);
                        if (!entry) return s;
                        if (entry.until < now) {
                            held.current.delete(s.id);
                            return s;
                        }
                        return { ...s, level: entry.level, muted: entry.muted };
                    })
                    .sort(byName),
            );
        });
        send("sessions-get");
        const timer = window.setInterval(() => send("sessions-get"), POLL_MS);
        return () => {
            off();
            window.clearInterval(timer);
        };
    }, []);

    const apply = (session: AudioSession, level: number, muted: boolean) => {
        held.current.set(session.id, { level, muted, until: holdUntil() });
        setSessions((list) => list?.map((s) => (s.id === session.id ? { ...s, level, muted } : s)) ?? list);
    };

    const setLevel = (session: AudioSession, level: number) => {
        // Como el volumen general: mover la barra quita el silencio
        if (session.muted) send(`session-mute ${session.id}`);
        apply(session, level, false);
        send(`session-volume ${session.id} ${level}`);
    };

    const toggleMute = (session: AudioSession) => {
        apply(session, session.level, !session.muted);
        send(`session-mute ${session.id}`);
    };

    // La rueda sobre la píldora cambia el volumen general: aquí solo desplaza la lista
    const onWheel = (e: WheelEvent) => e.stopPropagation();

    if (sessions === null) {
        return <p className="py-1 text-center text-[11px] text-pill-fg/40">Buscando apps…</p>;
    }
    if (!sessions.length) {
        return <p className="py-1 text-center text-[11px] text-pill-fg/40">Ninguna app tiene el audio abierto</p>;
    }

    return (
        <ul
            aria-label="Volumen por app"
            onWheel={onWheel}
            className="flex max-h-40 w-full flex-col gap-2 overflow-y-auto overscroll-contain pr-1"
        >
            {sessions.map((session) => (
                <SessionRow
                    key={session.id}
                    session={session}
                    onLevel={(level) => setLevel(session, level)}
                    onMute={() => toggleMute(session)}
                />
            ))}
        </ul>
    );
}
