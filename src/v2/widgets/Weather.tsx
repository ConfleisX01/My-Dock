"use client";

import {
    CloudOff, Droplets, LoaderCircle, LocateFixed, MapPin, RefreshCw, SunDim, Sunrise, Sunset,
    Umbrella, Wind, type LucideIcon,
} from "lucide-react";
import type { ReactNode } from "react";
import PillContainer from "../components/Pill";
import { useNow } from "../hooks/useNow";
import { useWeather } from "../hooks/useWeather";
import { describeWeather, placeLabel, WIND_LABEL, type DailyWeather } from "../lib/weather";
import { useSettingsStore } from "../store/settings.store";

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
    const minutes = Math.round((date.getTime() - now.getTime()) / 60000);
    return minutes === 0 ? "justo ahora" : relative.format(minutes, "minute");
}

function Stat({ icon: Icon, label, value }: { icon: LucideIcon; label: string; value: ReactNode }) {
    return (
        <div className="flex items-center gap-2 rounded-xl bg-white/5 px-2.5 py-2">
            <Icon className="size-4 shrink-0 text-white/50" />
            <div className="min-w-0 leading-tight">
                <p className="text-[10px] uppercase tracking-wide text-white/40">{label}</p>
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
            <span className="capitalize text-white/70">{dayLabel(day.date, index)}</span>
            <Icon className="size-4" aria-label={label} />
            <span className="text-right tabular-nums text-white/40">{deg(day.min)}</span>
            <div className="relative h-1 rounded-full bg-white/10">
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
    const now = useNow();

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
            autoCloseMs={10000}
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
                        <div className="flex flex-col items-center gap-2 py-6 text-center text-xs text-white/60">
                            <Icon className={`size-8 ${!error ? "animate-spin" : ""}`} />
                            <p>{error ? "No se pudo obtener el clima" : "Obteniendo el clima…"}</p>
                            {error && (
                                <>
                                    <button
                                        type="button"
                                        onClick={refresh}
                                        className="rounded-full bg-white/10 px-3 py-1 text-white hover:bg-white/20"
                                    >
                                        Reintentar
                                    </button>
                                    <p className="text-[11px] text-white/40">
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
                                className="flex items-center gap-1.5 text-xs text-white/60"
                            >
                                {manual ? <MapPin className="size-3.5 shrink-0" /> : <LocateFixed className="size-3.5 shrink-0" />}
                                <span className="min-w-0 flex-1 truncate">
                                    <span className="font-medium text-white">{location?.name}</span>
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
                                    <p className="text-xs text-white/50 tabular-nums">
                                        Sensación {deg(current!.apparent)}
                                        {today && ` · ${deg(today.max)} / ${deg(today.min)}`}
                                    </p>
                                </div>
                                <Icon className="size-16 text-white/90" strokeWidth={1.25} />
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
                            <div className="flex flex-col gap-1.5 border-t border-white/10 pt-3">
                                {upcoming.map((day, i) => (
                                    <ForecastRow key={day.date} day={day} index={i} low={low} high={high} />
                                ))}
                            </div>

                            {/* Pie */}
                            <div className="flex items-center justify-between text-[10px] text-white/40">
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
                                    className="flex size-6 items-center justify-center rounded-full hover:bg-white/10 hover:text-white disabled:opacity-50"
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
