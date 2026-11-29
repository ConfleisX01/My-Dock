import { LocateFixed, MapPin } from "lucide-react";
import { CitySearch } from "@/components/CitySearch";
import { placeLabel, type LocationSource, type TemperatureUnit, type WindUnit } from "@/lib/weather";
import { DEFAULT_WEATHER, useSettingsStore } from "@/stores/settings.store";
import { SectionHeader } from "./SectionHeader";
import { ResetButton, Segmented, SettingsGroup, SettingsRow } from "./SettingsControls";

export function WeatherSection() {
    const weather = useSettingsStore((s) => s.weather);
    const setWeather = useSettingsStore((s) => s.setWeather);
    const { location } = weather;

    return (
        <div className="flex flex-col gap-4 pb-1">
            <SectionHeader
                title="Clima"
                description="Ubicación, unidades y actualización del pronóstico"
                action={<ResetButton onPress={() => setWeather({ ...DEFAULT_WEATHER, location })} />} // conserva la ciudad elegida
            />

            <div className="grid grid-cols-2 gap-4">
                {/* Ubicación */}
                <div className="flex flex-col gap-1.5">
                    <p className="px-1 text-[10px] font-medium uppercase tracking-wide text-pill-fg/40">Ubicación</p>
                    <div className="flex items-center gap-2.5 rounded-xl bg-pill-fg/5 px-3 py-2.5 text-xs">
                        <span className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-pill-fg/5 text-pill-fg/60">
                            {location ? <MapPin className="size-3.5" /> : <LocateFixed className="size-3.5" />}
                        </span>
                        <div className="min-w-0 leading-tight">
                            <p className="truncate font-medium">{location ? location.name : "Ubicación automática"}</p>
                            <p className="truncate text-[11px] text-pill-fg/40">
                                {location
                                    ? placeLabel(location)
                                    : weather.locationSource === "ip"
                                        ? "Aproximada por tu conexión a internet"
                                        : "Por el dispositivo, o por tu conexión"}
                            </p>
                        </div>
                    </div>
                    <CitySearch />

                    {!location && (
                        <div className="mt-2">
                            <SettingsGroup title="Detección automática">
                                <SettingsRow label="Método" hint="“Solo IP” evita esperar al GPS">
                                    <Segmented<LocationSource>
                                        label="Método de detección"
                                        value={weather.locationSource}
                                        onChange={(locationSource) => setWeather({ locationSource })}
                                        options={[
                                            { value: "device", label: "Dispositivo" },
                                            { value: "ip", label: "Solo IP" },
                                        ]}
                                    />
                                </SettingsRow>
                            </SettingsGroup>
                        </div>
                    )}
                </div>

                <div className="flex flex-col gap-4">
                    <SettingsGroup title="Unidades">
                        <SettingsRow label="Temperatura">
                            <Segmented<TemperatureUnit>
                                label="Unidad de temperatura"
                                value={weather.temperatureUnit}
                                onChange={(temperatureUnit) => setWeather({ temperatureUnit })}
                                options={[
                                    { value: "celsius", label: "°C" },
                                    { value: "fahrenheit", label: "°F" },
                                ]}
                            />
                        </SettingsRow>
                        <SettingsRow label="Viento">
                            <Segmented<WindUnit>
                                label="Unidad de viento"
                                value={weather.windUnit}
                                onChange={(windUnit) => setWeather({ windUnit })}
                                options={[
                                    { value: "kmh", label: "km/h" },
                                    { value: "mph", label: "mph" },
                                    { value: "ms", label: "m/s" },
                                ]}
                            />
                        </SettingsRow>
                    </SettingsGroup>

                    <SettingsGroup title="Pronóstico">
                        <SettingsRow label="Actualizar cada" hint="Minutos entre consultas">
                            <Segmented<number>
                                label="Minutos entre actualizaciones"
                                value={weather.refreshMinutes}
                                onChange={(refreshMinutes) => setWeather({ refreshMinutes })}
                                options={[5, 15, 30, 60].map((m) => ({ value: m, label: `${m}` }))}
                            />
                        </SettingsRow>
                        <SettingsRow label="Días a mostrar" hint="Incluye hoy">
                            <Segmented<number>
                                label="Días de pronóstico"
                                value={weather.forecastDays}
                                onChange={(forecastDays) => setWeather({ forecastDays })}
                                options={[3, 5, 7].map((d) => ({ value: d, label: `${d}` }))}
                            />
                        </SettingsRow>
                    </SettingsGroup>
                </div>
            </div>

            <p className="text-center text-[10px] text-pill-fg/30">Datos de Open-Meteo · sin clave de API</p>
        </div>
    );
}
