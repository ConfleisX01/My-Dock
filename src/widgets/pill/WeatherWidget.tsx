import {
    CloudOff, Droplets, LoaderCircle, LocateFixed, MapPin, RefreshCw, SunDim, Sunrise, Sunset,
    Umbrella, Wind, type LucideIcon,
} from "lucide-react";
import type { ReactNode } from "react";
import { PillContainer } from "@/components/PillContainer";
import { useNow } from "@/hooks/useNow";
import { useWeather } from "@/hooks/useWeather";
import { describeWeather, placeLabel, WIND_LABEL, type DailyWeather } from "@/lib/weather";
import { useSettingsStore } from "@/stores/settings.store";
import { WeatherPeek } from "./peeks";
import { useWidgetsStore } from "@/stores/widgets.store";

const LOCALE = "es-MX";

const weekday = new Intl.DateTimeFormat(LOCALE, { weekday: "short" });
const hourFormat = new Intl.DateTimeFormat(LOCALE, { hour: "numeric", minute: "2-digit", hour12: true });
const relative = new Intl.RelativeTimeFormat(LOCALE, { numeric: "auto" });

const deg = (n: number) => `${Math.round(n)}°`;

// Las fechas de Open-Meteo ya vienen en la hora local de la ubicación, sin zona
const parseLocal = (iso: string) => {
    const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
    const [hh = 0, mm = 0] = iso.slice(11).split(":").map(Number);
    return new Date(y, m - 1, d, hh, mm);
};

const dayLabel = (iso: string, i: number) =>
    i === 0 ? "Hoy" : i === 1 ? "Mañana" : weekday.format(parseLocal(iso)).replace(".", "");

function since(date: Date, now: Date) {
    // Nunca en futuro: `now` puede ir un instante por detrás al abrir la píldora
    const minutes = Math.min(0, Math.round((date.getTime() - now.getTime()) / 60000));
    return minutes === 0 ? "justo ahora" : relative.format(minutes, "minute");
}

function Stat({ icon: Icon, label, value }: { icon: LucideIcon; label: string; value: ReactNode }) {
    return (
        <div className="flex items-center gap-2 rounded-xl bg-pill-fg/5 px-2.5 py-2">
            <Icon className="size-4 shrink-0 text-pill-fg/50" />
            <div className="min-w-0 leading-tight">
                <p className="text-[10px] uppercase tracking-wide text-pill-fg/40">{label}</p>
                <p className="truncate text-xs font-medium tabular-nums">{value}</p>
            </div>
        </div>
    );
}

function ForecastRow({ day, index, low, high }: { day: DailyWeather; index: number; low: number; high: number }) {
    const { icon: Icon, label } = describeWeather(day.code);
    const span = Math.max(high - low, 1);
    const left = ((day.min - low) / span) * 100;
    const width = ((day.max - day.min) / span) * 100;

    return (
        <div className="grid grid-cols-[3.5rem_1.25rem_2rem_1fr_2rem] items-center gap-2 text-xs">
            <span className="capitalize text-pill-fg/70">{dayLabel(day.date, index)}</span>
            <Icon className="size-4" aria-label={label} />
            <span className="text-right tabular-nums text-pill-fg/40">{deg(day.min)}</span>
            <div className="relative h-1 rounded-full bg-pill-fg/10">
                <div
                    className="absolute inset-y-0 rounded-full bg-linear-to-r from-sky-400 to-amber-400"
                    style={{ left: `${left}%`, width: `${Math.max(width, 4)}%` }}
                />
            </div>
            <span className="tabular-nums">{deg(day.max)}</span>
        </div>
    );
}

export function WeatherWidget() {
    const { data, location, error, updatedAt, loading, refreshing, refresh } = useWeather();
    const manual = useSettingsStore((s) => s.weather.location !== null);
    const windUnit = useSettingsStore((s) => s.weather.windUnit);
    // Solo para "Actualizado hace X min", que se ve con la píldora abierta
    const isOpen = useWidgetsStore((s) => s.activeId === "weather");
    const now = useNow("minute", isOpen);

    const current = data?.current;
    const info = current ? describeWeather(current.code, current.isDay) : null;
    const Icon = info?.icon ?? (error ? CloudOff : LoaderCircle);
    const iconClass = !info && !error ? "w-5 animate-spin" : "w-5";

    const today = data?.daily[0];
    const upcoming = data?.daily ?? [];
    const low = Math.min(...upcoming.map((d) => d.min));
    const high = Math.max(...upcoming.map((d) => d.max));

    return (
        <PillContainer
            id="weather"
            peek={
                current && info ? (
                    <WeatherPeek
                        temperature={deg(current.temperature)}
                        label={info.label}
                        high={today ? deg(today.max) : undefined}
                        low={today ? deg(today.min) : undefined}
                        rain={today?.precipitationChance}
                        place={location?.name}
                    />
                ) : undefined
            }
            settingsSection="weather"
            label={current && info ? `Clima, ${deg(current.temperature)}, ${info.label}` : "Clima"}
            compact={<Icon className={iconClass} />}
            collapsed={
                <div className="flex items-center gap-2">
                    <Icon className={iconClass} />
                    <small className="tabular-nums">
                        {current ? deg(current.temperature) : loading ? "--" : "Sin datos"}
                    </small>
                </div>
            }
            expanded={
                <div
                    className="flex w-72 cursor-default flex-col gap-3"
                    onClick={(e) => e.stopPropagation()}
                >
                    {!data ? (
                        <div className="flex flex-col items-center gap-2 py-6 text-center text-xs text-pill-fg/60">
                            <Icon className={`size-8 ${!error ? "animate-spin" : ""}`} />
                            <p>{error ? "No se pudo obtener el clima" : "Obteniendo el clima…"}</p>
                            {error && (
                                <>
                                    <button
                                        type="button"
                                        onClick={refresh}
                                        className="rounded-full bg-pill-fg/10 px-3 py-1 text-pill-fg hover:bg-pill-fg/20"
                                    >
                                        Reintentar
                                    </button>
                                    <p className="text-[11px] text-pill-fg/40">
                                        También puedes elegir tu ciudad en Configuración → Clima
                                    </p>
                                </>
                            )}
                        </div>
                    ) : (
                        <>
                            {/* Ubicación (se cambia en Configuración → Clima) */}
                            <div
                                title={manual ? "Ciudad elegida" : "Ubicación detectada automáticamente"}
                                className="flex items-center gap-1.5 text-xs text-pill-fg/60"
                            >
                                {manual ? <MapPin className="size-3.5 shrink-0" /> : <LocateFixed className="size-3.5 shrink-0" />}
                                <span className="min-w-0 flex-1 truncate">
                                    <span className="font-medium text-pill-fg">{location?.name}</span>
                                    {location && placeLabel(location) && `, ${placeLabel(location)}`}
                                </span>
                            </div>

                            {/* Actual */}
                            <div className="flex items-center justify-between">
                                <div>
                                    <p className="text-5xl font-semibold leading-none tabular-nums">
                                        {deg(current!.temperature)}
                                    </p>
                                    <p className="mt-1.5 text-sm">{info!.label}</p>
                                    <p className="text-xs text-pill-fg/50 tabular-nums">
                                        Sensación {deg(current!.apparent)}
                                        {today && ` · ${deg(today.max)} / ${deg(today.min)}`}
                                    </p>
                                </div>
                                <Icon className="size-16 text-pill-fg/90" strokeWidth={1.25} />
                            </div>

                            {/* Detalles */}
                            <div className="grid grid-cols-2 gap-1.5">
                                <Stat icon={Droplets} label="Humedad" value={`${current!.humidity}%`} />
                                <Stat icon={Wind} label="Viento" value={`${Math.round(current!.windSpeed)} ${WIND_LABEL[windUnit]}`} />
                                <Stat
                                    icon={Umbrella}
                                    label="Lluvia"
                                    value={today?.precipitationChance != null ? `${today.precipitationChance}%` : "--"}
                                />
                                <Stat
                                    icon={SunDim}
                                    label="Índice UV"
                                    value={today?.uvIndex != null ? Math.round(today.uvIndex) : "--"}
                                />
                                {today && (
                                    <>
                                        <Stat icon={Sunrise} label="Amanecer" value={hourFormat.format(parseLocal(today.sunrise))} />
                                        <Stat icon={Sunset} label="Atardecer" value={hourFormat.format(parseLocal(today.sunset))} />
                                    </>
                                )}
                            </div>

                            {/* Próximos días */}
                            <div className="flex flex-col gap-1.5 border-t border-pill-fg/10 pt-3">
                                {upcoming.map((day, i) => (
                                    <ForecastRow key={day.date} day={day} index={i} low={low} high={high} />
                                ))}
                            </div>

                            {/* Pie */}
                            <div className="flex items-center justify-between text-[10px] text-pill-fg/40">
                                <span>
                                    {error
                                        ? "Sin conexión · mostrando últimos datos"
                                        : updatedAt && now && `Actualizado ${since(updatedAt, now)}`}
                                </span>
                                <button
                                    type="button"
                                    aria-label="Actualizar"
                                    onClick={refresh}
                                    disabled={refreshing}
                                    className="flex size-6 items-center justify-center rounded-full hover:bg-pill-fg/10 hover:text-pill-fg disabled:opacity-50"
                                >
                                    <RefreshCw className={`size-3.5 ${refreshing ? "animate-spin" : ""}`} />
                                </button>
                            </div>
                        </>
                    )}
                </div>
            }
        />
    );
}
