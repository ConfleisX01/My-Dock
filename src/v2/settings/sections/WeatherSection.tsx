"use client";

import { LocateFixed, MapPin, RotateCcw } from "lucide-react";
import type { ReactNode } from "react";
import { CitySearch } from "../../components/CitySearch";
import { placeLabel, type LocationSource, type TemperatureUnit, type WindUnit } from "../../lib/weather";
import { DEFAULT_WEATHER, useSettingsStore } from "../../store/settings.store";
import { SectionHeader } from "../SectionHeader";

function Segmented<T extends string | number>({ value, options, onChange }: {
    value: T;
    options: { value: T; label: string }[];
    onChange: (value: T) => void;
}) {
    return (
        <div className="flex shrink-0 rounded-full bg-white/5 p-0.5">
            {options.map((o) => (
                <button
                    key={o.value}
                    type="button"
                    onClick={() => onChange(o.value)}
                    className={`rounded-full px-2 py-0.5 text-[11px] tabular-nums transition-colors ${
                        o.value === value ? "bg-white/15 text-white" : "text-white/50 hover:text-white"
                    }`}
                >
                    {o.label}
                </button>
            ))}
        </div>
    );
}

function Row({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
    return (
        <div className="flex items-center justify-between gap-3 px-3 py-2.5 text-xs">
            <div className="min-w-0">
                <p className="text-white/70">{label}</p>
                {hint && <p className="text-[10px] text-white/35">{hint}</p>}
            </div>
            {children}
        </div>
    );
}

const Group = ({ title, children }: { title: string; children: ReactNode }) => (
    <div className="flex flex-col gap-1.5">
        <p className="px-1 text-[10px] font-medium uppercase tracking-wide text-white/40">{title}</p>
        <div className="flex flex-col divide-y divide-white/5 rounded-xl bg-white/5">{children}</div>
    </div>
);

export function WeatherSection() {
    const weather = useSettingsStore((s) => s.weather);
    const setWeather = useSettingsStore((s) => s.setWeather);
    const { location } = weather;

    return (
        <div className="flex flex-col gap-3 pb-1">
            <SectionHeader
                title="Clima"
                description="Ubicación, unidades y actualización del pronóstico"
                action={
                    <button
                        type="button"
                        onClick={() => setWeather({ ...DEFAULT_WEATHER, location })} // conserva la ciudad elegida
                        className="flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-xs text-white/60 transition-colors hover:bg-white/10 hover:text-white"
                    >
                        <RotateCcw className="size-3" />
                        Restablecer
                    </button>
                }
            />

            {/* Ubicación */}
            <div className="flex flex-col gap-1.5">
                <p className="px-1 text-[10px] font-medium uppercase tracking-wide text-white/40">Ubicación</p>
                <div className="flex items-center gap-2.5 rounded-xl bg-white/5 px-3 py-2.5 text-xs">
                    {location
                        ? <MapPin className="size-4 shrink-0 text-white/50" />
                        : <LocateFixed className="size-4 shrink-0 text-white/50" />}
                    <div className="min-w-0 leading-tight">
                        <p className="truncate font-medium">{location ? location.name : "Ubicación automática"}</p>
                        <p className="truncate text-[11px] text-white/40">
                            {location
                                ? placeLabel(location)
                                : weather.locationSource === "ip"
                                    ? "Aproximada por tu conexión a internet"
                                    : "Por el dispositivo, o por tu conexión si no está disponible"}
                        </p>
                    </div>
                </div>
                <CitySearch />
            </div>

            {!location && (
                <Group title="Detección automática">
                    <Row label="Método" hint="Sin GPS, “Solo IP” evita esperar al dispositivo">
                        <Segmented<LocationSource>
                            value={weather.locationSource}
                            onChange={(locationSource) => setWeather({ locationSource })}
                            options={[
                                { value: "device", label: "Dispositivo" },
                                { value: "ip", label: "Solo IP" },
                            ]}
                        />
                    </Row>
                </Group>
            )}

            <Group title="Unidades">
                <Row label="Temperatura">
                    <Segmented<TemperatureUnit>
                        value={weather.temperatureUnit}
                        onChange={(temperatureUnit) => setWeather({ temperatureUnit })}
                        options={[
                            { value: "celsius", label: "°C" },
                            { value: "fahrenheit", label: "°F" },
                        ]}
                    />
                </Row>
                <Row label="Viento">
                    <Segmented<WindUnit>
                        value={weather.windUnit}
                        onChange={(windUnit) => setWeather({ windUnit })}
                        options={[
                            { value: "kmh", label: "km/h" },
                            { value: "mph", label: "mph" },
                            { value: "ms", label: "m/s" },
                        ]}
                    />
                </Row>
            </Group>

            <Group title="Pronóstico">
                <Row label="Actualizar cada" hint="Minutos entre consultas">
                    <Segmented<number>
                        value={weather.refreshMinutes}
                        onChange={(refreshMinutes) => setWeather({ refreshMinutes })}
                        options={[5, 15, 30, 60].map((m) => ({ value: m, label: `${m}` }))}
                    />
                </Row>
                <Row label="Días a mostrar" hint="Incluye hoy">
                    <Segmented<number>
                        value={weather.forecastDays}
                        onChange={(forecastDays) => setWeather({ forecastDays })}
                        options={[3, 5, 7].map((d) => ({ value: d, label: `${d}` }))}
                    />
                </Row>
            </Group>

            <p className="text-center text-[10px] text-white/30">
                Datos de Open-Meteo · sin clave de API
            </p>
        </div>
    );
}
