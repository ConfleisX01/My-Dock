import { useState, type FormEvent } from "react";
import { CloudDownload, CloudUpload, Cloud, KeyRound, LoaderCircle, LogOut, RefreshCw, Send, Unlink } from "lucide-react";
import { Button } from "@heroui/react";
import { TimeAgo } from "@/components/TimeAgo";
import { syncNow } from "@/hooks/useCloudSync";
import { getCloudClient, isValidAnonKey, normalizeProjectUrl, sendCloudTest, sendFunctionUrl } from "@/lib/cloud";
import { backupSettings, restoreSettings } from "@/lib/cloud-backup";
import { useCloudStore, type CloudConnection, type CloudSyncState } from "@/stores/cloud.store";
import { CopyField } from "./PhoneConnection";
import { SectionHeader } from "./SectionHeader";
import { SettingsGroup, SettingsRow, SettingsSwitch } from "./SettingsControls";

const CONNECTION: Record<CloudConnection, { label: string; dot: string }> = {
    off: { label: "Desactivada", dot: "bg-pill-fg/25" },
    "signed-out": { label: "Falta entrar con tu usuario", dot: "bg-amber-400" },
    connecting: { label: "Conectando…", dot: "bg-amber-400 animate-pulse" },
    connected: { label: "Recibiendo en tiempo real", dot: "bg-emerald-400" },
    error: { label: "Sin conexión, reintentando", dot: "bg-amber-500" },
};

const SYNC: Record<CloudSyncState, { label: string; dot: string }> = {
    off: { label: "Sin sincronizar", dot: "bg-pill-fg/25" },
    syncing: { label: "Sincronizando…", dot: "bg-amber-400 animate-pulse" },
    synced: { label: "Al día", dot: "bg-emerald-400" },
    error: { label: "No se pudo sincronizar", dot: "bg-red-400" },
};

const field = "min-w-0 rounded-lg bg-pill-fg/5 px-2.5 py-1.5 text-xs outline-none placeholder:text-pill-fg/30 focus:bg-pill-fg/10";
const primary = "h-7 gap-1.5 rounded-lg bg-pill-accent px-3 text-xs text-pill-on-accent";
const ghost = "h-7 gap-1.5 rounded-lg px-2.5 text-xs text-pill-fg/60 hover:bg-pill-fg/10 hover:text-pill-fg";

/**
 * Nube (Supabase): avisos por internet, sin estar en la red de la PC. Pasos: el proyecto (URL y
 * anon key), entrar con tu usuario y dar al teléfono la dirección de la Edge Function.
 */
export function CloudSection() {
    const projectUrl = useCloudStore((s) => s.projectUrl);
    const anonKey = useCloudStore((s) => s.anonKey);

    return (
        <div className="flex flex-col gap-4">
            <SectionHeader title="Nube" description="Avisos del teléfono por internet con Supabase, aunque no esté en la red de la PC" />
            {projectUrl && anonKey ? <Connected projectUrl={projectUrl} anonKey={anonKey} /> : <ProjectForm />}
        </div>
    );
}

function ProjectForm() {
    const setProject = useCloudStore((s) => s.setProject);
    const [url, setUrl] = useState("");
    const [key, setKey] = useState("");
    const normalized = normalizeProjectUrl(url);
    const valid = normalized !== null && isValidAnonKey(key);

    const submit = (e: FormEvent) => {
        e.preventDefault();
        if (valid) setProject(normalized, key.trim());
    };

    return (
        <SettingsGroup title="Proyecto de Supabase">
            <form onSubmit={submit} className="flex flex-col gap-2 p-3">
                <p className="text-[11px] text-pill-fg/45">
                    En Supabase › Project Settings › API: la URL del proyecto y la anon key (es pública; lo que protege los datos son las políticas de la tabla).
                </p>
                <input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://xxxx.supabase.co" aria-label="URL del proyecto" className={field} />
                <input value={key} onChange={(e) => setKey(e.target.value)} placeholder="anon key (eyJ… o sb_publishable_…)" aria-label="Anon key" className={`${field} font-mono`} />
                <div className="flex justify-end">
                    <Button type="submit" size="sm" isDisabled={!valid} className={primary}>
                        <Cloud className="size-3.5" />
                        Guardar
                    </Button>
                </div>
            </form>
        </SettingsGroup>
    );
}

function Connected({ projectUrl, anonKey }: { projectUrl: string; anonKey: string }) {
    const enabled = useCloudStore((s) => s.enabled);
    const connection = useCloudStore((s) => s.connection);
    const email = useCloudStore((s) => s.email);
    const lastError = useCloudStore((s) => s.lastError);
    const setEnabled = useCloudStore((s) => s.setEnabled);
    const setProject = useCloudStore((s) => s.setProject);
    const [busy, setBusy] = useState(false);
    const [result, setResult] = useState<string | null>(null);
    const status = CONNECTION[enabled ? connection : "off"];
    const client = getCloudClient(projectUrl, anonKey);

    const test = async () => {
        setBusy(true);
        const error = await sendCloudTest(client);
        setBusy(false);
        setResult(error ? `No se pudo: ${error}` : "Enviado: debería salir en la isla en un momento");
    };

    const forget = async () => {
        await client.auth.signOut({ scope: "local" });
        setProject(null, null);
    };

    return (
        <>
            <SettingsGroup title="Conexión">
                <SettingsRow label="Recibir avisos de la nube" hint={new URL(projectUrl).host} icon={Cloud}>
                    <SettingsSwitch label="Recibir avisos de la nube" isSelected={enabled} onChange={setEnabled} />
                </SettingsRow>
                <SettingsRow label={status.label} hint={lastError ?? email ?? undefined}>
                    <span className={`size-2 rounded-full ${status.dot}`} />
                </SettingsRow>
            </SettingsGroup>

            {enabled && connection === "signed-out" && <SignInForm projectUrl={projectUrl} anonKey={anonKey} />}

            {email && <SyncGroup projectUrl={projectUrl} anonKey={anonKey} />}

            {email && (
                <SettingsGroup title="Para el teléfono">
                    <div className="flex flex-col gap-2 p-3">
                        <p className="text-[11px] text-pill-fg/45">
                            En MacroDroid, Tasker o HTTP Shortcuts: POST a esta dirección con <code>Authorization: Bearer</code> y tu
                            DOCK_SEND_TOKEN, y el mismo JSON que en la red local (title, message, source, variant).
                        </p>
                        <CopyField label="Dirección" value={sendFunctionUrl(projectUrl)} />
                        <div className="flex items-center justify-between gap-2">
                            <span className="truncate text-[10px] text-pill-fg/40">{result}</span>
                            <Button size="sm" variant="ghost" onPress={() => void test()} isDisabled={busy} className={ghost}>
                                {busy ? <LoaderCircle className="size-3.5 animate-spin" /> : <Send className="size-3.5" />}
                                Enviar prueba
                            </Button>
                        </div>
                    </div>
                </SettingsGroup>
            )}

            <div className="flex justify-end gap-1">
                {email && (
                    <Button size="sm" variant="ghost" onPress={() => void client.auth.signOut({ scope: "local" })} className={ghost}>
                        <LogOut className="size-3.5" />
                        Cerrar sesión
                    </Button>
                )}
                <Button size="sm" variant="ghost" onPress={() => void forget()} className={`${ghost} hover:text-red-400`}>
                    <Unlink className="size-3.5" />
                    Cambiar de proyecto
                </Button>
            </div>
        </>
    );
}

function SignInForm({ projectUrl, anonKey }: { projectUrl: string; anonKey: string }) {
    const [email, setEmail] = useState("");
    const [password, setPassword] = useState("");
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);

    const submit = async (e: FormEvent) => {
        e.preventDefault();
        setBusy(true);
        setError(null);
        const { error } = await getCloudClient(projectUrl, anonKey).auth.signInWithPassword({ email: email.trim(), password });
        setBusy(false);
        if (error) setError(error.message);
        else setPassword(""); // la sesión la recoge useCloudInbox (onAuthStateChange)
    };

    return (
        <SettingsGroup title="Tu usuario">
            <form onSubmit={(e) => void submit(e)} className="flex flex-col gap-2 p-3">
                <p className="text-[11px] text-pill-fg/45">
                    El que creaste en Supabase › Authentication › Users. La contraseña no se guarda: el dock guarda solo la sesión.
                </p>
                <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="correo" aria-label="Correo" autoComplete="username" className={field} />
                <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="contraseña" aria-label="Contraseña" autoComplete="current-password" className={field} />
                <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-[10px] text-red-400">{error}</span>
                    <Button type="submit" size="sm" isDisabled={busy || !email.trim() || !password} className={primary}>
                        {busy ? <LoaderCircle className="size-3.5 animate-spin" /> : <KeyRound className="size-3.5" />}
                        Entrar
                    </Button>
                </div>
            </form>
        </SettingsGroup>
    );
}

/** Notas, tareas, recordatorios y apps por probar (automático) y respaldo de ajustes (a mano) */
function SyncGroup({ projectUrl, anonKey }: { projectUrl: string; anonKey: string }) {
    const syncEnabled = useCloudStore((s) => s.syncEnabled);
    const sync = useCloudStore((s) => s.sync);
    const syncError = useCloudStore((s) => s.syncError);
    const lastSyncAt = useCloudStore((s) => s.lastSyncAt);
    const setSyncEnabled = useCloudStore((s) => s.setSyncEnabled);
    const [busy, setBusy] = useState<"backup" | "restore" | null>(null);
    const [confirmRestore, setConfirmRestore] = useState(false);
    const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
    const status = SYNC[syncEnabled ? sync : "off"];

    const run = async (kind: "backup" | "restore") => {
        setBusy(kind);
        setResult(null);
        const client = getCloudClient(projectUrl, anonKey);
        const error = kind === "backup" ? await backupSettings(client) : await restoreSettings(client);
        setBusy(null);
        setConfirmRestore(false);
        if (error) setResult({ ok: false, text: `No se pudo: ${error}` });
        else setResult({ ok: true, text: kind === "backup" ? "Ajustes respaldados" : "Ajustes restaurados" });
    };

    return (
        <SettingsGroup title="Sincronización">
            <SettingsRow label="Notas, tareas, recordatorios y apps" hint="Se cargan del servidor y se suben solos al cambiar" icon={RefreshCw}>
                <SettingsSwitch label="Sincronizar notas, tareas, recordatorios y apps" isSelected={syncEnabled} onChange={setSyncEnabled} />
            </SettingsRow>
            {syncEnabled && (
                <SettingsRow label={status.label} hint={sync === "error" ? (syncError ?? undefined) : undefined}>
                    <div className="flex items-center gap-2">
                        {lastSyncAt && sync !== "syncing" && (
                            <span className="text-[10px] text-pill-fg/40">
                                <TimeAgo at={lastSyncAt} />
                            </span>
                        )}
                        <span className={`size-2 rounded-full ${status.dot}`} />
                        <Button size="sm" variant="ghost" isIconOnly aria-label="Sincronizar ahora" onPress={() => syncNow()} isDisabled={sync === "syncing"} className="size-7 min-w-0 rounded-lg text-pill-fg/60 hover:bg-pill-fg/10 hover:text-pill-fg">
                            <RefreshCw className={`size-3.5 ${sync === "syncing" ? "animate-spin" : ""}`} />
                        </Button>
                    </div>
                </SettingsRow>
            )}
            <div className="flex flex-col gap-2 p-3">
                <p className="text-[11px] text-pill-fg/45">
                    Ajustes (tema, reloj, apps fijadas, calendarios, modo juego…): se respaldan y restauran a mano. Restaurar reemplaza los de esta PC.
                </p>
                <div className="flex items-center justify-between gap-2">
                    <span className={`truncate text-[10px] ${result?.ok === false ? "text-red-400" : "text-pill-fg/40"}`}>{result?.text}</span>
                    <div className="flex shrink-0 gap-1">
                        <Button size="sm" variant="ghost" onPress={() => void run("backup")} isDisabled={busy !== null} className={ghost}>
                            {busy === "backup" ? <LoaderCircle className="size-3.5 animate-spin" /> : <CloudUpload className="size-3.5" />}
                            Respaldar
                        </Button>
                        <Button
                            size="sm"
                            variant="ghost"
                            onPress={() => (confirmRestore ? void run("restore") : setConfirmRestore(true))}
                            isDisabled={busy !== null}
                            className={`${ghost} ${confirmRestore ? "text-amber-400" : ""}`}
                        >
                            {busy === "restore" ? <LoaderCircle className="size-3.5 animate-spin" /> : <CloudDownload className="size-3.5" />}
                            {confirmRestore ? "¿Reemplazar?" : "Restaurar"}
                        </Button>
                    </div>
                </div>
            </div>
        </SettingsGroup>
    );
}
