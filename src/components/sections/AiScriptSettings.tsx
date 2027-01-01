import { useState, type ReactNode } from "react";
import { CalendarClock, FileCode2, FolderOpen, LoaderCircle, Pencil, Sparkles, Square, SquareTerminal, Timer, Wand2 } from "lucide-react";
import { Button } from "@heroui/react";
import { useNow } from "@/hooks/useNow";
import { MODE_HINT, MODE_LABEL, SCHEDULE_TASK, aiReady, ago, elapsed, runAiScript, scheduleCommand } from "@/lib/ai-script";
import { AI_SCRIPT_MODES, type AiScriptMode, type AiScriptRun, type AiScriptState } from "@/types/ai";
import { CopyButton } from "./PhoneConnection";
import { Segmented, SettingsGroup, SettingsRow } from "./SettingsControls";

const TIMEOUTS = [2, 5, 10, 15].map((minutes) => ({ value: minutes, label: `${minutes} min` }));

type Busy = "pick" | "python" | "create" | "detect" | "run" | "stop" | "set" | null;

/** Cómo terminó la última vez, en una frase */
function outcome(run: AiScriptRun, now: number): string {
    const when = run.finishedAt ? ` · ${ago(run.finishedAt, now)}` : "";
    const notice = run.notices[run.notices.length - 1];
    if (run.outcome === "ok") return notice ? `Respondió: «${notice.title}»${when}` : `Terminó sin mandar ningún aviso${when}`;
    if (run.outcome === "stopped") return `Lo detuviste${when}`;
    return `${run.error ?? "Algo salió mal"}${when}`;
}

/**
 * Configuración › IA local › Tu script: el script de Python que ejecuta el botón de la IA de la barra
 * superior (src-tauri/src/ai_script.rs), con qué Python, cuánto puede tardar, qué le pide el botón y
 * probarlo. Los archivos se eligen en el diálogo de Windows (la página no manda rutas)
 */
export function AiScriptSettings({ state, apply, apiListening }: {
    state: AiScriptState | null;
    apply: (state: AiScriptState | null) => void;
    apiListening: boolean;
}) {
    const api = window.dockApi?.aiScript;
    const [busy, setBusy] = useState<Busy>(null);
    const [confirm, setConfirm] = useState(false);
    const run = state?.run ?? null;
    const running = !!run?.running;
    const now = useNow(running ? "second" : "minute").getTime();
    if (!api) return null;

    const act = async (what: NonNullable<Busy>, task: () => Promise<AiScriptState | null>) => {
        setBusy(what);
        apply(await task().catch(() => null));
        setBusy(null);
    };
    const script = state?.script ?? null;
    const example = state?.example ?? null;
    const python = state?.python ?? null;
    const mode = state?.mode ?? "sugerencia";
    const createExample = () => {
        setConfirm(false);
        void act("create", () => api.create());
    };

    return (
        <SettingsGroup title="Tu script">
            <p className="px-3 py-3 text-[11px] leading-relaxed text-pill-fg/55">
                El botón <Sparkles className="inline size-3 align-[-2px]" /> de la barra superior lo ejecuta cuando quieras y te enseña la respuesta. El de
                ejemplo lee lo que pasa en el dock, se lo cuenta a tu modelo de <b className="text-pill-fg/80">Ollama</b> con unas instrucciones pensadas para
                avisos cortos y útiles, y te lo manda como aviso. Con «Editar» cambias el modelo, la temperatura o las instrucciones.
            </p>

            <SettingsRow
                label={script ? script.name : "Sin script"}
                hint={script ? (script.exists ? script.path : "No está: ¿lo moviste o lo borraste?") : "Elige tu .py o crea el de ejemplo"}
                icon={FileCode2}
            >
                {script?.exists && (
                    <>
                        <IconButton label="Mostrar en la carpeta" onPress={() => void api.open("reveal")}>
                            <FolderOpen className="size-3.5" />
                        </IconButton>
                        <IconButton label="Editar en el Bloc de notas" onPress={() => void api.open("edit")}>
                            <Pencil className="size-3.5" />
                        </IconButton>
                    </>
                )}
                <SmallButton busy={busy === "pick"} onPress={() => void act("pick", () => api.pick("script"))}>
                    Elegir…
                </SmallButton>
            </SettingsRow>

            <SettingsRow
                label="El de ejemplo"
                hint={
                    confirm
                        ? "Si lo cambiaste, el tuyo queda al lado como sugerencia.py.bak"
                        : script?.example
                          ? "Es el que usas: «Restaurar» lo deja como venía"
                          : "Con Ollama y qwen3.5:9b (o el primero que tengas), en la carpeta del dock"
                }
                icon={Wand2}
            >
                {confirm ? (
                    <>
                        <Button size="sm" variant="ghost" onPress={() => setConfirm(false)} className="h-7 px-3 text-xs">
                            Cancelar
                        </Button>
                        <Button size="sm" variant="danger" onPress={createExample} className="h-7 px-3 text-xs">
                            {script?.example ? "Restaurar" : "Reemplazar"}
                        </Button>
                    </>
                ) : (
                    <SmallButton busy={busy === "create"} onPress={() => (example?.exists ? setConfirm(true) : createExample())}>
                        {script?.example ? "Restaurar…" : example?.exists ? "Usar el de ejemplo…" : "Crear el de ejemplo"}
                    </SmallButton>
                )}
            </SettingsRow>

            <SettingsRow
                label="Python"
                hint={!state ? "Buscándolo…" : python ? `${python.version}${python.chosen ? " (el que elegiste)" : ""} · ${python.path}` : (state.pythonError ?? "No lo encontré")}
                icon={SquareTerminal}
            >
                {python?.chosen ? (
                    <SmallButton busy={busy === "detect"} onPress={() => void act("detect", () => api.set({ python: null }))}>
                        Buscarlo solo
                    </SmallButton>
                ) : (
                    <SmallButton busy={busy === "detect"} onPress={() => void act("detect", () => api.set({ redetect: true }))}>
                        Buscar otra vez
                    </SmallButton>
                )}
                <SmallButton busy={busy === "python"} onPress={() => void act("python", () => api.pick("python"))}>
                    Elegir…
                </SmallButton>
            </SettingsRow>

            <SettingsRow label="Tiempo máximo" hint="Si tarda más, lo detengo (la primera vez el modelo tarda en cargar)" icon={Timer}>
                <Segmented<number>
                    label="Tiempo máximo del script"
                    value={state?.timeoutMinutes ?? 5}
                    options={TIMEOUTS}
                    isDisabled={!state}
                    onChange={(timeoutMinutes) => void act("set", () => api.set({ timeoutMinutes }))}
                />
            </SettingsRow>

            {/* Qué le pide el botón (el último que elegiste en su menú) y probarlo */}
            <div className="flex flex-col gap-2.5 px-3 py-3">
                <div className="flex items-center justify-between gap-3">
                    <div className="min-w-0">
                        <p className="text-xs text-pill-fg/85">Lo que le pide el botón</p>
                        <p className="truncate text-[10px] text-pill-fg/45">{MODE_HINT[mode]}</p>
                    </div>
                    {running && run ? (
                        <Button size="sm" variant="ghost" onPress={() => void act("stop", () => api.stop())} className="h-7 shrink-0 gap-1.5 px-3 text-xs">
                            <Square className="size-3" fill="currentColor" />
                            <span className="tabular-nums">Detener · {elapsed(now - run.startedAt)}</span>
                        </Button>
                    ) : (
                        <Button
                            size="sm"
                            onPress={() => void act("run", () => runAiScript(state, mode))}
                            isDisabled={!aiReady(state) || !apiListening || busy === "run"}
                            className="h-7 shrink-0 gap-1.5 px-3 text-xs"
                        >
                            {busy === "run" ? <LoaderCircle className="size-3.5 animate-spin" /> : <Sparkles className="size-3.5" />}
                            Probar ahora
                        </Button>
                    )}
                </div>
                <div role="group" aria-label="Lo que le pide el botón" className="flex flex-wrap gap-1.5">
                    {AI_SCRIPT_MODES.map((m: AiScriptMode) => (
                        <button
                            key={m}
                            type="button"
                            aria-pressed={mode === m}
                            title={MODE_HINT[m]}
                            disabled={!state || running}
                            onClick={() => void act("set", () => api.set({ mode: m }))}
                            className={`h-6 rounded-full px-2.5 text-[11px] transition-colors disabled:cursor-default ${
                                mode === m ? "bg-pill-accent text-pill-on-accent" : "bg-pill-fg/6 text-pill-fg/70 hover:bg-pill-fg/10 disabled:opacity-45"
                            }`}
                        >
                            {MODE_LABEL[m]}
                        </button>
                    ))}
                </div>
                {!apiListening && aiReady(state) && <p className="text-[10px] text-amber-500">Enciende la API de arriba: sin ella, el script no puede leer el dock ni avisarte.</p>}
                {run && (
                    <p className={`text-[10px] ${run.outcome === "error" || run.outcome === "timeout" ? "text-amber-500" : "text-pill-fg/50"}`} aria-live="polite">
                        {running ? `${MODE_LABEL[run.mode]} · ${[...run.output].reverse().find((l) => !l.error)?.text ?? "Arrancando…"}` : outcome(run, now)}
                    </p>
                )}
                {state?.error && <p className="text-[10px] text-amber-500">{state.error}</p>}
            </div>
        </SettingsGroup>
    );
}

/** Cada hora, sin abrir nada: la tarea del Programador de tareas para tu script */
export function AiScheduleGroup({ state }: { state: AiScriptState | null }) {
    const command = scheduleCommand(state);
    if (!command) return null;
    return (
        <SettingsGroup title="Cada hora, solo">
            <div className="flex flex-col gap-2 p-3">
                <p className="flex items-start gap-2 text-[11px] leading-relaxed text-pill-fg/55">
                    <CalendarClock className="mt-0.5 size-3.5 shrink-0 text-pill-fg/45" />
                    <span>
                        Pégalo en PowerShell para que Windows lo ejecute cada hora, sin ventana. Así solo te avisa si hay algo que valga la pena y respeta
                        lo de Avisos de IA (las horas de silencio, el máximo por hora…). Si cambias de script o de Python, vuelve a pegarlo. Para quitarla:{" "}
                        <code className="font-mono text-[10.5px] text-pill-fg/75">schtasks /Delete /TN "{SCHEDULE_TASK}" /F</code>
                    </span>
                </p>
                <div className="relative">
                    <pre className="overflow-x-auto whitespace-pre-wrap break-all rounded-lg bg-pill-fg/5 p-2.5 pr-10 font-mono text-[10.5px] leading-relaxed text-pill-fg/70">{command}</pre>
                    <span className="absolute right-1.5 top-1.5">
                        <CopyButton text={command} label="Copiar el comando" />
                    </span>
                </div>
            </div>
        </SettingsGroup>
    );
}

function SmallButton({ busy = false, onPress, children }: { busy?: boolean; onPress: () => void; children: ReactNode }) {
    return (
        <Button size="sm" variant="ghost" onPress={onPress} isDisabled={busy} className="h-7 gap-1.5 px-3 text-xs">
            {busy && <LoaderCircle className="size-3.5 animate-spin" />}
            {children}
        </Button>
    );
}

function IconButton({ label, onPress, children }: { label: string; onPress: () => void; children: ReactNode }) {
    return (
        <Button isIconOnly size="sm" variant="ghost" aria-label={label} onPress={onPress} className="size-7 min-w-0 text-pill-fg/50 hover:text-pill-fg">
            {children}
        </Button>
    );
}
