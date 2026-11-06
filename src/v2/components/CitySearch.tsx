"use client";

import { Check, LoaderCircle, LocateFixed, MapPin, Search } from "lucide-react";
import { useEffect, useState } from "react";
import { placeLabel, searchCities, type WeatherLocation } from "../lib/weather";
import { useSettingsStore } from "../store/settings.store";

const DEBOUNCE_MS = 300;
const MIN_CHARS = 2;

const sameLocation = (a: WeatherLocation | null, b: WeatherLocation) =>
    !!a && a.latitude === b.latitude && a.longitude === b.longitude;

function useCitySearch(query: string) {
    const [results, setResults] = useState<WeatherLocation[]>([]);
    const [searchedFor, setSearchedFor] = useState("");
    const [error, setError] = useState(false);

    const term = query.trim();
    const active = term.length >= MIN_CHARS;

    useEffect(() => {
        if (!active) return;
        const ac = new AbortController();
        const timer = setTimeout(async () => {
            try {
                const found = await searchCities(term, ac.signal);
                setResults(found);
                setError(false);
            } catch {
                if (ac.signal.aborted) return;
                setResults([]);
                setError(true);
            }
            setSearchedFor(term);
        }, DEBOUNCE_MS);

        return () => {
            clearTimeout(timer);
            ac.abort();
        };
    }, [term, active]);

    return {
        results: active ? results : [],
        searching: active && searchedFor !== term,
        error: active && error,
        empty: active && searchedFor === term && !error && results.length === 0,
    };
}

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
            <label className="flex items-center gap-2 rounded-xl bg-white/5 px-2.5 py-2 focus-within:bg-white/10">
                {searching
                    ? <LoaderCircle className="size-3.5 shrink-0 animate-spin text-white/50" />
                    : <Search className="size-3.5 shrink-0 text-white/50" />}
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
                    className="min-w-0 flex-1 bg-transparent text-xs outline-none placeholder:text-white/30"
                />
            </label>

            <div className="flex flex-col">
                {results.map((city) => (
                    <button
                        key={`${city.latitude},${city.longitude}`}
                        type="button"
                        onClick={() => choose(city)}
                        className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs hover:bg-white/10"
                    >
                        <MapPin className="size-3.5 shrink-0 text-white/40" />
                        <span className="min-w-0 flex-1 truncate">
                            {city.name}
                            <span className="text-white/40"> · {placeLabel(city)}</span>
                        </span>
                        {sameLocation(selected, city) && <Check className="size-3.5 shrink-0" />}
                    </button>
                ))}

                {empty && <p className="px-2 py-1.5 text-xs text-white/40">Sin resultados para “{query.trim()}”</p>}
                {error && <p className="px-2 py-1.5 text-xs text-white/40">No se pudo buscar, revisa tu conexión</p>}

                {selected && results.length === 0 && (
                    <button
                        type="button"
                        onClick={() => choose(null)}
                        className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs text-white/60 hover:bg-white/10 hover:text-white"
                    >
                        <LocateFixed className="size-3.5 shrink-0" />
                        Usar ubicación automática
                    </button>
                )}
            </div>
        </div>
    );
}
