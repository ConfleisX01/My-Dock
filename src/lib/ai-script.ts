import type { AiScriptMode, AiScriptState } from "@/types/ai";

// El script de la IA local (src-tauri/src/ai_script.rs y su ejemplo, ai-script.py): lo que
// comparten el botón de la barra superior (src/topbar/AiPanel.tsx) y Configuración › IA local

/** Cómo se llama cada modo en los botones (el script recibe la clave en MYDOCK_MODO) */
export const MODE_LABEL: Record<AiScriptMode, string> = {
    sugerencia: "Lo más útil",
    resumen: "Mi día",
    finanzas: "Dinero",
    agenda: "Agenda",
    paquetes: "Paquetes",
    equipo: "La PC",
    descanso: "Descanso",
};

/** Lo que le pide a la IA cada modo (el de ejemplo; uno tuyo puede hacer otra cosa) */
export const MODE_HINT: Record<AiScriptMode, string> = {
    sugerencia: "Lo más útil ahora mismo, de cualquier tema",
    resumen: "Tu día en 2 o 3 frases: lo próximo, lo que llega, los cobros y el clima",
    finanzas: "El ritmo de gasto, los presupuestos y los próximos cobros",
    agenda: "Lo próximo, los recordatorios vencidos y qué preparar",
    paquetes: "Qué llega hoy, en qué horario y los problemas",
    equipo: "Los programas que más trabajan, la memoria y la batería",
    descanso: "Las pausas, la hora, la luz del foco y No molestar",
};

/** Con el script en su sitio y Python: el botón puede ejecutarlo */
export const aiReady = (state: AiScriptState | null): boolean => !!state?.script?.exists && !!state.python;

/**
 * Lo ejecuta con ese modo si se puede: con el script, Python y la API encendida (sin ella, el script
 * no puede leer el dock ni avisarte). Si no (o si ya corre), null: el menú de la barra dice qué falta
 */
export async function runAiScript(state: AiScriptState | null, mode: AiScriptMode): Promise<AiScriptState | null> {
    const api = window.dockApi?.aiScript;
    if (!api || !aiReady(state) || state?.run?.running) return null;
    const info = await window.dockApi?.aiApi?.info().catch(() => null);
    if (info && !info.listening) return null;
    return api.run(mode).catch(() => null);
}

/** Cuánto lleva: «8 s», «1 min 05 s» */
export function elapsed(ms: number): string {
    const s = Math.max(0, Math.floor(ms / 1000));
    if (s < 60) return `${s} s`;
    return `${Math.floor(s / 60)} min ${String(s % 60).padStart(2, "0")} s`;
}

/** Cuándo fue: «hace un momento», «hace 5 min», «hace 2 h» */
export function ago(ms: number, now = Date.now()): string {
    const s = Math.max(0, Math.round((now - ms) / 1000));
    if (s < 60) return "hace un momento";
    if (s < 3600) return `hace ${Math.round(s / 60)} min`;
    return `hace ${Math.round(s / 3600)} h`;
}

/** La tarea del Programador de tareas (en la carpeta «My Dock») */
export const SCHEDULE_TASK = "My Dock\\Sugerencia IA";

/**
 * El comando, para PowerShell, que le pide al Programador de tareas ejecutarlo cada hora sin
 * ventana (pythonw.exe, junto al python.exe). `--%` pasa el resto tal cual a schtasks, con sus
 * comillas. null si aún no hay script o Python
 */
export function scheduleCommand(state: AiScriptState | null): string | null {
    if (!state?.script?.exists || !state.python) return null;
    const dir = state.python.path.replace(/[\\/][^\\/]*$/, "");
    const pythonw = `${dir}\\pythonw.exe`;
    return `schtasks --% /Create /TN "${SCHEDULE_TASK}" /SC HOURLY /F /TR "\\"${pythonw}\\" \\"${state.script.path}\\""`;
}

/**
 * Lo más nuevo entre lo que ya se tenía y lo que llega: la respuesta de una orden (run, get) puede
 * llegar después de un aviso de Rust con más líneas o ya terminado, y no debe volver atrás
 */
export function fresher(current: AiScriptState | null, next: AiScriptState): AiScriptState {
    const a = current?.run;
    const b = next.run;
    if (!a || !b) return next;
    if (a.id > b.id) return { ...next, run: a };
    if (a.id === b.id && !b.finishedAt && (a.finishedAt || a.output.length > b.output.length || a.notices.length > b.notices.length)) return { ...next, run: a };
    return next;
}
