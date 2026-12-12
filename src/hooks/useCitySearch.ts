import { useEffect, useState } from "react";
import { searchCities, type WeatherLocation } from "@/lib/weather";

const DEBOUNCE_MS = 300;
const MIN_CHARS = 2;

/** Busca ciudades con debounce; cancela la petición anterior al seguir escribiendo. */
export function useCitySearch(query: string) {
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
