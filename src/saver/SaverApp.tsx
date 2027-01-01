import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Bell, CalendarDays, Cpu, Music2, Package, Timer } from "lucide-react";
import { frostLayers } from "@/hooks/useFrostBackdrop";
import { useMediaBridge } from "@/hooks/useMediaBridge";
import { useStoreSync } from "@/hooks/useStoreSync";
import { agenda } from "@/lib/calendar/agenda";
import { isActive, shortName } from "@/lib/packages";
import { isoDate } from "@/lib/subscriptions";
import { useCalendarStore } from "@/stores/calendar.store";
import { useMediaStore } from "@/stores/media.store";
import { useNotificationStore } from "@/stores/notification.store";
import { usePackagesStore } from "@/stores/packages.store";
import { useRemindersStore } from "@/stores/reminders.store";
import { useSettingsStore, type ScreensaverSettings } from "@/stores/settings.store";
import { useTimerStore, type TimerPhase } from "@/stores/timer.store";
import type { BusyProgram, SaverInfo } from "@/types/ai";
import type { WallpaperState, WindowPlacement } from "@/types/topbar";
import "./saver.css";

// El salvapantallas (src-tauri/src/screensaver.rs): una ventana por monitor, encima de todo, con el
// fondo de pantalla esmerilado (la misma captura del tema Vidrio Esmerilado), el reloj en grande y,
// debajo, lo que vale la pena ver de un vistazo: lo que suena, lo próximo, los programas que están
// trabajando y lo que llegó mientras no estabas. No bloquea el equipo. Se va con cualquier tecla o
// clic (y Rust lo quita al mover el ratón). Esta ventana no escribe nada

const SYNCED = [useSettingsStore, useNotificationStore, usePackagesStore, useCalendarStore, useTimerStore, useRemindersStore] as const;

const HOUR = 3_600_000;
/** Cada cuánto se mira qué programas trabajan */
const PROCESSES_MS = 5000;
/** Desde cuánta CPU merece verse un programa (%) */
const BUSY_CPU = 5;

const dateFormat = new Intl.DateTimeFormat("es-MX", { weekday: "long", day: "numeric", month: "long" });
const pad = (n: number) => String(n).padStart(2, "0");

/** «20:31» o «8:31 p. m.», como el reloj */
function clockTime(ms: number, format: ScreensaverSettings["clock"]) {
    const d = new Date(ms);
    const h = d.getHours();
    return format === "12" ? `${h % 12 || 12}:${pad(d.getMinutes())} ${h < 12 ? "a. m." : "p. m."}` : `${pad(h)}:${pad(d.getMinutes())}`;
}

const PHASE: Record<TimerPhase, string> = { focus: "Concentración", shortBreak: "Descanso", longBreak: "Descanso largo", custom: "Temporizador" };

function useNow(ms = 1000) {
    const [now, setNow] = useState(() => Date.now());
    useEffect(() => {
        const timer = setInterval(() => setNow(Date.now()), ms);
        return () => clearInterval(timer);
    }, [ms]);
    return now;
}

/** El fondo de pantalla de este monitor, desenfocado y oscurecido */
function useWallpaper() {
    const [wall, setWall] = useState<WallpaperState | null>(null);
    const [at, setAt] = useState<WindowPlacement | null>(null);
    useEffect(() => {
        const api = window.dockApi?.wallpaper;
        if (!api) return;
        let alive = true;
        const take = (next: WallpaperState | null) => alive && next && setWall((prev) => (prev && prev.version > next.version ? prev : next));
        const off = api.onChange(take);
        api.get(false).then(take, () => undefined);
        const offPlacement = api.onPlacement((next) => alive && setAt(next));
        return () => {
            alive = false;
            off();
            offPlacement();
        };
    }, []);
    return wall && at && wall.monitors.length ? frostLayers(wall, at) : null;
}

function Backdrop({ look, extraDim = 0 }: { look: ScreensaverSettings; extraDim?: number }) {
    const layers = useWallpaper();
    return (
        <>
            {layers ? (
                <div
                    aria-hidden
                    className="absolute inset-0"
                    style={{
                        backgroundImage: layers.image,
                        backgroundSize: layers.size,
                        backgroundPosition: layers.pos,
                        backgroundRepeat: "no-repeat",
                        filter: `blur(${look.blur}px) saturate(1.15)`,
                        // Sin bordes claros por el desenfoque
                        transform: look.blur > 0 ? "scale(1.08)" : undefined,
                    }}
                />
            ) : (
                <div aria-hidden className="absolute inset-0" style={{ background: "radial-gradient(120% 90% at 30% 20%, #27272f 0%, #101014 55%, #050507 100%)" }} />
            )}
            <div aria-hidden className="absolute inset-0" style={{ background: `rgba(0,0,0,${Math.min(0.9, look.dim + extraDim)})` }} />
            <div aria-hidden className="absolute inset-0" style={{ background: "radial-gradient(120% 100% at 50% 45%, transparent 40%, rgba(0,0,0,.35) 100%)" }} />
        </>
    );
}

function Clock({ now, look, size }: { now: number; look: ScreensaverSettings; size: "big" | "small" }) {
    const d = new Date(now);
    const h = d.getHours();
    const hours = look.clock === "12" ? String(h % 12 || 12) : pad(h);
    const suffix = look.clock === "12" ? (h < 12 ? "a. m." : "p. m.") : null;
    const big = size === "big";
    return (
        <div className="flex flex-col items-center text-white">
            <p
                className="flex items-baseline font-extralight leading-none tracking-[-0.04em] tabular-nums"
                style={{ fontSize: big ? "clamp(96px, 13vw, 260px)" : "clamp(56px, 8vw, 140px)", textShadow: "0 8px 40px rgba(0,0,0,.35)" }}
            >
                {hours}:{pad(d.getMinutes())}
                {look.seconds && <span className="ml-[0.12em] text-[0.38em] font-light text-white/60">{pad(d.getSeconds())}</span>}
                {suffix && <span className="ml-[0.18em] text-[0.22em] font-normal tracking-normal text-white/70">{suffix}</span>}
            </p>
            {look.date && (
                <p className={`mt-3 font-light first-letter:uppercase text-white/80 ${big ? "text-[clamp(18px,1.6vw,30px)]" : "text-[clamp(14px,1.1vw,20px)]"}`}>{dateFormat.format(d)}</p>
            )}
        </div>
    );
}

function Chip({ icon, children }: { icon: ReactNode; children: ReactNode }) {
    return (
        <span className="flex max-w-[34vw] items-center gap-2 rounded-full bg-white/8 px-3.5 py-1.5 text-[15px] text-white/80 ring-1 ring-white/10">
            <span className="shrink-0 text-white/55">{icon}</span>
            <span className="truncate">{children}</span>
        </span>
    );
}

const ICON = "size-4";

/** Lo que suena */
function NowPlaying() {
    const track = useMediaStore((s) => s.track);
    const playing = useMediaStore((s) => s.isPlaying);
    if (!track || !playing) return null;
    return (
        <Chip icon={<Music2 className={ICON} />}>
            {track.title}
            {track.artist && <span className="text-white/50"> · {track.artist}</span>}
        </Chip>
    );
}

/** Lo próximo: el temporizador, un evento o un recordatorio de las próximas horas, un paquete que llega hoy */
function Upcoming({ now, format }: { now: number; format: ScreensaverSettings["clock"] }) {
    const timer = useTimerStore();
    const feeds = useCalendarStore((s) => s.feeds);
    const events = useCalendarStore((s) => s.events);
    const cache = useCalendarStore((s) => s.cache);
    const reminders = useRemindersStore((s) => s.reminders);
    const packages = usePackagesStore((s) => s.packages);
    const minute = Math.floor(now / 60_000);

    const next = useMemo(() => {
        const at = minute * 60_000;
        return agenda(at - 5 * 60_000, at + 12 * HOUR, "#ffffff").find((e) => !e.allDay && e.end > at) ?? null;
        // eslint-disable-next-line react-hooks/exhaustive-deps -- agenda lee el store: feeds, events y cache lo vuelven a calcular
    }, [minute, feeds, events, cache]);
    const reminder = reminders.filter((r) => !r.done && r.at >= now && r.at - now < 12 * HOUR).sort((a, b) => a.at - b.at)[0];
    const today = isoDate(new Date(now));
    const arriving = packages.filter((p) => isActive(p) && (p.status === "out" || p.eta === today));

    const items: ReactNode[] = [];
    if (timer.status !== "idle") {
        const left = Math.max(0, timer.status === "running" && timer.endsAt ? timer.endsAt - now : timer.remainingMs);
        const text = `${Math.floor(left / 60_000)}:${pad(Math.floor((left % 60_000) / 1000))}`;
        items.push(
            <Chip key="timer" icon={<Timer className={ICON} />}>
                {PHASE[timer.phase]} · <span className="tabular-nums">{text}</span>
                {timer.status === "paused" && <span className="text-white/50"> · en pausa</span>}
            </Chip>,
        );
    }
    if (next) {
        const started = next.start <= now;
        items.push(
            <Chip key="event" icon={<CalendarDays className={ICON} />}>
                {started ? "Ahora: " : ""}
                {next.title}
                <span className="text-white/50"> · {started ? `hasta las ${clockTime(next.end, format)}` : clockTime(next.start, format)}</span>
            </Chip>,
        );
    } else if (reminder) {
        items.push(
            <Chip key="reminder" icon={<Bell className={ICON} />}>
                {reminder.text}
                <span className="text-white/50"> · {clockTime(reminder.at, format)}</span>
            </Chip>,
        );
    }
    if (arriving.length) {
        const first = arriving[0];
        items.push(
            <Chip key="package" icon={<Package className={ICON} />}>
                {first.status === "out" ? "En reparto" : "Llega hoy"}: {shortName(first.product, 28)}
                {arriving.length > 1 && <span className="text-white/50"> y {arriving.length - 1} más</span>}
            </Chip>,
        );
    }
    return items.length ? <>{items}</> : null;
}

/** Los programas que están trabajando (los que pasan del umbral) */
function BusyPrograms() {
    const [list, setList] = useState<BusyProgram[]>([]);
    useEffect(() => {
        const api = window.dockApi?.processes;
        if (!api) return;
        let alive = true;
        const read = () => void api.top(3, BUSY_CPU).then((next) => alive && setList(next), () => undefined);
        read();
        const timer = setInterval(read, PROCESSES_MS);
        return () => {
            alive = false;
            clearInterval(timer);
        };
    }, []);
    if (!list.length) return null;
    return (
        <>
            {list.map((p) => (
                <Chip key={p.exe} icon={<Cpu className={ICON} />}>
                    {p.name}
                    <span className="tabular-nums text-white/50"> · {Math.round(p.cpu)} %</span>
                </Chip>
            ))}
        </>
    );
}

/** Lo que llegó desde que dejaste el equipo: cuántas y de qué apps (con su texto, si así se eligió) */
function Arrived({ since, withText }: { since: number; withText: boolean }) {
    const notifications = useNotificationStore((s) => s.notifications);
    const fresh = notifications.filter((n) => n.receivedAt >= since);
    if (!fresh.length) return null;
    const byApp = new Map<string, number>();
    for (const n of fresh) byApp.set(n.source || "Sistema", (byApp.get(n.source || "Sistema") ?? 0) + 1);
    const apps = [...byApp.entries()].sort((a, b) => b[1] - a[1]);
    return (
        <div className="flex flex-col items-center gap-2">
            <Chip icon={<Bell className={ICON} />}>
                {fresh.length === 1 ? "1 notificación" : `${fresh.length} notificaciones`}
                <span className="text-white/50">
                    {" · "}
                    {apps.slice(0, 3).map(([app, count]) => (count > 1 ? `${app} ${count}` : app)).join(" · ")}
                    {apps.length > 3 ? ` y ${apps.length - 3} más` : ""}
                </span>
            </Chip>
            {withText && (
                <div className="flex w-[min(560px,60vw)] flex-col gap-1.5">
                    {fresh.slice(0, 3).map((n) => (
                        <p key={n.id} className="truncate text-center text-[14px] text-white/65">
                            <span className="font-medium text-white/85">{n.source || "Sistema"}</span> · {n.title}
                            {n.message ? ` — ${n.message}` : ""}
                        </p>
                    ))}
                </div>
            )}
        </div>
    );
}

function Hint() {
    const [shown, setShown] = useState(true);
    useEffect(() => {
        const timer = setTimeout(() => setShown(false), 5000);
        return () => clearTimeout(timer);
    }, []);
    return (
        <p className={`absolute inset-x-0 bottom-10 text-center text-[13px] text-white/45 transition-opacity duration-1000 ${shown ? "opacity-100" : "opacity-0"}`}>
            Mueve el ratón o pulsa una tecla para volver
        </p>
    );
}

const FALLBACK: SaverInfo = { primary: true, reason: "manual", monitors: 1 };

export function SaverApp() {
    useStoreSync(SYNCED);
    useMediaBridge();
    const look = useSettingsStore((s) => s.screensaver);
    // Fuera de la app (la vista previa en el navegador): como la del monitor principal
    const [info, setInfo] = useState<SaverInfo | null>(() => (window.dockApi?.saver ? null : FALLBACK));
    const [since, setSince] = useState(() => Date.now());
    const now = useNow(1000);

    useEffect(() => {
        const api = window.dockApi?.saver;
        if (!api) return;
        void api.info().then(setInfo, () => setInfo(FALLBACK));
        // Lo que llegó desde la última vez que usaste el equipo (con el de inactividad, hace rato)
        void api.get().then((state) => setSince(Date.now() - state.idleSeconds * 1000), () => undefined);
    }, []);

    // Cualquier tecla o clic lo quita (el ratón al moverse lo nota Rust)
    useEffect(() => {
        const leave = () => void window.dockApi?.saver?.hide();
        const events = ["keydown", "mousedown", "wheel", "touchstart"] as const;
        for (const e of events) window.addEventListener(e, leave, { passive: true });
        return () => {
            for (const e of events) window.removeEventListener(e, leave);
        };
    }, []);

    if (!info) return <div className="saver-root h-screen w-screen" />;

    if (!info.primary) {
        return (
            <div className="saver-root saver-in relative h-screen w-screen overflow-hidden">
                <Backdrop look={look} extraDim={look.secondary === "blank" ? 0.25 : 0.1} />
                {look.secondary === "clock" && (
                    <div className="absolute inset-0 flex items-center justify-center">
                        <div className={look.drift ? "saver-drift" : undefined}>
                            <Clock now={now} look={{ ...look, seconds: false }} size="small" />
                        </div>
                    </div>
                )}
            </div>
        );
    }

    return (
        <div className="saver-root saver-in relative h-screen w-screen overflow-hidden">
            <Backdrop look={look} />
            <div className="absolute inset-0 flex items-center justify-center">
                <div className={`flex flex-col items-center ${look.drift ? "saver-drift" : ""}`}>
                    <Clock now={now} look={look} size="big" />
                    <div className="mt-10 flex max-w-[70vw] flex-col items-center gap-3">
                        <div className="flex flex-wrap items-center justify-center gap-2.5">
                            {look.media && <NowPlaying />}
                            {look.agenda && <Upcoming now={now} format={look.clock} />}
                        </div>
                        {look.processes && (
                            <div className="flex flex-wrap items-center justify-center gap-2.5">
                                <BusyPrograms />
                            </div>
                        )}
                        {look.notifications && <Arrived since={since} withText={look.notificationText} />}
                    </div>
                </div>
            </div>
            <Hint />
        </div>
    );
}
