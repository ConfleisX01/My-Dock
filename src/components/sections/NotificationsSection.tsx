import { useRef, useState } from "react";
import {
    BellRing, CheckCircle2, Clock3, FileAudio, Flag, Layers, ListChecks, LoaderCircle, MessageSquare, Moon, Play, RefreshCcw, Repeat2, Settings2,
    ShieldAlert, Smartphone, Sparkles, Trash2, Upload, Volume2, XCircle,
} from "lucide-react";
import { Button, Chip } from "@heroui/react";
import { AppAvatar } from "@/components/notification/AppAvatar";
import { IslandSurface } from "@/components/notification/IslandSurface";
import { formatAgo, useAccent } from "@/components/notification/accent";
import { DND_OPTIONS, dndUntilLabel, endDnd, startDnd } from "@/lib/dnd";
import { playNotificationSound } from "@/lib/sound";
import { useDndStore } from "@/stores/dnd.store";
import { useNotificationMetaStore } from "@/stores/notification-meta.store";
import { useNotificationStore, type KnownApp } from "@/stores/notification.store";
import { useScreenPanelStore } from "@/stores/screen-panel.store";
import { DEFAULT_NOTIFICATIONS, useSettingsStore, type NotificationEffect } from "@/stores/settings.store";
import { TOAST_ID, useToastStore } from "@/stores/toast.store";
import { useWidgetsStore } from "@/stores/widgets.store";
import type { AppRuleLevel, NotificationsStatus } from "@/types/notification";
import { BankAlertSettings } from "./BankAlertSettings";
import { SectionHeader } from "./SectionHeader";
import { ResetButton, Segmented, SettingsGroup, SettingsRow, SettingsSlider, SettingsSwitch } from "./SettingsControls";

const DURATIONS = [3000, 5000, 8000, 12000];

const SAMPLE = { title: "Ana López", message: "¿Sigue en pie lo de mañana?", source: "WhatsApp", variant: "default" as const };

// Vista previa del aviso con el efecto elegido; "Repetir" vuelve a lanzar la animación de llegada
function EffectPreview({ effect, dimmed }: { effect: NotificationEffect; dimmed: boolean }) {
    const [replay, setReplay] = useState(0);
    const accent = useAccent(SAMPLE);

    return (
        <div className="relative flex flex-col items-center gap-3 overflow-hidden rounded-xl bg-[radial-gradient(circle_at_50%_0%,color-mix(in_srgb,var(--pill-fg)_6%,transparent),transparent_70%)] px-6 pb-3 pt-8">
            <div
                key={replay}
                className={`relative isolate w-[380px] rounded-[34px] text-white transition-opacity ${dimmed ? "opacity-30" : ""}`}
                style={{ animation: "island-drop 0.6s cubic-bezier(0.2, 1.4, 0.4, 1) both" }}
            >
                <IslandSurface accent={accent} effect={effect} replayKey={replay}>
                    <div className="flex h-16 items-center gap-3 pl-3 pr-5">
                        <AppAvatar source={SAMPLE.source} accent={accent} size={40} pop key={replay} />
                        <div className="min-w-0 flex-1 leading-tight">
                            <p className="truncate text-sm font-semibold">{SAMPLE.title}</p>
                            <p className="mt-0.5 truncate text-xs text-white/65">{SAMPLE.message}</p>
                        </div>
                        <div className="flex shrink-0 flex-col items-end gap-1 text-[10px] leading-tight">
                            <span className="font-semibold" style={{ color: accent }}>{SAMPLE.source}</span>
                            <span className="text-white/45">ahora</span>
                        </div>
                    </div>
                </IslandSurface>
            </div>
            <Button variant="ghost" size="sm" onPress={() => setReplay((r) => r + 1)} className="h-6 gap-1 px-2 text-[11px] text-pill-fg/50 hover:text-pill-fg">
                <Repeat2 className="size-3" />
                Repetir llegada
            </Button>
        </div>
    );
}

const STATUS: Record<NotificationsStatus, { label: string; hint: string; icon: typeof CheckCircle2; color: string }> = {
    ready: { label: "Leyendo notificaciones de Windows", hint: "El dock recibe todo lo que llega al centro de notificaciones", icon: CheckCircle2, color: "text-emerald-400" },
    starting: { label: "Conectando con Windows…", hint: "El lector de notificaciones se está iniciando", icon: LoaderCircle, color: "text-pill-fg/50 animate-spin" },
    denied: { label: "Permiso denegado", hint: "Windows no deja leer las notificaciones: actívalo en Privacidad", icon: ShieldAlert, color: "text-amber-400" },
    error: { label: "El lector falló al iniciar", hint: "Falta registrar la identidad del helper (requiere el Modo de desarrollador)", icon: XCircle, color: "text-red-400" },
    missing: { label: "Lector no disponible", hint: "Compila el helper con helper/build.ps1", icon: XCircle, color: "text-red-400" },
};

// Cómo hacer que solo se vean los avisos del dock
// Registra la identidad de paquete del helper: sin ella Windows no deja leer las notificaciones
function RegisterIdentityButton() {
    const [state, setState] = useState<{ busy: boolean; result?: { ok: boolean; message: string } }>({ busy: false });
    const api = window.dockApi;

    const register = async () => {
        if (!api) return;
        setState({ busy: true });
        setState({ busy: false, result: await api.registerHelperIdentity() });
    };

    return (
        <div className="flex flex-col items-end gap-1">
            <Button variant="secondary" size="sm" isDisabled={!api || state.busy} onPress={register} className="h-7 gap-1.5 px-3 text-xs">
                {state.busy && <LoaderCircle className="size-3.5 animate-spin" />}
                Registrar identidad
            </Button>
            {state.result && (
                <span className={`max-w-72 text-right text-[10px] ${state.result.ok ? "text-emerald-400" : "text-red-400"}`}>
                    {state.result.ok ? "Listo: reiniciando el lector…" : state.result.message}
                </span>
            )}
        </div>
    );
}

function WindowsReplacement() {
    const status = useNotificationMetaStore((s) => s.status);
    const info = STATUS[status];
    const StatusIcon = info.icon;
    const api = window.dockApi;

    return (
        <SettingsGroup title="Reemplazar los avisos de Windows">
            <SettingsRow label={info.label} hint={info.hint} icon={StatusIcon}>
                {status === "error" && <RegisterIdentityButton />}
                {status === "denied" && (
                    <Button variant="secondary" size="sm" onPress={() => api?.openSettings("privacy")} className="h-7 px-3 text-xs">
                        Dar permiso
                    </Button>
                )}
            </SettingsRow>
            <div className="flex flex-col gap-2.5 px-3 py-3 text-xs text-pill-fg/70">
                <p className="text-pill-fg/50">
                    Windows sigue mostrando sus propios banners. Para ver solo los del dock, apágalos sin quitar las notificaciones:
                </p>
                <ol className="flex flex-col gap-1.5">
                    {[
                        <>Abre <b className="text-pill-fg/90">Configuración › Sistema › Notificaciones</b>.</>,
                        <>Entra en cada app (WhatsApp, Enlace móvil, Discord…) y desactiva <b className="text-pill-fg/90">Mostrar banners de notificación</b>.</>,
                        <>Deja activado <b className="text-pill-fg/90">Mostrar notificaciones en el centro de notificaciones</b>: de ahí las lee el dock.</>,
                    ].map((step, i) => (
                        <li key={i} className="flex gap-2">
                            <span className="flex size-4 shrink-0 items-center justify-center rounded-full bg-pill-fg/10 text-[10px] font-semibold tabular-nums">
                                {i + 1}
                            </span>
                            <span>{step}</span>
                        </li>
                    ))}
                </ol>
                <p className="text-[11px] text-pill-fg/40">
                    Alternativa: activar <b>No molestar</b> oculta todos los banners de golpe; las notificaciones siguen llegando al centro. Comprueba que el dock las recibe antes de dejarlo así.
                </p>
                <div className="flex gap-2 pt-1">
                    <Button variant="secondary" size="sm" isDisabled={!api} onPress={() => api?.openSettings("notifications")} className="h-7 gap-1.5 px-3 text-xs">
                        <Settings2 className="size-3.5" />
                        Abrir ajustes de notificaciones
                    </Button>
                    <Button variant="ghost" size="sm" isDisabled={!api} onPress={() => api?.openSettings("focus")} className="h-7 px-3 text-xs">
                        No molestar
                    </Button>
                </div>
            </div>
        </SettingsGroup>
    );
}

const LEVELS: { value: AppRuleLevel; label: string }[] = [
    { value: "ignore", label: "Ignorar" },
    { value: "quiet", label: "Silencio" },
    { value: "normal", label: "Normal" },
    { value: "priority", label: "Prioridad" },
];

const LEVEL_HINT: Record<AppRuleLevel, string> = {
    ignore: "No se guarda ni se avisa",
    quiet: "Solo al historial, sin aviso ni sonido",
    normal: "Según los ajustes de arriba",
    priority: "Aviso fijo hasta que lo atiendas",
};

function AppRuleRow({ appKeyId, app }: { appKeyId: string; app: KnownApp }) {
    const icon = useNotificationMetaStore((s) => (app.appId ? s.icons[app.appId] : undefined));
    const accent = useAccent({ source: app.name }, icon);
    const level = useSettingsStore((s) => s.notifications.rules[appKeyId] ?? "normal");
    const setNotifications = useSettingsStore((s) => s.setNotifications);
    const forgetApp = useNotificationStore((s) => s.forgetApp);

    const setLevel = (value: AppRuleLevel) => {
        const rules = { ...useSettingsStore.getState().notifications.rules };
        if (value === "normal") delete rules[appKeyId];
        else rules[appKeyId] = value;
        setNotifications({ rules });
    };

    return (
        <div className="flex min-h-12 items-center gap-2.5 px-3 py-2 text-xs">
            <AppAvatar icon={icon} source={app.name} accent={accent} size={28} />
            <div className="min-w-0 flex-1">
                <p className="truncate text-pill-fg/80">{app.name}</p>
                <p className="truncate text-[10px] text-pill-fg/35">
                    {LEVEL_HINT[level]} · {app.total} {app.total === 1 ? "aviso" : "avisos"} · último {formatAgo(app.lastSeen)}
                </p>
            </div>
            <Segmented<AppRuleLevel> label={`Regla para ${app.name}`} value={level} onChange={setLevel} options={LEVELS} />
            <Button
                isIconOnly
                variant="ghost"
                size="sm"
                aria-label={`Olvidar ${app.name}`}
                onPress={() => {
                    setLevel("normal");
                    forgetApp(appKeyId);
                }}
                className="size-6 min-w-0 text-pill-fg/30 hover:text-red-400"
            >
                <Trash2 className="size-3.5" />
            </Button>
        </div>
    );
}

function AppRules() {
    const apps = useNotificationStore((s) => s.apps);
    const entries = Object.entries(apps).sort(([, a], [, b]) => b.lastSeen - a.lastSeen);

    return (
        <SettingsGroup
            title="Reglas por aplicación"
            action={<span className="flex items-center gap-1 text-[10px] text-pill-fg/30"><Flag className="size-3" /> Prioridad no caduca</span>}
        >
            {entries.length === 0 ? (
                <p className="px-3 py-5 text-center text-[11px] text-pill-fg/35">
                    Las apps aparecerán aquí en cuanto envíen su primera notificación
                </p>
            ) : (
                entries.map(([key, app]) => <AppRuleRow key={key} appKeyId={key} app={app} />)
            )}
        </SettingsGroup>
    );
}

/** No molestar: activarlo desde aquí y cómo se comporta (ver lib/dnd.ts). */
function DndSettings() {
    const active = useDndStore((s) => s.active);
    const until = useDndStore((s) => s.until);
    const silenced = useDndStore((s) => s.suppressed.length);
    const settings = useSettingsStore((s) => s.notifications);
    const setNotifications = useSettingsStore((s) => s.setNotifications);

    return (
        <SettingsGroup
            title="No molestar"
            action={active && <span className="text-[10px] text-violet-400">Activado {dndUntilLabel(until)}</span>}
        >
            <SettingsRow
                label={active ? `Activado${silenced > 0 ? ` · ${silenced} sin avisar` : ""}` : "No molestar"}
                hint="Sin sonido ni isla; las notificaciones se siguen guardando en la lista"
                icon={Moon}
            >
                {active ? (
                    <Button variant="ghost" size="sm" onPress={() => endDnd()} className="h-7 px-2.5 text-xs text-pill-fg/70 hover:text-pill-fg">
                        Desactivar
                    </Button>
                ) : (
                    <div className="flex gap-1">
                        {DND_OPTIONS.map(({ value, label }) => (
                            <Button
                                key={label}
                                variant="ghost"
                                size="sm"
                                onPress={() => startDnd(value)}
                                className="h-7 rounded-full bg-pill-fg/5 px-2.5 text-[11px] font-normal text-pill-fg/80 hover:bg-violet-500/20 hover:text-pill-fg"
                            >
                                {label}
                            </Button>
                        ))}
                    </div>
                )}
            </SettingsRow>
            <SettingsRow label="Dejar pasar las prioritarias" hint="Las apps marcadas con prioridad siguen avisando y sonando" icon={Flag}>
                <SettingsSwitch
                    label="Dejar pasar las prioritarias"
                    isSelected={settings.dndAllowPriority}
                    onChange={(dndAllowPriority) => setNotifications({ dndAllowPriority })}
                />
            </SettingsRow>
            <SettingsRow label="Resumen al terminar" hint="Un aviso con cuántas llegaron y de qué apps" icon={ListChecks}>
                <SettingsSwitch
                    label="Resumen al terminar"
                    isSelected={settings.dndSummary}
                    onChange={(dndSummary) => setNotifications({ dndSummary })}
                />
            </SettingsRow>
        </SettingsGroup>
    );
}

export function NotificationsSection() {
    const settings = useSettingsStore((s) => s.notifications);
    const setNotifications = useSettingsStore((s) => s.setNotifications);
    const setNotificationSound = useSettingsStore((s) => s.setNotificationSound);
    const fileInput = useRef<HTMLInputElement>(null);
    const [soundError, setSoundError] = useState<string | null>(null);

    const pickSound = async (file: File | null) => {
        setSoundError(null);
        try {
            await setNotificationSound(file);
        } catch (err) {
            setSoundError(err instanceof Error ? err.message : "No se pudo cargar el audio");
        }
    };

    const testSound = () => void playNotificationSound(settings);

    // Lanza un aviso real con los ajustes actuales (no entra al historial)
    const testToast = () => {
        if (settings.soundEnabled) testSound();
        if (!settings.toastEnabled) return;
        useToastStore.getState().show({
            id: `test-${Date.now()}`,
            ...SAMPLE,
            title: "Notificación de prueba",
            message: "Así se verán tus notificaciones",
            receivedAt: Date.now(),
        });
        useWidgetsStore.getState().open(TOAST_ID);
    };

    return (
        <div className="flex flex-col gap-4">
            <SectionHeader
                title="Notificaciones"
                description="Avisos emergentes, sonido y qué hacer con cada app"
                action={
                    <div className="flex items-center gap-1">
                        <Button
                            variant="secondary"
                            size="sm"
                            onPress={testToast}
                            isDisabled={!settings.toastEnabled && !settings.soundEnabled}
                            className="h-7 gap-1.5 px-3 text-xs"
                        >
                            <BellRing className="size-3.5" />
                            Probar
                        </Button>
                        <ResetButton onPress={() => setNotifications({ ...DEFAULT_NOTIFICATIONS, rules: settings.rules })} />
                    </div>
                }
            />

            <EffectPreview effect={settings.effect} dimmed={!settings.toastEnabled} />

            <div className="grid grid-cols-2 gap-4">
                <SettingsGroup title="Aviso emergente">
                    <SettingsRow label="Mostrar aviso" hint="Isla en la parte superior" icon={MessageSquare}>
                        <SettingsSwitch
                            label="Mostrar aviso emergente"
                            isSelected={settings.toastEnabled}
                            onChange={(toastEnabled) => setNotifications({ toastEnabled })}
                        />
                    </SettingsRow>
                    <SettingsRow label="Duración" hint="Segundos en pantalla" icon={Clock3} isDisabled={!settings.toastEnabled}>
                        <Segmented<number>
                            label="Duración del aviso"
                            value={settings.durationMs}
                            isDisabled={!settings.toastEnabled}
                            onChange={(durationMs) => setNotifications({ durationMs })}
                            options={DURATIONS.map((ms) => ({ value: ms, label: `${ms / 1000}` }))}
                        />
                    </SettingsRow>
                    <SettingsRow label="Efecto" hint="Cuánto llama la atención" icon={Sparkles} isDisabled={!settings.toastEnabled}>
                        <Segmented<NotificationEffect>
                            label="Efecto de llegada"
                            value={settings.effect}
                            isDisabled={!settings.toastEnabled}
                            onChange={(effect) => setNotifications({ effect })}
                            options={[
                                { value: "subtle", label: "Sutil" },
                                { value: "pulse", label: "Pulso" },
                                { value: "aurora", label: "Aurora" },
                            ]}
                        />
                    </SettingsRow>
                </SettingsGroup>

                <SettingsGroup title="Sonido">
                    <SettingsRow label="Reproducir sonido" icon={Volume2}>
                        <SettingsSwitch
                            label="Reproducir sonido"
                            isSelected={settings.soundEnabled}
                            onChange={(soundEnabled) => setNotifications({ soundEnabled })}
                        />
                    </SettingsRow>
                    <SettingsRow label="Volumen" isDisabled={!settings.soundEnabled}>
                        <SettingsSlider
                            label="Volumen"
                            value={Math.round(settings.volume * 100)}
                            isDisabled={!settings.soundEnabled}
                            onChange={(v) => setNotifications({ volume: v / 100 })}
                            format={(v) => `${v}%`}
                            className="w-36"
                        />
                    </SettingsRow>
                    <SettingsRow
                        label={settings.soundName ?? "Tono predeterminado"}
                        hint={settings.sound ? "Audio propio · máx. 2 MB" : "Dos notas generadas por la app"}
                        icon={FileAudio}
                        isDisabled={!settings.soundEnabled}
                    >
                        <Button variant="ghost" size="sm" isIconOnly aria-label="Escuchar tono" isDisabled={!settings.soundEnabled} onPress={testSound}>
                            <Play className="size-3.5" />
                        </Button>
                        <Button
                            variant="ghost"
                            size="sm"
                            isIconOnly
                            aria-label="Elegir audio"
                            isDisabled={!settings.soundEnabled}
                            onPress={() => fileInput.current?.click()}
                        >
                            <Upload className="size-3.5" />
                        </Button>
                        {settings.sound && (
                            <Button
                                variant="danger-soft"
                                size="sm"
                                isIconOnly
                                aria-label="Volver al tono predeterminado"
                                isDisabled={!settings.soundEnabled}
                                onPress={() => pickSound(null)}
                            >
                                <Trash2 className="size-3.5" />
                            </Button>
                        )}
                        <input
                            ref={fileInput}
                            type="file"
                            accept="audio/*"
                            hidden
                            onChange={(e) => {
                                const file = e.target.files?.[0];
                                if (file) void pickSound(file);
                                e.target.value = ""; // permite volver a elegir el mismo archivo
                            }}
                        />
                    </SettingsRow>
                </SettingsGroup>
            </div>

            <DndSettings />

            <BankAlertSettings />

            <SettingsGroup title="Lista">
                <SettingsRow label="Agrupar por app" hint="Los avisos de cada app se apilan; se despliegan al tocar la cabecera" icon={Layers}>
                    <SettingsSwitch
                        label="Agrupar por app"
                        isSelected={settings.groupByApp}
                        onChange={(groupByApp) => setNotifications({ groupByApp })}
                    />
                </SettingsRow>
            </SettingsGroup>
            {soundError && <p className="-mt-2 px-1 text-[11px] text-red-400">{soundError}</p>}

            <SettingsGroup title="Centro de notificaciones de Windows">
                <SettingsRow
                    label="Sincronizar descartes"
                    hint="Descartar aquí la quita de Windows, y al revés (también desde el teléfono)"
                    icon={RefreshCcw}
                >
                    {settings.syncWithWindows && <Chip size="sm" variant="soft" color="success">Activo</Chip>}
                    <SettingsSwitch
                        label="Sincronizar con el centro de notificaciones de Windows"
                        isSelected={settings.syncWithWindows}
                        onChange={(syncWithWindows) => setNotifications({ syncWithWindows })}
                    />
                </SettingsRow>
            </SettingsGroup>

            {/* La conexión (QR, token, firewall) es la misma que la de los archivos: está en Teléfono */}
            <SettingsGroup title="Avisos desde el teléfono">
                <SettingsRow label="Enviar avisos desde el teléfono" hint="El QR, el token y cómo automatizarlo están en Teléfono" icon={Smartphone}>
                    <Button size="sm" variant="ghost" onPress={() => useScreenPanelStore.getState().setSection("phone")} className="h-7 px-3 text-xs">
                        Abrir
                    </Button>
                </SettingsRow>
            </SettingsGroup>

            <WindowsReplacement />

            <AppRules />
        </div>
    );
}
