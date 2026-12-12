import { Check, LoaderCircle, LocateFixed, MapPin, Search } from "lucide-react";
import { useState } from "react";
import { Button } from "@heroui/react";
import { useCitySearch } from "@/hooks/useCitySearch";
import { placeLabel, type WeatherLocation } from "@/lib/weather";
import { useSettingsStore } from "@/stores/settings.store";

const sameLocation = (a: WeatherLocation | null, b: WeatherLocation) =>
    !!a && a.latitude === b.latitude && a.longitude === b.longitude;

// Buscador de ciudades para el clima; onDone se llama tras elegir una opción
export function CitySearch({ onDone, autoFocus }: { onDone?: () => void; autoFocus?: boolean }) {
    const [query, setQuery] = useState("");
    const { results, searching, error, empty } = useCitySearch(query);
    const selected = useSettingsStore((s) => s.weather.location);
    const setWeather = useSettingsStore((s) => s.setWeather);

    const choose = (location: WeatherLocation | null) => {
        setWeather({ location });
        setQuery("");
        onDone?.();
    };

    return (
        <div className="flex flex-col gap-1.5" onClick={(e) => e.stopPropagation()}>
            <label className="flex items-center gap-2 rounded-xl bg-pill-fg/5 px-2.5 py-2 focus-within:bg-pill-fg/10">
                {searching
                    ? <LoaderCircle className="size-3.5 shrink-0 animate-spin text-pill-fg/50" />
                    : <Search className="size-3.5 shrink-0 text-pill-fg/50" />}
                <input
                    type="text"
                    value={query}
                    autoFocus={autoFocus}
                    onChange={(e) => setQuery(e.target.value)}
                    onKeyDown={(e) => {
                        if (e.key === "Enter" && results[0]) choose(results[0]);
                        if (e.key === "Escape") onDone?.();
                    }}
                    placeholder="Buscar ciudad…"
                    className="min-w-0 flex-1 bg-transparent text-xs outline-none placeholder:text-pill-fg/30"
                />
            </label>

            <div className="flex flex-col">
                {results.map((city) => (
                    <Button
                        key={`${city.latitude},${city.longitude}`}
                        variant="ghost"
                        size="sm"
                        fullWidth
                        onPress={() => choose(city)}
                        className="h-auto justify-start gap-2 rounded-lg px-2 py-1.5 text-left text-xs font-normal hover:bg-pill-fg/10"
                    >
                        <MapPin className="size-3.5 shrink-0 text-pill-fg/40" />
                        <span className="min-w-0 flex-1 truncate">
                            {city.name}
                            <span className="text-pill-fg/40"> · {placeLabel(city)}</span>
                        </span>
                        {sameLocation(selected, city) && <Check className="size-3.5 shrink-0" />}
                    </Button>
                ))}

                {empty && <p className="px-2 py-1.5 text-xs text-pill-fg/40">Sin resultados para “{query.trim()}”</p>}
                {error && <p className="px-2 py-1.5 text-xs text-pill-fg/40">No se pudo buscar, revisa tu conexión</p>}

                {selected && results.length === 0 && (
                    <Button
                        variant="ghost"
                        size="sm"
                        fullWidth
                        onPress={() => choose(null)}
                        className="h-auto justify-start gap-2 rounded-lg px-2 py-1.5 text-left text-xs font-normal text-pill-fg/60 hover:bg-pill-fg/10 hover:text-pill-fg"
                    >
                        <LocateFixed className="size-3.5 shrink-0" />
                        Usar ubicación automática
                    </Button>
                )}
            </div>
        </div>
    );
}
