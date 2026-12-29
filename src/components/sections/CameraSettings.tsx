import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { Cctv, LoaderCircle, Trash2, Video } from "lucide-react";
import { Button } from "@heroui/react";
import { cameraFail, noteCamera, refreshCamera } from "@/lib/camera";
import { dock, inSettingsWindow } from "@/lib/settings-link";
import { usePackagesStore } from "@/stores/packages.store";
import type { CameraConfig } from "@/types/camera";
import { emailField } from "./EmailScriptGroup";
import { SettingsGroup, SettingsRow, SettingsSwitch } from "./SettingsControls";

const primary = "h-7 gap-1.5 rounded-lg bg-pill-accent px-3 text-xs text-pill-on-accent";
const ghost = "h-7 gap-1.5 rounded-lg px-2.5 text-xs text-pill-fg/60 hover:bg-pill-fg/10 hover:text-pill-fg";

interface Form {
    host: string;
    port: string;
    user: string;
    password: string;
    channel: string;
}

const formOf = (c: CameraConfig | null): Form => ({ host: c?.host ?? "", port: String(c?.port || 80), user: c?.user ?? "", password: "", channel: String(c?.channel || 1) });

/** Lo que dice debajo del formulario: de dónde salen los datos y si la cámara los aceptó */
function statusOf(c: CameraConfig | null): { text: string; warn?: boolean } {
    if (!c || !c.source) return { text: "Sin datos todavía" };
    if (c.rejected) return { text: "La cámara no aceptó el usuario o la contraseña: el dock dejó de intentar hasta que los cambies", warn: true };
    if (c.source === "env") return { text: "Con los de .env.local (solo en desarrollo); guárdalos aquí para la versión instalada" };
    if (!c.hasPassword) return { text: "Escribe la contraseña otra vez: la guardada no se pudo leer en esta PC", warn: true };
    return { text: "Guardados en esta PC; la contraseña va cifrada con tu usuario de Windows" };
}

async function sizeOf(url: string) {
    const img = new Image();
    img.src = url;
    await img.decode().catch(() => undefined);
    return img.naturalWidth ? `${img.naturalWidth}×${img.naturalHeight}` : "?";
}

function Field({ label, children }: { label: string; children: ReactNode }) {
    return (
        <label className="flex min-w-0 flex-col gap-1 text-[10px] font-medium text-pill-fg/55">
            {label}
            {children}
        </label>
    );
}

/**
 * Configuración › Paquetes › Cámara de la entrada: si sale en las tarjetas, los datos del XVR
 * (src-tauri/src/camera.rs) y una foto de prueba. Las tarjetas de prueba con la cámara están en
 * «Probar las tarjetas» (`onReady` le dice a la página si ya se pueden probar).
 */
export function CameraSettings({ onReady }: { onReady: (ready: boolean) => void }) {
    const enabled = usePackagesStore((s) => s.settings.camera);
    const setSettings = usePackagesStore((s) => s.setSettings);
    const [config, setConfig] = useState<CameraConfig | null>(null);
    const [form, setForm] = useState<Form>(formOf(null));
    const [busy, setBusy] = useState(false);
    const [photo, setPhoto] = useState<{ url: string; text: string } | null>(null);
    const [error, setError] = useState<string | null>(null);
    const api = window.dockApi?.camera;

    const take = (c: CameraConfig) => {
        setConfig(c);
        setForm(formOf(c));
        noteCamera(c);
        // La usa el dock al sacar la tarjeta
        if (inSettingsWindow()) void dock.noteCamera(c);
        onReady(c.configured && !c.rejected);
    };

    useEffect(() => {
        let alive = true;
        void refreshCamera().then((c) => {
            if (alive && c) take(c);
        });
        return () => {
            alive = false;
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps -- solo al abrir la página
    }, []);

    // La foto de prueba anterior se suelta al cambiarla o al salir
    useEffect(() => () => {
        if (photo) URL.revokeObjectURL(photo.url);
    }, [photo]);

    const saved = formOf(config);
    const dirty = form.password !== "" || (["host", "port", "user", "channel"] as const).some((k) => form[k].trim() !== saved[k]);
    const set = (key: keyof Form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [key]: e.target.value }));

    const test = async (e: FormEvent) => {
        e.preventDefault();
        if (!api) return;
        setBusy(true);
        setError(null);
        setPhoto(null);
        try {
            if (dirty || !config?.source) {
                take(await api.save({ host: form.host.trim(), port: Number(form.port) || 0, user: form.user.trim(), password: form.password || null, channel: Number(form.channel) || 0 }));
            }
            const started = performance.now();
            const bytes = await api.snapshot();
            const ms = Math.round(performance.now() - started);
            const url = URL.createObjectURL(new Blob([bytes], { type: "image/jpeg" }));
            setPhoto({ url, text: `Foto de ${await sizeOf(url)} en ${ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`}` });
        } catch (err) {
            // Al guardar rechaza con el porqué (texto); una foto, con { code, message }
            setError(cameraFail(err).message);
            const c = await refreshCamera();
            if (c) {
                if (inSettingsWindow()) void dock.noteCamera(c);
                setConfig(c);
                onReady(c.configured && !c.rejected);
            }
        } finally {
            setBusy(false);
        }
    };

    const clear = async () => {
        if (!api) return;
        setPhoto(null);
        setError(null);
        take(await api.clear());
    };

    const status = statusOf(config);
    return (
        <SettingsGroup title="Cámara de la entrada">
            <SettingsRow label="Mostrar la cámara" hint="Cuando el repartidor está cerca o en tu puerta" icon={Cctv}>
                <SettingsSwitch label="Mostrar la cámara de la entrada en las tarjetas" isSelected={enabled} onChange={(camera) => setSettings({ camera })} />
            </SettingsRow>
            <form onSubmit={(e) => void test(e)} className="flex flex-col gap-2 px-3 py-2.5">
                <div className="grid grid-cols-[1fr_76px] gap-2">
                    <Field label="Dirección del XVR">
                        <input value={form.host} onChange={set("host")} placeholder="192.168.1.108" spellCheck={false} autoComplete="off" className={emailField} />
                    </Field>
                    <Field label="Puerto">
                        <input value={form.port} onChange={set("port")} inputMode="numeric" placeholder="80" autoComplete="off" className={emailField} />
                    </Field>
                    <Field label="Usuario">
                        <input value={form.user} onChange={set("user")} spellCheck={false} autoComplete="off" className={emailField} />
                    </Field>
                    <Field label="Canal">
                        <input value={form.channel} onChange={set("channel")} inputMode="numeric" placeholder="1" autoComplete="off" className={emailField} />
                    </Field>
                </div>
                <Field label="Contraseña">
                    <input
                        type="password"
                        value={form.password}
                        onChange={set("password")}
                        placeholder={config?.source === "saved" && config.hasPassword ? "Guardada (escribe otra para cambiarla)" : "La del usuario del XVR"}
                        autoComplete="new-password"
                        className={emailField}
                    />
                </Field>
                <p className={`text-[10px] leading-relaxed ${status.warn ? "text-amber-400" : "text-pill-fg/45"}`}>{status.text}</p>
                <div className="flex items-center justify-end gap-1">
                    {config?.source === "saved" && (
                        <Button size="sm" variant="ghost" onPress={() => void clear()} isDisabled={busy} className={`${ghost} hover:text-red-400`}>
                            <Trash2 className="size-3.5" />
                            Quitar
                        </Button>
                    )}
                    <Button type="submit" size="sm" isDisabled={busy || !api || !form.host.trim() || !form.user.trim()} className={primary}>
                        {busy ? <LoaderCircle className="size-3.5 animate-spin" /> : <Video className="size-3.5" />}
                        {dirty || !config?.source ? "Guardar y probar" : "Probar"}
                    </Button>
                </div>
                {error && <p className="text-[11px] text-red-400">{error}</p>}
                {photo && (
                    <figure className="flex flex-col gap-1.5">
                        {/* Como en la tarjeta: 16:9 (la foto del XVR viene aplastada) */}
                        <img src={photo.url} alt="Foto de prueba de la cámara de la entrada" className="aspect-video w-full rounded-xl object-fill ring-1 ring-pill-fg/10" />
                        <figcaption className="text-[10px] text-pill-fg/50">{photo.text}</figcaption>
                    </figure>
                )}
            </form>
            <div className="flex flex-col gap-2 px-3 pb-3 text-[11px] leading-relaxed text-pill-fg/55">
                <p>
                    Un XVR o NVR Dahua (o uno con su mismo sistema) en la misma red que la PC. Con el repartidor cerca, la tarjeta muestra la cámara
                    debajo de la ruta; en tu puerta, la cámara sale grande y la tarjeta se queda 30 segundos.
                </p>
                <p>
                    Se ve a saltos: el XVR prepara poco más de una foto por segundo. Si se ve pequeña, prueba subir en el XVR la resolución del
                    substream de esa cámara (la foto sale del mismo tamaño). Usa un usuario del XVR que solo pueda ver: si no acepta el usuario o la
                    contraseña, el dock deja de intentar, porque los Dahua bloquean la cuenta tras varios fallos.
                </p>
            </div>
        </SettingsGroup>
    );
}
