import { useEffect, useState } from "react";
import { Check, Copy, Eye, EyeOff, KeyRound, LoaderCircle, RefreshCw, Server, ShieldCheck, Smartphone } from "lucide-react";
import { Button, Chip } from "@heroui/react";
import QRCode from "qrcode";
import type { RemoteInfo } from "@/types/remote";
import { useFlash } from "@/hooks/useFlash";
import { SettingsGroup, SettingsRow } from "./SettingsControls";

/** Copia ese texto al pulsarlo (y lo dice con una palomita) */
export function CopyButton({ text, label }: { text: string; label: string }) {
    const [copied, flashCopied] = useFlash(1500);
    const copy = async () => {
        try {
            await navigator.clipboard.writeText(text);
            flashCopied();
        } catch {
            // sin acceso al portapapeles
        }
    };
    return (
        <Button isIconOnly size="sm" variant="ghost" aria-label={label} onPress={() => void copy()} className="size-7 min-w-0 text-pill-fg/50 hover:text-pill-fg">
            {copied ? <Check className="size-3.5 text-emerald-400" /> : <Copy className="size-3.5" />}
        </Button>
    );
}

/** Texto en una línea con botón para copiarlo (para pegarlo en la app del teléfono) */
export function CopyField({ label, value, mono = true }: { label: string; value: string; mono?: boolean }) {
    return (
        <div className="flex items-center gap-2">
            <span className="w-24 shrink-0 text-[10px] text-pill-fg/40">{label}</span>
            <code className={`min-w-0 flex-1 truncate rounded-md bg-pill-fg/5 px-2 py-1 text-[11px] text-pill-fg/75 ${mono ? "font-mono" : ""}`} title={value}>
                {value}
            </code>
            <CopyButton text={value} label={`Copiar ${label.toLowerCase()}`} />
        </div>
    );
}

export function QrCode({ text }: { text: string }) {
    const [src, setSrc] = useState<string | null>(null);
    useEffect(() => {
        let alive = true;
        QRCode.toDataURL(text, { margin: 1, width: 360, errorCorrectionLevel: "M" })
            .then((url) => alive && setSrc(url))
            .catch(() => alive && setSrc(null));
        return () => {
            alive = false;
        };
    }, [text]);

    return (
        <div className="flex size-36 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-white p-1.5">
            {src ? <img src={src} alt="Código QR con la dirección del dock" className="size-full [image-rendering:pixelated]" /> : <LoaderCircle className="size-5 animate-spin text-black/40" />}
        </div>
    );
}

/** Cómo hacer que los avisos del teléfono lleguen solos (no solo enviarlos a mano desde la página) */
function AutoForwardGuide({ notifyUrl, token }: { notifyUrl: string; token: string }) {
    const body = '{"title": "{título}", "message": "{texto}", "source": "{app}"}';
    return (
        <details className="group px-3 py-2.5 text-[11px] leading-relaxed text-pill-fg/55">
            <summary className="cursor-pointer select-none text-pill-fg/75 marker:text-pill-fg/40">Recibir los avisos del teléfono automáticamente</summary>
            <div className="mt-2 flex flex-col gap-3">
                <div>
                    <p className="font-medium text-pill-fg/75">Con Enlace Móvil de Windows (Android o iPhone)</p>
                    <p>
                        Empareja el teléfono en la app <b className="text-pill-fg/80">Enlace Móvil</b> y activa sus notificaciones: llegan al centro de
                        notificaciones de Windows y el dock las muestra como cualquier otra. No usa esta dirección ni el token.
                    </p>
                </div>
                <div className="flex flex-col gap-1.5">
                    <p className="font-medium text-pill-fg/75">Con una app de automatización en Android (MacroDroid, Tasker…)</p>
                    <p>
                        Crea una regla con el disparador «Notificación recibida» y la acción «Petición HTTP» con estos datos; cambia{" "}
                        <code className="text-pill-fg/75">{"{título}"}</code>, <code className="text-pill-fg/75">{"{texto}"}</code> y{" "}
                        <code className="text-pill-fg/75">{"{app}"}</code> por las variables de la notificación que ofrezca la app.
                    </p>
                    <CopyField label="Método y URL" value={`POST ${notifyUrl}`} />
                    <CopyField label="Cabecera" value={`Authorization: Bearer ${token}`} />
                    <CopyField label="Tipo" value="Content-Type: application/json" />
                    <CopyField label="Cuerpo (JSON)" value={body} />
                </div>
                <p>En iPhone, Atajos no puede reenviar todas las notificaciones: usa Enlace Móvil o envíalos a mano desde la página del QR.</p>
            </div>
        </details>
    );
}

/**
 * El menú Compartir de Android con HTTP Shortcuts (archivos, textos y enlaces): el QR abre la app
 * con los atajos de esta PC (src-tauri/src/http_shortcuts.rs) listos para importar
 */
function ShareMenuGuide({ base, token, shareEnabled }: { base: string; token: string; shareEnabled: boolean }) {
    const source = `${base}/share/http-shortcuts.zip?token=${token}`;
    const importUrl = `https://http-shortcuts.rmy.ch/import?url=${encodeURIComponent(source)}`;
    return (
        <details className="group px-3 py-2.5 text-[11px] leading-relaxed text-pill-fg/55">
            <summary className="cursor-pointer select-none text-pill-fg/75 marker:text-pill-fg/40">Desde el menú Compartir del teléfono (Android)</summary>
            <div className="mt-2 flex gap-4">
                {shareEnabled && <QrCode text={importUrl} />}
                <div className="flex min-w-0 flex-1 flex-col gap-2">
                    <p>
                        Con la app gratuita <b className="text-pill-fg/80">HTTP Shortcuts</b>, My Dock aparece al compartir desde cualquier app, sin abrir la
                        página: <b className="text-pill-fg/80">Enviar a la PC</b> (fotos y archivos), <b className="text-pill-fg/80">Copiar en la PC</b> y{" "}
                        <b className="text-pill-fg/80">Abrir en la PC</b> (enlaces y textos). Además, <b className="text-pill-fg/80">Portapapeles de la PC</b>{" "}
                        trae al teléfono lo que tengas copiado.
                    </p>
                    {shareEnabled ? (
                        <ol className="list-decimal space-y-0.5 pl-4">
                            <li>Instala HTTP Shortcuts en el teléfono (Google Play).</li>
                            <li>Escanea este código con la cámara: se abre la app con los atajos de esta PC; confirma la importación.</li>
                            <li>Comparte fotos, archivos o un enlace › HTTP Shortcuts, y elige el atajo. Un aviso dice cómo fue.</li>
                        </ol>
                    ) : (
                        <p className="text-amber-500">Primero activa «Compartir con el teléfono» (arriba).</p>
                    )}
                    <p>
                        También está en la página del teléfono. Si cambias el token, cambia la IP de la PC o ya tenías solo «Enviar a la PC», vuelve a
                        importarlos: se actualizan los mismos atajos, sin duplicarse.
                    </p>
                    {shareEnabled && <CopyField label="Importar desde URL" value={source} />}
                </div>
            </div>
        </details>
    );
}

/**
 * Conexión con el teléfono por la red local (archivos, textos y avisos): estado del servidor, regla del
 * firewall de Windows, QR con la dirección (y el token) para abrir la página en el teléfono, y
 * cómo automatizar los avisos.
 */
export function PhoneConnection({ shareEnabled = false }: { shareEnabled?: boolean }) {
    const api = window.dockApi?.remote;
    const [info, setInfo] = useState<RemoteInfo | null>(null);
    const [loading, setLoading] = useState(true);
    const [busy, setBusy] = useState<"firewall" | "token" | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [showToken, setShowToken] = useState(false);
    const [confirmToken, setConfirmToken] = useState(false);

    const refresh = async () => {
        if (!api) return;
        setLoading(true);
        setInfo(await api.info().catch(() => null));
        setLoading(false);
    };

    // Al abrir la sección (loading ya empieza en true)
    useEffect(() => {
        let alive = true;
        void api
            ?.info()
            .catch(() => null)
            .then((next) => {
                if (!alive) return;
                setInfo(next);
                setLoading(false);
            });
        return () => {
            alive = false;
        };
    }, [api]);

    if (!api) return null;

    const allowFirewall = async () => {
        setBusy("firewall");
        setError(null);
        const result = await api.allowFirewall().catch(() => ({ ok: false, error: "No se pudo crear la regla", info: null }));
        if (result.info) setInfo(result.info);
        if (!result.ok) setError(result.error ?? "No se pudo crear la regla");
        setBusy(null);
    };

    const regenerate = async () => {
        setConfirmToken(false);
        setBusy("token");
        const next = await api.regenerateToken().catch(() => null);
        if (next) setInfo(next);
        setBusy(null);
    };

    const base = info?.address ? `http://${info.address}:${info.port}` : null;
    const pageUrl = base && info ? `${base}/?token=${info.token}` : null;

    return (
        <SettingsGroup
            title="Conexión"
            action={
                <Button isIconOnly size="sm" variant="ghost" aria-label="Volver a comprobar" onPress={() => void refresh()} isDisabled={loading} className="size-6 min-w-0 text-pill-fg/45">
                    <RefreshCw className={`size-3 ${loading ? "animate-spin" : ""}`} />
                </Button>
            }
        >
            {!info ? (
                <p className="flex items-center gap-2 px-3 py-3 text-[11px] text-pill-fg/45">
                    {loading ? <LoaderCircle className="size-3.5 animate-spin" /> : null}
                    {loading ? "Comprobando…" : "No se pudo leer el estado del servidor"}
                </p>
            ) : (
                <>
                    <SettingsRow
                        label="Servidor en la red local"
                        hint={info.listening ? (base ? `${info.address}:${info.port}` : `Puerto ${info.port} · sin red local`) : (info.error ?? "Arrancando…")}
                        icon={Server}
                    >
                        <Chip size="sm" variant="soft" color={info.listening ? "success" : "warning"}>
                            {info.listening ? "Escuchando" : "Sin abrir"}
                        </Chip>
                    </SettingsRow>

                    <SettingsRow
                        label="Firewall de Windows"
                        hint={
                            info.firewall
                                ? "Regla creada: el teléfono puede conectar"
                                : "Sin la regla, Windows bloquea lo que llega del teléfono. Pedirá permiso de administrador"
                        }
                        icon={ShieldCheck}
                    >
                        {info.firewall ? (
                            <Chip size="sm" variant="soft" color="success">Permitido</Chip>
                        ) : (
                            <Button size="sm" variant="secondary" onPress={() => void allowFirewall()} isDisabled={busy !== null} className="h-7 gap-1.5 px-3 text-xs">
                                {busy === "firewall" && <LoaderCircle className="size-3.5 animate-spin" />}
                                Permitir
                            </Button>
                        )}
                    </SettingsRow>
                    {error && <p className="px-3 py-2 text-[11px] text-amber-500">{error}</p>}

                    {pageUrl && (
                        <div className="flex gap-4 px-3 py-3">
                            <QrCode text={pageUrl} />
                            <div className="flex min-w-0 flex-1 flex-col gap-2 text-[11px] leading-relaxed text-pill-fg/55">
                                <p className="flex items-center gap-1.5 font-medium text-pill-fg/80">
                                    <Smartphone className="size-3.5" /> Abrir en el teléfono
                                </p>
                                <p>
                                    Con el teléfono en la <b className="text-pill-fg/80">misma red Wi-Fi</b> que la PC, escanea el código con la cámara: se abre
                                    una página para pasar archivos y textos y enviar avisos al dock, y el token queda guardado en el teléfono.
                                </p>
                                <CopyField label="Página" value={`${base}/`} />
                                <div className="flex items-center gap-2">
                                    <span className="w-24 shrink-0 text-[10px] text-pill-fg/40">Token</span>
                                    <code className="min-w-0 flex-1 truncate rounded-md bg-pill-fg/5 px-2 py-1 font-mono text-[11px] text-pill-fg/75">
                                        {showToken ? info.token : "•".repeat(16)}
                                    </code>
                                    <Button isIconOnly size="sm" variant="ghost" aria-label={showToken ? "Ocultar token" : "Mostrar token"} onPress={() => setShowToken((v) => !v)} className="size-7 min-w-0 text-pill-fg/50 hover:text-pill-fg">
                                        {showToken ? <EyeOff className="size-3.5" /> : <Eye className="size-3.5" />}
                                    </Button>
                                    <CopyButton text={info.token} label="Copiar token" />
                                </div>
                            </div>
                        </div>
                    )}

                    <SettingsRow label="Cambiar el token" hint="Los teléfonos que tenían el anterior dejan de poder conectar" icon={KeyRound}>
                        {confirmToken ? (
                            <>
                                <Button size="sm" variant="ghost" onPress={() => setConfirmToken(false)} className="h-7 px-3 text-xs">Cancelar</Button>
                                <Button size="sm" variant="danger" onPress={() => void regenerate()} className="h-7 px-3 text-xs">Cambiar</Button>
                            </>
                        ) : (
                            <Button size="sm" variant="ghost" onPress={() => setConfirmToken(true)} isDisabled={busy !== null} className="h-7 gap-1.5 px-3 text-xs">
                                {busy === "token" && <LoaderCircle className="size-3.5 animate-spin" />}
                                Cambiar…
                            </Button>
                        )}
                    </SettingsRow>

                    {base && <ShareMenuGuide base={base} token={info.token} shareEnabled={shareEnabled} />}
                    {base && <AutoForwardGuide notifyUrl={`${base}/notify`} token={info.token} />}
                </>
            )}
        </SettingsGroup>
    );
}
