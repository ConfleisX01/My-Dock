import { useEffect, useState } from "react";
import {
    Activity, Bell, Braces, CalendarDays, CloudSun, Cpu, Eye, EyeOff, KeyRound, LoaderCircle, Moon, Music2, Package, PlugZap, RefreshCw, Settings2, ShieldCheck, Type, Wallet,
} from "lucide-react";
import { Button, Chip } from "@heroui/react";
import { dock } from "@/lib/settings-link";
import { DEFAULT_AI_SHARE, useSettingsStore, type AiShareSettings } from "@/stores/settings.store";
import type { AiApiInfo } from "@/types/ai";
import { CopyButton, CopyField } from "./PhoneConnection";
import { GoTo, PageActions, ResetButton, SettingsGroup, SettingsRow, SettingsSwitch } from "./SettingsControls";

type ShareKey = keyof AiShareSettings;

const SHARE: { key: ShareKey; label: string; hint: string; icon: typeof Bell; needs?: ShareKey }[] = [
    { key: "weather", label: "Clima", hint: "La ciudad (sin coordenadas), ahora y los próximos días", icon: CloudSun },
    { key: "packages", label: "Paquetes", hint: "Qué viene en camino, su estado y cuándo llega (sin guías, claves ni direcciones)", icon: Package },
    { key: "finances", label: "Finanzas", hint: "Lo gastado del mes, presupuestos, suscripciones y próximos cobros (sin tarjetas)", icon: Wallet },
    { key: "financeMoves", label: "Con los movimientos", hint: "Los últimos 12, con el comercio y la categoría", icon: Activity, needs: "finances" },
    { key: "focus", label: "Foco y concentración", hint: "El foco Hue, No molestar, el Pomodoro y el Modo juego", icon: Moon },
    { key: "agenda", label: "Agenda", hint: "Eventos de 7 días, recordatorios, tareas y los títulos de tus notas", icon: CalendarDays },
    { key: "notifications", label: "Notificaciones", hint: "Las recientes: de qué app, el título y cuándo", icon: Bell },
    { key: "notificationText", label: "Con su texto", hint: "Lo que dicen (pueden traer códigos o datos de otros)", icon: Type, needs: "notifications" },
    { key: "media", label: "Lo que suena", hint: "La canción, el artista y el volumen", icon: Music2 },
    { key: "system", label: "El equipo", hint: "CPU, memoria, batería y los programas que más trabajan", icon: Cpu },
    { key: "settings", label: "Ajustes del dock", hint: "El tema, la barra superior, el temporizador… (nada privado)", icon: Settings2 },
];

const OLLAMA_EXAMPLE = `import json, urllib.request

DOCK = "http://127.0.0.1:47210/api"
TOKEN = "TU_TOKEN"  # el de arriba
MODEL = "llama3.2"

def dock(path, body=None):
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(DOCK + path, data=data, headers={
        "Authorization": f"Bearer {TOKEN}", "Content-Type": "application/json"})
    return urllib.request.urlopen(req).read().decode()

summary = dock("/summary")
prompt = ("Eres mi asistente. Con este estado de mi PC dame UNA sugerencia útil, "
          "en JSON con title, message, category (finanzas, paquetes, hogar, descanso, "
          "agenda, clima, sistema u otro) y priority (baja, normal o alta).\\n\\n" + summary)
req = urllib.request.Request("http://127.0.0.1:11434/api/generate", data=json.dumps(
    {"model": MODEL, "prompt": prompt, "format": "json", "stream": False}).encode())
idea = json.loads(json.loads(urllib.request.urlopen(req).read())["response"])
idea["model"] = MODEL
print(dock("/notify", idea))  # {"ok": true, "shown": true, ...}`;

const ENDPOINTS: [string, string][] = [
    ["GET /api/health", "Si está encendida (sin token)"],
    ["GET /api/state", "Todo el estado en JSON (?pretty=1 con sangría)"],
    ["GET /api/state/finances", "Una sección: weather, packages, focus, agenda…"],
    ["GET /api/summary", "Un resumen en texto, para el prompt"],
    ["GET /api/processes", "Los programas que más CPU usan ahora"],
    ["POST /api/notify", "Un aviso para ti (mira Avisos de IA)"],
];

function ago(ms: number | null) {
    if (!ms) return null;
    const s = Math.max(0, Math.round((Date.now() - ms) / 1000));
    if (s < 60) return "hace un momento";
    if (s < 3600) return `hace ${Math.round(s / 60)} min`;
    return `hace ${Math.round(s / 3600)} h`;
}

/**
 * Configuración › IA local: la API de solo lectura (src-tauri/src/ai_api.rs) para que una IA que
 * corre en tu PC, como Ollama, entienda el dock y te sugiera cosas. Encenderla y el token los
 * guarda Rust; qué comparte, con el resto de los ajustes (src/lib/ai-snapshot.ts lo respeta)
 */
export function AiApiSection() {
    const api = window.dockApi?.aiApi;
    const share = useSettingsStore((s) => s.aiShare);
    const setShare = useSettingsStore((s) => s.setAiShare);
    const [info, setInfo] = useState<AiApiInfo | null>(null);
    const [busy, setBusy] = useState<"enable" | "token" | "preview" | null>(null);
    const [showToken, setShowToken] = useState(false);
    const [confirmToken, setConfirmToken] = useState(false);
    const [preview, setPreview] = useState<{ json: string; summary: string } | null>(null);

    useEffect(() => {
        if (!api) return;
        let alive = true;
        void api.info().then((next) => alive && setInfo(next), () => undefined);
        const off = api.onChange((next) => alive && setInfo(next));
        return () => {
            alive = false;
            off();
        };
    }, [api]);

    const setEnabled = async (enabled: boolean) => {
        if (!api) return;
        setBusy("enable");
        const next = await api.setEnabled(enabled).catch(() => null);
        if (next) setInfo(next);
        setBusy(null);
    };
    const regenerate = async () => {
        if (!api) return;
        setConfirmToken(false);
        setBusy("token");
        const next = await api.regenerate().catch(() => null);
        if (next) setInfo(next);
        setBusy(null);
    };

    // Encendida: lo que responde de verdad (con la hora, la batería y los procesos); apagada, lo que el dock le contaría
    const loadPreview = async () => {
        setBusy("preview");
        try {
            const state = info?.enabled && api ? await api.preview() : await dock.aiSnapshot();
            if (state) {
                const { summary, ...rest } = state as Record<string, unknown>;
                setPreview({ json: JSON.stringify(rest, null, 2), summary: typeof summary === "string" ? summary : "" });
            }
        } catch {
            setPreview({ json: "No se pudo leer el estado del dock.", summary: "" });
        }
        setBusy(null);
    };

    const listening = info?.listening ?? false;
    const status = !info
        ? null
        : info.error
          ? info.error
          : info.enabled
            ? listening
                ? `Escuchando en el puerto ${info.port}${info.lastRequestAt ? ` · última petición ${ago(info.lastRequestAt)} (${info.served} en total)` : " · aún sin peticiones"}`
                : "Arrancando…"
            : "Apagada: nada escucha en el puerto";

    return (
        <div className="flex flex-col gap-4 pb-1">
            <PageActions>
                {listening && <Chip size="sm" variant="soft" color="success">Encendida</Chip>}
                <ResetButton onPress={() => setShare(DEFAULT_AI_SHARE)} />
            </PageActions>

            <p className="px-1 text-xs leading-relaxed text-pill-fg/60">
                Una API de solo lectura en tu PC para que una IA local, como Ollama, entienda lo que pasa en el dock (tus paquetes, tus finanzas, el
                foco, el clima, la agenda…) y te sugiera cosas. Solo responde a programas de este equipo (127.0.0.1) que lleven el token, y nunca
                comparte tokens, contraseñas, direcciones, enlaces, números de guía ni claves de entrega.
            </p>
            {!api && <p className="px-1 text-xs text-amber-500">Solo en la app de escritorio: aquí se elige qué comparte, pero no hay API que encender.</p>}

            {api && (
                <SettingsGroup title="API">
                    <SettingsRow label="Encender la API" hint={status ?? "Cargando…"} icon={PlugZap}>
                        {busy === "enable" && <LoaderCircle className="size-3.5 animate-spin text-pill-fg/50" />}
                        <SettingsSwitch label="Encender la API para la IA local" isSelected={info?.enabled ?? false} isDisabled={!info || busy !== null} onChange={(on) => void setEnabled(on)} />
                    </SettingsRow>
                    {info && (
                        <div className="flex flex-col gap-2 px-3 py-3">
                            <CopyField label="Dirección" value={info.url} />
                            <div className="flex items-center gap-2">
                                <span className="w-24 shrink-0 text-[10px] text-pill-fg/40">Token</span>
                                <code className="min-w-0 flex-1 truncate rounded-md bg-pill-fg/5 px-2 py-1 font-mono text-[11px] text-pill-fg/75">{showToken ? info.token : "•".repeat(16)}</code>
                                <Button isIconOnly size="sm" variant="ghost" aria-label={showToken ? "Ocultar token" : "Mostrar token"} onPress={() => setShowToken((v) => !v)} className="size-7 min-w-0 text-pill-fg/50 hover:text-pill-fg">
                                    {showToken ? <EyeOff className="size-3.5" /> : <Eye className="size-3.5" />}
                                </Button>
                                <CopyButton text={info.token} label="Copiar token" />
                            </div>
                            <p className="pl-26 text-[10px] text-pill-fg/40">En la cabecera: Authorization: Bearer y el token (o X-Dock-Token).</p>
                        </div>
                    )}
                    <SettingsRow label="Cambiar el token" hint="Lo que usaba el anterior deja de poder leer" icon={KeyRound}>
                        {confirmToken ? (
                            <>
                                <Button size="sm" variant="ghost" onPress={() => setConfirmToken(false)} className="h-7 px-3 text-xs">Cancelar</Button>
                                <Button size="sm" variant="danger" onPress={() => void regenerate()} className="h-7 px-3 text-xs">Cambiar</Button>
                            </>
                        ) : (
                            <Button size="sm" variant="ghost" onPress={() => setConfirmToken(true)} isDisabled={!info || busy !== null} className="h-7 gap-1.5 px-3 text-xs">
                                {busy === "token" && <LoaderCircle className="size-3.5 animate-spin" />}
                                Cambiar…
                            </Button>
                        )}
                    </SettingsRow>
                </SettingsGroup>
            )}

            <SettingsGroup title="Qué comparte">
                {SHARE.map(({ key, label, hint, icon, needs }) => {
                    const disabled = needs !== undefined && !share[needs];
                    return (
                        <SettingsRow key={key} label={label} hint={hint} icon={icon} isDisabled={disabled}>
                            <SettingsSwitch label={`Compartir ${label.toLowerCase()} con la IA`} isSelected={share[key]} isDisabled={disabled} onChange={(on) => setShare({ [key]: on })} />
                        </SettingsRow>
                    );
                })}
                <SettingsRow label="Siempre" hint="La fecha y la hora, y los límites de los avisos (para que la IA no se repita)" icon={ShieldCheck} />
            </SettingsGroup>

            <SettingsGroup
                title="Lo que ve la IA"
                action={
                    <Button size="sm" variant="ghost" onPress={() => void loadPreview()} isDisabled={busy === "preview"} className="h-6 gap-1 px-2 text-[11px] text-pill-accent hover:text-pill-accent">
                        {busy === "preview" ? <LoaderCircle className="size-3 animate-spin" /> : <RefreshCw className="size-3" />}
                        {preview ? "Actualizar" : "Ver"}
                    </Button>
                }
            >
                {preview ? (
                    <div className="flex flex-col gap-2 p-3">
                        {preview.summary && (
                            <>
                                <p className="text-[10px] font-medium text-pill-fg/50">GET /api/summary</p>
                                <pre className="max-h-40 overflow-auto whitespace-pre-wrap rounded-lg bg-pill-fg/5 p-2.5 text-[11px] leading-relaxed text-pill-fg/75">{preview.summary}</pre>
                            </>
                        )}
                        <p className="text-[10px] font-medium text-pill-fg/50">GET /api/state{info?.enabled ? "" : " (así se vería: la API está apagada)"}</p>
                        <pre className="max-h-96 overflow-auto rounded-lg bg-pill-fg/5 p-2.5 font-mono text-[10.5px] leading-relaxed text-pill-fg/70">{preview.json}</pre>
                    </div>
                ) : (
                    <p className="px-3 py-3 text-[11px] text-pill-fg/45">
                        Pulsa «Ver» para leer el JSON y el resumen que recibe la IA (se quedan en esta ventana).
                    </p>
                )}
            </SettingsGroup>

            <SettingsGroup title="Con Ollama" action={<GoTo section="ai-notifications">Avisos de IA</GoTo>}>
                <div className="flex flex-col gap-2 p-3">
                    <p className="text-[11px] leading-relaxed text-pill-fg/55">
                        Con <b className="text-pill-fg/80">Ollama</b> en esta PC, este programa de Python lee el resumen del dock, le pide una sugerencia al
                        modelo y se la manda al dock como aviso. Ponlo en el Programador de tareas de Windows para que lo haga cada hora.
                    </p>
                    <div className="relative">
                        <pre className="max-h-72 overflow-auto rounded-lg bg-pill-fg/5 p-2.5 pr-10 font-mono text-[10.5px] leading-relaxed text-pill-fg/70">{OLLAMA_EXAMPLE}</pre>
                        <span className="absolute right-1.5 top-1.5">
                            <CopyButton text={OLLAMA_EXAMPLE} label="Copiar el ejemplo" />
                        </span>
                    </div>
                    <div className="mt-1 flex flex-col gap-1">
                        {ENDPOINTS.map(([route, what]) => (
                            <p key={route} className="flex gap-2 text-[11px]">
                                <code className="w-44 shrink-0 font-mono text-[10.5px] text-pill-fg/75">{route}</code>
                                <span className="text-pill-fg/50">{what}</span>
                            </p>
                        ))}
                    </div>
                    <p className="flex items-center gap-1.5 text-[10px] text-pill-fg/40">
                        <Braces className="size-3" /> Todas responden JSON salvo /api/summary (texto). Sin el token: 401; desde otro equipo o una página web: 403.
                    </p>
                </div>
            </SettingsGroup>
        </div>
    );
}
