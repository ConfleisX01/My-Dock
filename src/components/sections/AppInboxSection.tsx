import { useState, type FormEvent } from "react";
import { ArrowLeft, Check, ExternalLink, Plus, RotateCcw, Smartphone, Trash2, X } from "lucide-react";
import { Button } from "@heroui/react";
import { useNow } from "@/hooks/useNow";
import { isValidTopic, newTopic, normalizeServer, parseAppMessage, topicUrl, DEFAULT_NTFY_SERVER } from "@/lib/app-inbox";
import { useAppInboxStore, type InboxApp, type InboxConnection } from "@/stores/app-inbox.store";
import { CopyField, QrCode } from "./PhoneNotifications";
import { SectionHeader } from "./SectionHeader";
import { SettingsSwitch } from "./SettingsControls";

const CONNECTION: Record<InboxConnection, { label: string; dot: string }> = {
    off: { label: "Teléfono sin conectar", dot: "bg-pill-fg/25" },
    connecting: { label: "Conectando…", dot: "bg-amber-400 animate-pulse" },
    connected: { label: "Recibiendo del teléfono", dot: "bg-emerald-400" },
    error: { label: "Sin conexión, reintentando", dot: "bg-amber-500" },
};

const DAY = 86_400_000;

function formatAgo(at: number, now: Date) {
    const diff = now.getTime() - at;
    if (diff < 60_000) return "ahora";
    if (diff < 3_600_000) return `hace ${Math.floor(diff / 60_000)} min`;
    if (diff < DAY) return `hace ${Math.floor(diff / 3_600_000)} h`;
    return new Date(at).toLocaleDateString("es-MX", { day: "numeric", month: "short" });
}

function openLink(url: string) {
    if (window.dockApi?.openLink) void window.dockApi.openLink(url);
    else window.open(url, "_blank", "noopener,noreferrer");
}

/** Apps por probar: llegan desde el teléfono (canal de ntfy, ver useAppInbox) o se escriben aquí. */
export function AppInboxSection() {
    const apps = useAppInboxStore((s) => s.apps);
    const topic = useAppInboxStore((s) => s.topic);
    const enabled = useAppInboxStore((s) => s.enabled);
    const connection = useAppInboxStore((s) => s.connection);
    const add = useAppInboxStore((s) => s.add);
    const clearDone = useAppInboxStore((s) => s.clearDone);
    const now = useNow("minute");
    const [input, setInput] = useState("");
    const [setup, setSetup] = useState(false);
    const [showDone, setShowDone] = useState(false);

    if (setup || !topic) return <PhoneSetup onBack={topic ? () => setSetup(false) : undefined} />;

    const pending = apps.filter((a) => a.status === "pending");
    const done = apps.filter((a) => a.status !== "pending");
    const status = CONNECTION[enabled ? connection : "off"];

    const submit = (e: FormEvent) => {
        e.preventDefault();
        const parsed = parseAppMessage(undefined, input);
        if (!parsed) return;
        add(parsed);
        setInput("");
    };

    return (
        <div className="flex flex-col gap-3" onClick={(e) => e.stopPropagation()}>
            <SectionHeader
                title="Apps por probar"
                description="Las que te envías desde el teléfono"
                action={
                    <Button
                        size="sm"
                        variant="ghost"
                        onPress={() => setSetup(true)}
                        aria-label="Conexión con el teléfono"
                        className="h-7 shrink-0 gap-1.5 rounded-full px-2 text-[10px] font-normal text-pill-fg/55 hover:bg-pill-fg/10 hover:text-pill-fg"
                    >
                        <span className={`size-1.5 rounded-full ${status.dot}`} />
                        <Smartphone className="size-3.5" />
                    </Button>
                }
            />

            <form onSubmit={submit} className="flex items-center gap-1.5 rounded-xl bg-pill-fg/5 py-1 pl-3 pr-1 focus-within:bg-pill-fg/10">
                <input
                    data-autofocus
                    value={input}
                    onChange={(e) => setInput(e.target.value)}
                    placeholder="Obsidian - notas en markdown https://…"
                    aria-label="Nueva app por probar"
                    className="min-w-0 flex-1 bg-transparent text-xs outline-none placeholder:text-pill-fg/35"
                />
                <Button
                    type="submit"
                    isIconOnly
                    size="sm"
                    isDisabled={!input.trim()}
                    aria-label="Añadir app"
                    className="size-7 min-w-0 rounded-lg bg-pill-accent text-pill-on-accent disabled:bg-pill-fg/10 disabled:text-pill-fg/30"
                >
                    <Plus className="size-4" />
                </Button>
            </form>

            {pending.length === 0 ? (
                <p className="py-4 text-center text-[11px] text-pill-fg/40">
                    Nada pendiente. Envía una app desde el teléfono y aparecerá aquí.
                    <br />
                    <span className="text-pill-fg/30">{status.label}</span>
                </p>
            ) : (
                <ul className="flex flex-col divide-y divide-pill-fg/5 rounded-xl bg-pill-fg/5">
                    {pending.map((a) => (
                        <AppRow key={a.id} app={a} now={now} />
                    ))}
                </ul>
            )}

            {done.length > 0 && (
                <div className="flex items-center justify-between text-[11px] text-pill-fg/40">
                    <button type="button" onClick={() => setShowDone((v) => !v)} className="hover:text-pill-fg">
                        {showDone ? "Ocultar" : "Ver"} instaladas y descartadas ({done.length})
                    </button>
                    <button type="button" onClick={clearDone} className="hover:text-pill-fg">Limpiar</button>
                </div>
            )}
            {showDone && done.length > 0 && (
                <ul className="flex flex-col divide-y divide-pill-fg/5 rounded-xl bg-pill-fg/5 opacity-70">
                    {done.map((a) => (
                        <AppRow key={a.id} app={a} now={now} />
                    ))}
                </ul>
            )}
        </div>
    );
}

function AppRow({ app, now }: { app: InboxApp; now: Date }) {
    const setStatus = useAppInboxStore((s) => s.setStatus);
    const remove = useAppInboxStore((s) => s.remove);
    const pending = app.status === "pending";
    const iconButton = "size-6 min-w-0 rounded-full text-pill-fg/40 hover:bg-pill-fg/10";

    return (
        <li className="group flex items-start gap-2 px-3 py-2 text-xs">
            <div className="min-w-0 flex-1 leading-tight">
                <p className={`truncate font-medium ${pending ? "text-pill-fg/90" : "text-pill-fg/45"}`}>
                    {app.name}
                    {app.status === "installed" && <span className="ml-1.5 text-[10px] font-normal text-emerald-400">instalada</span>}
                    {app.status === "dismissed" && <span className="ml-1.5 text-[10px] font-normal text-pill-fg/40">descartada</span>}
                </p>
                {app.note && <p className="line-clamp-2 whitespace-pre-line text-[11px] text-pill-fg/55">{app.note}</p>}
                <p className="flex items-center gap-1 text-[10px] text-pill-fg/40">
                    {app.from === "phone" && <Smartphone className="size-2.5" />}
                    {formatAgo(app.receivedAt, now)}
                    {app.link && (
                        <>
                            {" · "}
                            <button type="button" onClick={() => openLink(app.link!)} className="inline-flex min-w-0 items-center gap-0.5 truncate text-pill-accent hover:underline" title={app.link}>
                                {new URL(app.link).hostname.replace(/^www\./, "")}
                                <ExternalLink className="size-2.5 shrink-0" />
                            </button>
                        </>
                    )}
                </p>
            </div>
            <div className="flex shrink-0 gap-0.5 opacity-0 transition-opacity focus-within:opacity-100 group-hover:opacity-100">
                {pending ? (
                    <>
                        <Button isIconOnly variant="ghost" size="sm" aria-label="Marcar como instalada" onPress={() => setStatus(app.id, "installed")} className={`${iconButton} hover:text-emerald-400`}>
                            <Check className="size-3.5" />
                        </Button>
                        <Button isIconOnly variant="ghost" size="sm" aria-label="Descartar" onPress={() => setStatus(app.id, "dismissed")} className={`${iconButton} hover:text-pill-fg`}>
                            <X className="size-3.5" />
                        </Button>
                    </>
                ) : (
                    <Button isIconOnly variant="ghost" size="sm" aria-label="Volver a pendientes" onPress={() => setStatus(app.id, "pending")} className={`${iconButton} hover:text-pill-fg`}>
                        <RotateCcw className="size-3.5" />
                    </Button>
                )}
                <Button isIconOnly variant="ghost" size="sm" aria-label="Eliminar" onPress={() => remove(app.id)} className={`${iconButton} hover:text-red-400`}>
                    <Trash2 className="size-3.5" />
                </Button>
            </div>
        </li>
    );
}

/** Crear el canal de ntfy y llevarlo al teléfono con el QR */
function PhoneSetup({ onBack }: { onBack?: () => void }) {
    const server = useAppInboxStore((s) => s.server);
    const topic = useAppInboxStore((s) => s.topic);
    const enabled = useAppInboxStore((s) => s.enabled);
    const connection = useAppInboxStore((s) => s.connection);
    const setChannel = useAppInboxStore((s) => s.setChannel);
    const setEnabled = useAppInboxStore((s) => s.setEnabled);
    const [serverInput, setServerInput] = useState(server);
    const [topicInput, setTopicInput] = useState(topic ?? "");
    const [confirmNew, setConfirmNew] = useState(false);

    const nextServer = normalizeServer(serverInput.trim());
    const canSave = !!nextServer && isValidTopic(topicInput.trim()) && (nextServer !== server || topicInput.trim() !== topic);
    const url = topic ? topicUrl(server, topic) : null;
    const status = CONNECTION[enabled ? connection : "off"];

    const create = () => {
        const fresh = newTopic();
        setChannel(server, fresh);
        setTopicInput(fresh);
        setConfirmNew(false);
    };

    return (
        <div className="flex flex-col gap-3 text-[11px] leading-relaxed text-pill-fg/55" onClick={(e) => e.stopPropagation()}>
            <SectionHeader
                title="Enviar desde el teléfono"
                description="Funciona fuera de casa, por internet"
                action={
                    onBack && (
                        <Button isIconOnly size="sm" variant="ghost" aria-label="Volver a la lista" onPress={onBack} className="size-7 min-w-0 text-pill-fg/50 hover:text-pill-fg">
                            <ArrowLeft className="size-4" />
                        </Button>
                    )
                }
            />

            {!url ? (
                <>
                    <p>
                        El dock escucha un canal privado de <b className="text-pill-fg/80">ntfy</b>, un servicio gratuito de mensajes sin cuenta. Lo que
                        escribas en ese canal desde el teléfono aparece aquí, aunque estés en el trabajo.
                    </p>
                    <Button size="sm" onPress={create} className="h-8 self-start rounded-lg bg-pill-accent px-3 text-xs text-pill-on-accent">
                        Crear mi canal
                    </Button>
                </>
            ) : (
                <>
                    <div className="flex items-center justify-between gap-2 rounded-xl bg-pill-fg/5 px-3 py-2">
                        <span className="flex items-center gap-2 text-pill-fg/75">
                            <span className={`size-1.5 rounded-full ${status.dot}`} />
                            {enabled ? status.label : "Desactivado"}
                        </span>
                        <SettingsSwitch isSelected={enabled} onChange={setEnabled} label="Recibir apps del teléfono" />
                    </div>

                    <div className="flex gap-3">
                        <QrCode text={url} />
                        <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                            <p className="font-medium text-pill-fg/80">1. Escanéalo con el teléfono</p>
                            <p>Se abre la página del canal: «Publish» / «Publicar» envía al dock. Guárdala en la pantalla de inicio.</p>
                            <p className="font-medium text-pill-fg/80">2. O usa la app ntfy</p>
                            <p>Suscríbete a este canal; en Android puedes compartir desde Play Store hacia ntfy.</p>
                        </div>
                    </div>

                    <CopyField label="Canal" value={url} />
                    <p>
                        Escribe <code className="text-pill-fg/75">Nombre - para qué sirve https://enlace</code>. Un enlace de Play Store o App Store
                        solo también vale.
                    </p>
                    <p className="text-amber-500/80">Quien conozca el nombre del canal puede escribir en él: no lo compartas.</p>

                    <details className="rounded-xl bg-pill-fg/5 px-3 py-2">
                        <summary className="cursor-pointer select-none text-pill-fg/75 marker:text-pill-fg/40">Avanzado</summary>
                        <div className="mt-2 flex flex-col gap-2">
                            <label className="flex flex-col gap-1">
                                <span className="text-[10px] text-pill-fg/40">Servidor (ntfy propio, si tienes uno)</span>
                                <input
                                    value={serverInput}
                                    onChange={(e) => setServerInput(e.target.value)}
                                    placeholder={DEFAULT_NTFY_SERVER}
                                    className="rounded-md bg-pill-fg/5 px-2 py-1 font-mono text-[11px] text-pill-fg/80 outline-none focus:bg-pill-fg/10"
                                />
                            </label>
                            <label className="flex flex-col gap-1">
                                <span className="text-[10px] text-pill-fg/40">Canal (letras, números, - y _)</span>
                                <input
                                    value={topicInput}
                                    onChange={(e) => setTopicInput(e.target.value)}
                                    className="rounded-md bg-pill-fg/5 px-2 py-1 font-mono text-[11px] text-pill-fg/80 outline-none focus:bg-pill-fg/10"
                                />
                            </label>
                            <div className="flex flex-wrap gap-1.5">
                                <Button size="sm" variant="secondary" isDisabled={!canSave} onPress={() => setChannel(nextServer!, topicInput.trim())} className="h-7 px-3 text-xs">
                                    Guardar
                                </Button>
                                {confirmNew ? (
                                    <>
                                        <Button size="sm" variant="ghost" onPress={() => setConfirmNew(false)} className="h-7 px-3 text-xs">Cancelar</Button>
                                        <Button size="sm" variant="danger" onPress={create} className="h-7 px-3 text-xs">Crear otro canal</Button>
                                    </>
                                ) : (
                                    <Button size="sm" variant="ghost" onPress={() => setConfirmNew(true)} className="h-7 px-3 text-xs">
                                        Canal nuevo…
                                    </Button>
                                )}
                            </div>
                            {confirmNew && <p>El teléfono tendrá que volver a escanear el código.</p>}
                        </div>
                    </details>
                </>
            )}
        </div>
    );
}
