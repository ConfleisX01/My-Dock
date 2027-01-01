import { createElement, useEffect, useRef, useState, type ReactNode } from "react";
import { motion } from "motion/react";
import { BellRing, ChevronRight, CircleAlert, FileCode2, LoaderCircle, PlugZap, Settings, Sparkles, Square } from "lucide-react";
import { useNow } from "@/hooks/useNow";
import { AI_LOOK } from "@/lib/ai-look";
import { CATEGORY_LABEL, PRIORITY_LABEL } from "@/lib/ai-notifications";
import { MODE_HINT, MODE_LABEL, aiReady, ago, elapsed, runAiScript } from "@/lib/ai-script";
import { useSettingsStore } from "@/stores/settings.store";
import { AI_SCRIPT_MODES, type AiApiInfo, type AiPlace, type AiScriptLine, type AiScriptMode, type AiScriptNotice, type AiScriptRun, type AiScriptState } from "@/types/ai";
import { Expand, RoundButton } from "./QuickPanel";

type Busy = "create" | "api" | "run" | "stop" | "detect" | null;

/**
 * El menú del botón de la IA local: qué le pides (el modo), preguntar ahora o detenerla, lo que va
 * haciendo el script, la respuesta de la IA con su botón y lo que escribió. Si falta algo (el
 * script, Python o la API), qué hacer. El resto, en Configuración › IA local
 */
export function AiPanel({ state, onState, onClose }: { state: AiScriptState | null; onState: (state: AiScriptState | null) => void; onClose: () => void }) {
    const [info, setInfo] = useState<AiApiInfo | null>(null);
    const [busy, setBusy] = useState<Busy>(null);
    const [picked, setPicked] = useState<AiScriptMode | null>(null);
    const [showOutput, setShowOutput] = useState(false);
    const cards = useSettingsStore((s) => s.aiNotifications.enabled);
    const run = state?.run ?? null;
    const running = !!run?.running;
    const now = useNow(running ? "second" : "minute").getTime();

    useEffect(() => {
        const api = window.dockApi?.aiApi;
        if (!api) return;
        let alive = true;
        void api.info().then((next) => alive && setInfo(next), () => undefined);
        const off = api.onChange((next) => alive && setInfo(next));
        return () => {
            alive = false;
            off();
        };
    }, []);

    const settings = () => {
        onClose();
        void window.dockApi?.settings?.open("ai-api");
    };
    const act = async (what: NonNullable<Busy>, task: () => Promise<AiScriptState | null | undefined> | undefined) => {
        setBusy(what);
        onState((await task()?.catch(() => null)) ?? null);
        setBusy(null);
    };
    const mode = running && run ? run.mode : (picked ?? state?.mode ?? "sugerencia");
    const pick = (next: AiScriptMode) => {
        setPicked(next);
        void window.dockApi?.aiScript?.set({ mode: next }).then(onState, () => undefined);
    };
    const enableApi = async () => {
        setBusy("api");
        const next = await window.dockApi?.aiApi?.setEnabled(true).catch(() => null);
        if (next) setInfo(next);
        setBusy(null);
    };
    const openPlace = (open: AiPlace) => {
        onClose();
        window.dockApi?.topbar?.request({ type: "ai-open", open });
    };

    const ready = aiReady(state);
    const apiOff = !!info && !info.enabled;
    const apiDown = !!info && info.enabled && !info.listening;

    return (
        // Con todo desplegado no cabe en el sitio de la barra (680 px): se desplaza
        <div className="flex min-h-0 flex-col gap-3 overflow-y-auto p-3">
            {/* Arriba: qué es, con qué corre y su configuración */}
            <div className="flex items-center gap-2.5">
                <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-pill-accent/15 text-pill-accent">
                    <Sparkles className="size-4" />
                </span>
                <div className="min-w-0 flex-1 leading-tight">
                    <p className="text-[13px] font-semibold">IA local</p>
                    <p className="truncate text-[11px] text-pill-fg/55">
                        {state?.script ? `${state.script.name}${state.python ? ` · Python ${state.python.version}` : ""}` : "Tu script de Python con Ollama"}
                    </p>
                </div>
                <RoundButton label="Configuración › IA local" onPress={settings}>
                    <Settings className="size-4" />
                </RoundButton>
            </div>

            {!state ? (
                <Note icon={<LoaderCircle className="size-4 animate-spin" />} title="Buscando tu script y Python…" />
            ) : !state.script || !state.script.exists ? (
                <Note
                    icon={<FileCode2 className="size-4" />}
                    title={state.script ? `No encuentro «${state.script.name}»` : "Aún no tienes un script"}
                    text={
                        state.script
                            ? "¿Lo moviste o lo borraste? Elige otro en Configuración o vuelve a crear el de ejemplo."
                            : "El de ejemplo le pregunta a tu modelo de Ollama con lo que pasa en el dock y te contesta con un aviso. Puedes cambiarle las instrucciones."
                    }
                >
                    <PillButton primary busy={busy === "create"} onPress={() => void act("create", () => window.dockApi?.aiScript?.create())}>
                        {state.script?.example ? "Volver a crearlo" : "Crear el de ejemplo"}
                    </PillButton>
                    <PillButton onPress={settings}>Configurar…</PillButton>
                </Note>
            ) : !state.python ? (
                <Note icon={<CircleAlert className="size-4" />} title="No encontré Python" text={state.pythonError ?? "Instálalo desde python.org o elige tu python.exe en Configuración."}>
                    <PillButton primary busy={busy === "detect"} onPress={() => void act("detect", () => window.dockApi?.aiScript?.set({ redetect: true }))}>
                        Buscar otra vez
                    </PillButton>
                    <PillButton onPress={settings}>Configurar…</PillButton>
                </Note>
            ) : apiOff || apiDown ? (
                <Note
                    icon={<PlugZap className="size-4" />}
                    title={apiOff ? "La API de la IA local está apagada" : "La API no escucha"}
                    text={apiOff ? "Sin ella, el script no puede leer lo que pasa en el dock ni mandarte la respuesta." : (info?.error ?? "Arrancando…")}
                >
                    {apiOff && (
                        <PillButton primary busy={busy === "api"} onPress={() => void enableApi()}>
                            Encender
                        </PillButton>
                    )}
                    <PillButton onPress={settings}>Configurar…</PillButton>
                </Note>
            ) : (
                <>
                    {/* Qué le pides */}
                    <div className="flex flex-col gap-1.5">
                        <div role="group" aria-label="Qué le pides a la IA" className="flex flex-wrap gap-1.5">
                            {AI_SCRIPT_MODES.map((m) => (
                                <button
                                    key={m}
                                    type="button"
                                    aria-pressed={mode === m}
                                    title={MODE_HINT[m]}
                                    disabled={running}
                                    onClick={() => pick(m)}
                                    className={`rounded-full px-3 py-1 text-[12px] font-medium transition-colors duration-150 disabled:cursor-default ${
                                        mode === m ? "bg-pill-accent text-pill-on-accent" : "bg-pill-fg/8 hover:bg-pill-fg/14 disabled:opacity-45 disabled:hover:bg-pill-fg/8"
                                    }`}
                                >
                                    {MODE_LABEL[m]}
                                </button>
                            ))}
                        </div>
                        <p className="px-1 text-[11px] text-pill-fg/55">{MODE_HINT[mode]}</p>
                    </div>

                    {running && run ? (
                        <button
                            type="button"
                            onClick={() => void act("stop", () => window.dockApi?.aiScript?.stop())}
                            disabled={busy === "stop"}
                            className="flex h-10 items-center justify-center gap-2 rounded-full bg-pill-fg/10 text-[13px] font-semibold transition-colors hover:bg-pill-fg/16 disabled:opacity-60"
                        >
                            <Square className="size-3.5" fill="currentColor" />
                            <span className="tabular-nums">Detener · {elapsed(now - run.startedAt)}</span>
                        </button>
                    ) : (
                        <button
                            type="button"
                            onClick={() => void act("run", () => runAiScript(state, mode))}
                            disabled={!ready || busy === "run"}
                            className="flex h-10 items-center justify-center gap-2 rounded-full bg-pill-accent text-[13px] font-semibold text-pill-on-accent transition-[filter] hover:brightness-110 disabled:opacity-60"
                        >
                            {busy === "run" ? <LoaderCircle className="size-4 animate-spin" /> : <Sparkles className="size-4" />}
                            Preguntar ahora
                        </button>
                    )}

                    {run && <RunView run={run} now={now} onOpen={openPlace} />}

                    {run && run.output.length > 0 && (
                        <div className="-mt-1 flex flex-col">
                            <button
                                type="button"
                                aria-expanded={showOutput}
                                onClick={() => setShowOutput((v) => !v)}
                                className="flex items-center gap-1 self-start rounded-lg px-1 py-1 text-[11px] font-semibold uppercase tracking-wide text-pill-fg/50 transition-colors hover:text-pill-fg/80"
                            >
                                <ChevronRight className={`size-3.5 transition-transform duration-200 ${showOutput ? "rotate-90" : ""}`} />
                                Lo que escribió el script · {run.output.length}
                            </button>
                            <Expand open={showOutput}>
                                <Output lines={run.output} />
                            </Expand>
                        </div>
                    )}
                </>
            )}

            {state?.error && <p className="px-1 text-[11px] text-amber-500">{state.error}</p>}

            <div className="-mx-1 -mb-1 border-t border-pill-fg/8 pt-2">
                <SwitchRow
                    label="Tarjetas de la IA"
                    detail={cards ? "Sus avisos salen en el monitor del dock" : "Apagadas: las respuestas, solo aquí"}
                    on={cards}
                    icon={<BellRing className="size-4" />}
                    onPress={() => window.dockApi?.topbar?.request({ type: "ai-notices", enabled: !cards })}
                />
            </div>
        </div>
    );
}

/** La última vez: lo que va escribiendo, lo que contestó la IA y cómo terminó */
function RunView({ run, now, onOpen }: { run: AiScriptRun; now: number; onOpen: (place: AiPlace) => void }) {
    const last = [...run.output].reverse().find((l) => !l.error)?.text ?? null;
    const failed = run.outcome === "error" || run.outcome === "timeout";
    const model = run.notices.find((n) => n.model)?.model;
    return (
        <div className="flex flex-col gap-2">
            {run.running && (
                <div className="flex items-center gap-2.5 rounded-2xl bg-pill-fg/6 px-3 py-2.5 text-[12px]" aria-live="polite">
                    <LoaderCircle className="size-4 shrink-0 animate-spin text-pill-accent" />
                    <span className="min-w-0 flex-1 truncate text-pill-fg/75">{last ?? "Arrancando el script…"}</span>
                </div>
            )}
            {run.notices.map((notice, i) => (
                <Answer key={`${notice.at}-${i}`} notice={notice} onOpen={onOpen} />
            ))}
            {run.finishedAt && (failed || run.outcome === "stopped" || run.notices.length === 0) && (
                <div className={`flex items-start gap-2.5 rounded-2xl px-3 py-2.5 text-[12px] ${failed ? "bg-amber-500/12" : "bg-pill-fg/6"}`} role={failed ? "alert" : undefined}>
                    <CircleAlert className={`mt-px size-4 shrink-0 ${failed ? "text-amber-500" : "text-pill-fg/45"}`} />
                    <span className="min-w-0 flex-1 leading-snug text-pill-fg/75">
                        {failed
                            ? (run.error ?? "Algo salió mal")
                            : run.outcome === "stopped"
                              ? "Lo detuviste"
                              : `Terminó sin mandar ningún aviso${last ? `: ${last}` : ""}`}
                    </span>
                </div>
            )}
            {run.finishedAt && (
                <p className="px-1 text-[11px] text-pill-fg/45">
                    {MODE_LABEL[run.mode]}
                    {model ? ` · ${model}` : ""} · {ago(run.finishedAt, now)} · tardó {elapsed(run.finishedAt - run.startedAt)}
                </p>
            )}
        </div>
    );
}

/** Lo que contestó la IA, como su tarjeta: el color y el icono de su categoría y su botón */
function Answer({ notice, onOpen }: { notice: AiScriptNotice; onOpen: (place: AiPlace) => void }) {
    const look = AI_LOOK[notice.category] ?? AI_LOOK.otro;
    const action = notice.action;
    const confidence = typeof notice.confidence === "number" ? Math.round(notice.confidence * 100) : null;
    const where = notice.shown === true ? "También salió en la tarjeta del dock" : (notice.reason ?? (notice.shown === null ? "El dock no respondió a tiempo" : "No salió en la tarjeta"));
    return (
        <motion.div
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ type: "spring", stiffness: 420, damping: 32 }}
            className="rounded-2xl p-3"
            style={{ background: `rgba(${look.rgb},.11)`, boxShadow: `inset 0 0 0 1px rgba(${look.rgb},.3)` }}
        >
            <div className="flex items-start gap-2.5">
                <span className="flex size-8 shrink-0 items-center justify-center rounded-[10px]" style={{ background: `rgba(${look.rgb},.2)`, color: `rgb(${look.rgb})` }}>
                    {createElement(look.icon, { className: "size-4", strokeWidth: 2.2 })}
                </span>
                <div className="min-w-0 flex-1">
                    <p className="text-[14px] font-semibold leading-snug">{notice.title}</p>
                    <p className="mt-1 text-[12.5px] leading-relaxed text-pill-fg/75">{notice.message}</p>
                </div>
            </div>
            <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                <Tag>{CATEGORY_LABEL[notice.category] ?? notice.category}</Tag>
                <Tag>Prioridad {(PRIORITY_LABEL[notice.priority] ?? notice.priority).toLowerCase()}</Tag>
                {confidence !== null && <Tag>Seguro al {confidence} %</Tag>}
            </div>
            {action && (
                <button
                    type="button"
                    onClick={() => onOpen(action.open)}
                    className="mt-2.5 h-8 max-w-full truncate rounded-full px-3.5 text-[12px] font-semibold text-[#111114] transition-[filter] hover:brightness-110"
                    style={{ background: `rgb(${look.rgb})` }}
                >
                    {action.label}
                </button>
            )}
            <p className="mt-2 text-[11px] text-pill-fg/50">{where}</p>
        </motion.div>
    );
}

/** Un interruptor en una fila, más discreto que los de los ajustes rápidos (no compite con «Preguntar ahora») */
function SwitchRow({ label, detail, on, icon, onPress }: { label: string; detail: string; on: boolean; icon: ReactNode; onPress: () => void }) {
    return (
        <button type="button" role="switch" aria-checked={on} onClick={onPress} className="flex w-full items-center gap-2.5 rounded-xl px-2 py-1.5 text-left transition-colors hover:bg-pill-fg/8">
            <span className="shrink-0 text-pill-fg/60">{icon}</span>
            <span className="min-w-0 flex-1 leading-tight">
                <span className="block truncate text-[12.5px] font-medium">{label}</span>
                <span className="block truncate text-[11px] text-pill-fg/55">{detail}</span>
            </span>
            <span aria-hidden className={`relative h-5 w-9 shrink-0 rounded-full transition-colors duration-200 ${on ? "bg-pill-accent" : "bg-pill-fg/20"}`}>
                <span className={`absolute left-0.5 top-0.5 size-4 rounded-full bg-white shadow-sm transition-transform duration-200 ${on ? "translate-x-4" : ""}`} />
            </span>
        </button>
    );
}

function Tag({ children }: { children: ReactNode }) {
    return <span className="rounded-full bg-pill-fg/8 px-2 py-0.5 text-[11px] text-pill-fg/70">{children}</span>;
}

/** Lo que escribió el script (lo de stderr, en ámbar), siempre con lo último a la vista */
function Output({ lines }: { lines: AiScriptLine[] }) {
    const box = useRef<HTMLDivElement>(null);
    useEffect(() => {
        const el = box.current;
        if (el) el.scrollTop = el.scrollHeight;
    }, [lines.length]);
    return (
        <div ref={box} className="max-h-44 overflow-auto rounded-xl bg-pill-fg/6 px-2.5 py-2 font-mono text-[10.5px] leading-relaxed">
            {lines.map((line, i) => (
                <p key={i} className={`whitespace-pre-wrap break-words ${line.error ? "text-amber-500" : "text-pill-fg/70"}`}>
                    {line.text}
                </p>
            ))}
        </div>
    );
}

/** Lo que falta (o lo que está pasando) y qué hacer */
function Note({ icon, title, text, children }: { icon: ReactNode; title: string; text?: string; children?: ReactNode }) {
    return (
        <div className="flex flex-col gap-2.5 rounded-2xl bg-pill-fg/6 p-3">
            <div className="flex items-start gap-2.5">
                <span className="mt-px shrink-0 text-pill-fg/60">{icon}</span>
                <div className="min-w-0 leading-snug">
                    <p className="text-[13px] font-semibold">{title}</p>
                    {text && <p className="mt-0.5 text-[12px] text-pill-fg/60">{text}</p>}
                </div>
            </div>
            {children && <div className="flex flex-wrap gap-2 pl-6.5">{children}</div>}
        </div>
    );
}

function PillButton({ primary = false, busy = false, onPress, children }: { primary?: boolean; busy?: boolean; onPress: () => void; children: ReactNode }) {
    return (
        <button
            type="button"
            onClick={onPress}
            disabled={busy}
            className={`flex h-8 items-center gap-1.5 rounded-full px-3.5 text-[12px] font-semibold transition-[background-color,filter] disabled:opacity-60 ${
                primary ? "bg-pill-accent text-pill-on-accent hover:brightness-110" : "bg-pill-fg/8 hover:bg-pill-fg/14"
            }`}
        >
            {busy && <LoaderCircle className="size-3.5 animate-spin" />}
            {children}
        </button>
    );
}
