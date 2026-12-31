import { useEffect, useState, type ReactNode } from "react";
import { BatteryCharging, BatteryFull, BatteryLow, BatteryMedium } from "lucide-react";
import { batteryLabel } from "@/hooks/useSystemFeeds";
import type { BatteryState } from "@/types/taskbar";

/** Lo que comparten los elementos de sistema: orientación, clase del rótulo y alto de la barra */
interface ItemProps {
    vertical: boolean;
    tip: string;
    size: number;
}

const TIME = new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit" });
const DATE = new Intl.DateTimeFormat(undefined, { day: "2-digit", month: "2-digit", year: "numeric" });
const DATE_SHORT = new Intl.DateTimeFormat(undefined, { day: "2-digit", month: "2-digit" });
const DATE_LONG = new Intl.DateTimeFormat(undefined, { weekday: "long", day: "numeric", month: "long", year: "numeric" });

/** La hora actual, puesta al día justo al cambiar el minuto (y al volver de la suspensión) */
function useMinute() {
    const [now, setNow] = useState(() => new Date());
    useEffect(() => {
        let timer: ReturnType<typeof setTimeout>;
        const schedule = () => {
            timer = setTimeout(() => {
                setNow(new Date());
                schedule();
            }, 60_000 - (Date.now() % 60_000) + 50);
        };
        const wake = () => {
            if (document.visibilityState !== "visible") return;
            clearTimeout(timer);
            setNow(new Date());
            schedule();
        };
        schedule();
        document.addEventListener("visibilitychange", wake);
        return () => {
            clearTimeout(timer);
            document.removeEventListener("visibilitychange", wake);
        };
    }, []);
    return now;
}

function Tip({ tip, children }: { tip: string; children: ReactNode }) {
    return (
        <span className={`pointer-events-none absolute z-20 ${tip} whitespace-nowrap rounded-lg border border-(--pill-border) pill-surface px-2 py-0.5 text-[11px] text-(--pill-fg) opacity-0 backdrop-blur-xl transition-opacity duration-150 group-hover:opacity-100 group-hover:delay-200`}>
            {children}
        </span>
    );
}

const ITEM = "flex shrink-0 items-center justify-center rounded-[14px] text-(--pill-fg) opacity-80 transition hover:bg-pill-fg/10 hover:opacity-100 tabular-nums";

/** Hora y fecha; clic: el calendario y las notificaciones de Windows */
export function TaskbarClock({ vertical, tip, size, onPress }: ItemProps & { onPress: () => void }) {
    const now = useMinute();
    const long = DATE_LONG.format(now);
    return (
        <div className="group relative flex flex-col items-center">
            <Tip tip={tip}>{long.charAt(0).toUpperCase() + long.slice(1)}</Tip>
            <button
                type="button"
                aria-label={`${TIME.format(now)}, ${long}`}
                onClick={onPress}
                className={`${ITEM} flex-col leading-tight ${vertical ? "py-1.5" : "px-2.5 text-right"}`}
                style={vertical ? { width: size } : { height: size }}
            >
                <span className={vertical ? "text-[13px] font-medium" : "self-end text-[12px] font-medium"}>{TIME.format(now)}</span>
                <span className={`text-[10px] opacity-70 ${vertical ? "" : "self-end"}`}>{(vertical ? DATE_SHORT : DATE).format(now)}</span>
            </button>
        </div>
    );
}

/** El icono de la batería según la carga: en rojo si queda poca y no está cargando */
export function BatteryIcon({ battery, className }: { battery: BatteryState; className: string }) {
    const percent = battery.percent ?? null;
    const Icon = battery.charging ? BatteryCharging : percent === null ? BatteryFull : percent < 20 ? BatteryLow : percent < 60 ? BatteryMedium : BatteryFull;
    return <Icon className={`${className} ${percent !== null && percent < 20 && !battery.charging ? "text-red-400" : ""}`} />;
}

/** Batería (solo si el equipo tiene): icono según la carga y el porcentaje */
export function TaskbarBattery({ vertical, tip, size, battery, onPress }: ItemProps & { battery: BatteryState; onPress: () => void }) {
    const percent = battery.percent ?? null;
    const label = batteryLabel(battery);
    return (
        <div className="group relative flex flex-col items-center">
            <Tip tip={tip}>{label}</Tip>
            <button
                type="button"
                aria-label={label}
                onClick={onPress}
                className={`${ITEM} gap-1 ${vertical ? "flex-col py-1.5" : "px-2"}`}
                style={vertical ? { width: size } : { height: size }}
            >
                <BatteryIcon battery={battery} className="size-5" />
                {percent !== null && <span className="text-[11px]">{percent}%</span>}
            </button>
        </div>
    );
}

/** Franja fina al final de la barra: mostrar el escritorio (como la esquina de la de Windows) */
export function DesktopStrip({ vertical, tip, onPress }: Omit<ItemProps, "size"> & { onPress: () => void }) {
    return (
        <div className={`group relative flex shrink-0 self-stretch ${vertical ? "flex-col" : ""}`}>
            <Tip tip={tip}>Mostrar escritorio</Tip>
            <button
                type="button"
                aria-label="Mostrar escritorio"
                onClick={onPress}
                className={`flex items-center justify-center rounded-full transition-colors hover:bg-pill-fg/15 ${vertical ? "h-3 w-full" : "h-full w-3"}`}
            >
                <span className={`rounded-full bg-pill-fg/25 ${vertical ? "h-0.5 w-5" : "h-5 w-0.5"}`} />
            </button>
        </div>
    );
}
