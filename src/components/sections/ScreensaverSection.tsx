import { useEffect, useState } from "react";
import {
    Bell, CalendarClock, Clock, Cpu, Droplets, Eye, Gamepad2, Hourglass, Keyboard, MonitorCheck, MonitorPause, MonitorSmartphone, Move, Music2, Play, Timer, Type,
} from "lucide-react";
import { Button, Chip } from "@heroui/react";
import { DEFAULT_SCREENSAVER, useSettingsStore, type ScreensaverSettings } from "@/stores/settings.store";
import type { SaverConfig, SaverState } from "@/types/ai";
import { PageActions, ResetButton, Segmented, SettingsGroup, SettingsRow, SettingsSlider, SettingsSwitch } from "./SettingsControls";

/** «45 min», «2 h», «1 h 30 min» */
function minutesText(minutes: number) {
    if (minutes < 60) return `${minutes} min`;
    const h = Math.floor(minutes / 60);
    const m = minutes % 60;
    return m ? `${h} h ${m} min` : `${h} h`;
}

type LookKey = "media" | "agenda" | "processes" | "notifications" | "notificationText";

const BELOW: { key: LookKey; label: string; hint: string; icon: typeof Bell; needs?: LookKey }[] = [
    { key: "media", label: "Lo que suena", hint: "La canción y el artista, si hay algo sonando", icon: Music2 },
    { key: "agenda", label: "Lo próximo", hint: "El temporizador, tu próximo evento o recordatorio y los paquetes que llegan hoy", icon: CalendarClock },
    { key: "processes", label: "Programas trabajando", hint: "Los que pasan del 5 % de CPU: una compilación, un render, una descarga…", icon: Cpu },
    { key: "notifications", label: "Notificaciones", hint: "Cuántas llegaron desde que dejaste el equipo y de qué apps", icon: Bell },
    { key: "notificationText", label: "Con su texto", hint: "Las tres últimas, con lo que dicen (se leen desde lejos)", icon: Type, needs: "notifications" },
];

/** Una vista previa en pequeño, con los ajustes de ahora */
function Preview({ look }: { look: ScreensaverSettings }) {
    const now = new Date();
    const h = now.getHours();
    const hours = look.clock === "12" ? String(h % 12 || 12) : String(h).padStart(2, "0");
    const minutes = String(now.getMinutes()).padStart(2, "0");
    const chips = [look.media && "♪ Canción · Artista", look.agenda && "Revisión · 12:00", look.processes && "Compilador · 42 %", look.notifications && "3 notificaciones"].filter(Boolean) as string[];
    return (
        <div className="relative mx-auto my-3 aspect-video w-[min(calc(100%-1.5rem),440px)] overflow-hidden rounded-xl ring-1 ring-pill-fg/10" aria-hidden>
            <div
                className="absolute inset-0"
                style={{
                    background: "radial-gradient(70% 90% at 20% 20%, #3b82f6 0%, transparent 60%), radial-gradient(60% 80% at 85% 70%, #f97316 0%, transparent 60%), linear-gradient(135deg, #1e293b, #0f172a)",
                    filter: `blur(${look.blur / 6}px) saturate(1.15)`,
                    transform: "scale(1.1)",
                }}
            />
            <div className="absolute inset-0" style={{ background: `rgba(0,0,0,${look.dim})` }} />
            <div className="absolute inset-0 flex flex-col items-center justify-center text-white">
                <p className="text-[44px] font-extralight leading-none tracking-[-0.04em] tabular-nums">
                    {hours}:{minutes}
                    {look.seconds && <span className="ml-1 text-[16px] font-light text-white/60">{String(now.getSeconds()).padStart(2, "0")}</span>}
                    {look.clock === "12" && <span className="ml-1 text-[11px] text-white/70">{h < 12 ? "a. m." : "p. m."}</span>}
                </p>
                {look.date && <p className="mt-1 text-[11px] font-light text-white/80">{new Intl.DateTimeFormat("es-MX", { weekday: "long", day: "numeric", month: "long" }).format(now)}</p>}
                {chips.length > 0 && (
                    <div className="mt-3 flex max-w-[90%] flex-wrap justify-center gap-1">
                        {chips.map((c) => (
                            <span key={c} className="rounded-full bg-white/10 px-2 py-0.5 text-[9px] text-white/75 ring-1 ring-white/10">
                                {c}
                            </span>
                        ))}
                    </div>
                )}
            </div>
        </div>
    );
}

/**
 * Configuración › Salvapantallas: el reloj en grande sobre el fondo esmerilado, como los de Linux.
 * Cuándo sale (y Win+L) lo guarda Rust (src-tauri/src/screensaver.rs), que lo vigila también con la
 * Configuración cerrada; cómo se ve, con el resto de los ajustes del dock.
 */
export function ScreensaverSection() {
    const look = useSettingsStore((s) => s.screensaver);
    const setLook = useSettingsStore((s) => s.setScreensaver);
    const api = window.dockApi?.saver;
    const [state, setState] = useState<SaverState | null>(null);

    useEffect(() => {
        if (!api) return;
        let alive = true;
        const read = () => void api.get().then((next) => alive && setState(next), () => undefined);
        read();
        // Se ve o se quitó: también el rato sin usar el equipo, al volver
        const off = api.onState(read);
        return () => {
            alive = false;
            off();
        };
    }, [api]);

    const config = state?.config;
    const update = (patch: Partial<SaverConfig>) => {
        if (!api || !config) return;
        setState((s) => (s ? { ...s, config: { ...s.config, ...patch } } : s));
        void api.set(patch).then(setState, () => undefined);
    };
    const off = !!config && !config.enabled;

    return (
        <div className="flex flex-col gap-4 pb-1">
            <PageActions>
                {state?.showing && <Chip size="sm" variant="soft">A la vista</Chip>}
                <ResetButton onPress={() => setLook(DEFAULT_SCREENSAVER)} />
            </PageActions>

            <p className="px-1 text-xs leading-relaxed text-pill-fg/60">
                Como los de Linux: tras un rato sin usar el equipo, el reloj en grande sobre tu fondo de pantalla esmerilado y, debajo, lo que vale la
                pena ver de un vistazo. No bloquea el equipo (lo que dejes trabajando sigue) y se quita al mover el ratón o pulsar una tecla. También
                sale desde los ajustes rápidos de la barra superior, junto a Bloquear.
            </p>
            {!api && <p className="px-1 text-xs text-amber-500">Solo en la app de escritorio: aquí se guarda cómo se ve, pero no hay salvapantallas que mostrar.</p>}

            <SettingsGroup title="Vista previa" action={
                api && (
                    <Button size="sm" variant="ghost" onPress={() => void api.show()} className="h-6 gap-1 px-2 text-[11px] text-pill-accent hover:text-pill-accent">
                        <Play className="size-3" /> Probar
                    </Button>
                )
            }>
                <Preview look={look} />
            </SettingsGroup>

            {api && !config ? (
                <p className="py-6 text-center text-xs text-pill-fg/40">Cargando el salvapantallas…</p>
            ) : config && (
                <>
                    <SettingsGroup title="Cuándo sale">
                        <SettingsRow label="Salvapantallas" hint="Después de un rato sin tocar el ratón ni el teclado" icon={MonitorPause}>
                            <SettingsSwitch label="Salvapantallas por inactividad" isSelected={config.enabled} onChange={(enabled) => update({ enabled })} />
                        </SettingsRow>
                        <SettingsRow label="Después de" hint={state ? `Ahora llevas ${minutesText(Math.floor(state.idleSeconds / 60))} sin usar el equipo` : undefined} icon={Hourglass} isDisabled={off}>
                            <SettingsSlider
                                label="Minutos sin usar el equipo"
                                value={config.idleMinutes}
                                minValue={5}
                                maxValue={240}
                                step={5}
                                isDisabled={off}
                                format={minutesText}
                                className="w-48"
                                onChange={(idleMinutes) => update({ idleMinutes })}
                            />
                        </SettingsRow>
                        <SettingsRow label="En todos los monitores" hint="Si no, solo en el principal (los demás se quedan como están)" icon={MonitorCheck}>
                            <SettingsSwitch label="Salvapantallas en todos los monitores" isSelected={config.monitors === "all"} onChange={(all) => update({ monitors: all ? "all" : "primary" })} />
                        </SettingsRow>
                        <SettingsRow label="No con pantalla completa" hint="Con un juego o un video a pantalla completa en cualquier monitor, no sale" icon={Gamepad2} isDisabled={off}>
                            <SettingsSwitch label="No sale con algo a pantalla completa" isSelected={config.skipFullscreen} isDisabled={off} onChange={(skipFullscreen) => update({ skipFullscreen })} />
                        </SettingsRow>
                        <SettingsRow label="No si algo mantiene la pantalla" hint="Lo que le pide a Windows no apagarla: un video, una llamada, una presentación" icon={Eye} isDisabled={off}>
                            <SettingsSwitch label="No sale si una app mantiene la pantalla encendida" isSelected={config.skipBusy} isDisabled={off} onChange={(skipBusy) => update({ skipBusy })} />
                        </SettingsRow>
                    </SettingsGroup>

                    <SettingsGroup title="Win + L">
                        <SettingsRow
                            label="Win + L abre el salvapantallas"
                            hint={state?.winLError ?? (config.winL && state?.winLActive ? "Activo: Win + L ya no bloquea el equipo" : "Sin bloquear el equipo: lo que dejes trabajando sigue")}
                            icon={Keyboard}
                        >
                            <SettingsSwitch label="Win + L abre el salvapantallas en lugar de bloquear" isSelected={config.winL} onChange={(winL) => update({ winL })} />
                        </SettingsRow>
                        <p className="px-3 py-2.5 text-[10px] leading-relaxed text-pill-fg/45">
                            Windows se reserva Win + L. Para usarlo, mientras el dock está abierto se activa en tu usuario la directiva de Windows que quita
                            «Bloquear» (se deshace al cerrar el dock). Mientras tanto, Ctrl + Alt + Supr y el menú Inicio no ofrecen «Bloquear», pero el botón
                            Bloquear de la barra superior y el del buscador sí bloquean. Si te alejas del equipo, usa esos: el salvapantallas no pide contraseña.
                        </p>
                    </SettingsGroup>
                </>
            )}

            <SettingsGroup title="Cómo se ve">
                <SettingsRow label="Reloj" icon={Clock}>
                    <Segmented<ScreensaverSettings["clock"]>
                        label="Formato del reloj"
                        value={look.clock}
                        onChange={(clock) => setLook({ clock })}
                        options={[
                            { value: "24", label: "24 h" },
                            { value: "12", label: "12 h" },
                        ]}
                    />
                </SettingsRow>
                <SettingsRow label="Segundos" hint="El reloj con segundos" icon={Timer}>
                    <SettingsSwitch label="Segundos en el salvapantallas" isSelected={look.seconds} onChange={(seconds) => setLook({ seconds })} />
                </SettingsRow>
                <SettingsRow label="Fecha" hint="«jueves, 31 de diciembre», debajo de la hora" icon={CalendarClock}>
                    <SettingsSwitch label="Fecha en el salvapantallas" isSelected={look.date} onChange={(date) => setLook({ date })} />
                </SettingsRow>
                <SettingsRow label="Desenfoque del fondo" hint="Tu fondo de pantalla, esmerilado" icon={Droplets}>
                    <SettingsSlider label="Desenfoque del fondo" value={look.blur} minValue={0} maxValue={96} step={4} format={(v) => `${v} px`} onChange={(blur) => setLook({ blur })} />
                </SettingsRow>
                <SettingsRow label="Oscurecer" hint="Más oscuro se lee mejor y cansa menos la vista" icon={Eye}>
                    <SettingsSlider label="Oscurecer el fondo" value={Math.round(look.dim * 100)} minValue={0} maxValue={80} step={5} format={(v) => `${v} %`} onChange={(v) => setLook({ dim: v / 100 })} />
                </SettingsRow>
                <SettingsRow label="Moverse despacio" hint="El reloj recorre la pantalla muy poco a poco, para que no se marque" icon={Move}>
                    <SettingsSwitch label="El reloj se mueve despacio" isSelected={look.drift} onChange={(drift) => setLook({ drift })} />
                </SettingsRow>
            </SettingsGroup>

            <SettingsGroup title="Debajo del reloj">
                {BELOW.map(({ key, label, hint, icon, needs }) => {
                    const disabled = needs !== undefined && !look[needs];
                    return (
                        <SettingsRow key={key} label={label} hint={hint} icon={icon} isDisabled={disabled}>
                            <SettingsSwitch label={`${label} en el salvapantallas`} isSelected={look[key]} isDisabled={disabled} onChange={(on) => setLook({ [key]: on })} />
                        </SettingsRow>
                    );
                })}
            </SettingsGroup>

            <SettingsGroup title="Otros monitores">
                <SettingsRow label="En los demás monitores" hint={config?.monitors === "primary" ? "Solo sale en el principal" : "Lo que se ve fuera del principal"} icon={MonitorSmartphone} isDisabled={config?.monitors === "primary"}>
                    <Segmented<ScreensaverSettings["secondary"]>
                        label="Qué se ve en los demás monitores"
                        value={look.secondary}
                        isDisabled={config?.monitors === "primary"}
                        onChange={(secondary) => setLook({ secondary })}
                        options={[
                            { value: "clock", label: "Reloj pequeño" },
                            { value: "blank", label: "Solo el fondo" },
                        ]}
                    />
                </SettingsRow>
            </SettingsGroup>
        </div>
    );
}
