import {
    Cloud, CloudDrizzle, CloudFog, CloudHail, CloudLightning, CloudMoon,
    CloudRain, CloudSnow, CloudSun, Moon, Sun, type LucideIcon,
} from "lucide-react";

export interface WeatherLocation {
    latitude: number;
    longitude: number;
    name: string;
    region?: string;
    country?: string;
}

export interface CurrentWeather {
    temperature: number;
    apparent: number;
    humidity: number;
    windSpeed: number;
    precipitation: number;
    code: number;
    isDay: boolean;
}

export interface DailyWeather {
    date: string; // YYYY-MM-DD en la zona horaria de la ubicación
    code: number;
    max: number;
    min: number;
    precipitationChance: number | null;
    uvIndex: number | null;
    sunrise: string;
    sunset: string;
}

export interface WeatherData {
    current: CurrentWeather;
    daily: DailyWeather[];
}

export type LocationSource = "device" | "ip"; // device = GPS/Wi-Fi del sistema con respaldo por IP
export type TemperatureUnit = "celsius" | "fahrenheit";
export type WindUnit = "kmh" | "mph" | "ms";

export const WIND_LABEL: Record<WindUnit, string> = { kmh: "km/h", mph: "mph", ms: "m/s" };

export interface ForecastOptions {
    temperatureUnit: TemperatureUnit;
    windUnit: WindUnit;
    forecastDays: number;
}

// "Región, País" para mostrar junto al nombre de la ciudad
export const placeLabel = (l: WeatherLocation) => [l.region, l.country].filter(Boolean).join(", ");

const FORECAST_URL = "https://api.open-meteo.com/v1/forecast";
const LOCATION_CACHE_KEY = "my-dock:weather-location";
const LOCATION_TTL_MS = 6 * 60 * 60 * 1000;

const getJson = async <T>(url: string, signal?: AbortSignal): Promise<T> => {
    const res = await fetch(url, { signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.json() as Promise<T>;
};

/* ----------------------------- Ubicación ----------------------------- */

const getCoords = () =>
    new Promise<GeolocationCoordinates>((resolve, reject) => {
        if (!("geolocation" in navigator)) return reject(new Error("Sin geolocalización"));
        navigator.geolocation.getCurrentPosition(
            (pos) => resolve(pos.coords),
            reject,
            { timeout: 6000, maximumAge: LOCATION_TTL_MS },
        );
    });

interface ReverseGeocode {
    city?: string;
    locality?: string;
    principalSubdivision?: string;
    countryName?: string;
}

async function fromDevice(signal?: AbortSignal): Promise<WeatherLocation> {
    const { latitude, longitude } = await getCoords();
    try {
        const r = await getJson<ReverseGeocode>(
            `https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${latitude}&longitude=${longitude}&localityLanguage=es`,
            signal,
        );
        return {
            latitude,
            longitude,
            name: r.city || r.locality || "Ubicación actual",
            region: r.principalSubdivision,
            country: r.countryName,
        };
    } catch {
        return { latitude, longitude, name: "Ubicación actual" };
    }
}

interface IpLookup {
    success: boolean;
    city: string;
    region: string;
    country: string;
    latitude: number;
    longitude: number;
}

// Respaldo cuando el sistema no expone la geolocalización: aproximación por IP
async function fromIp(signal?: AbortSignal): Promise<WeatherLocation> {
    const r = await getJson<IpLookup>("https://ipwho.is/?lang=es", signal);
    if (!r.success) throw new Error("No se pudo obtener la ubicación");
    return { latitude: r.latitude, longitude: r.longitude, name: r.city, region: r.region, country: r.country };
}

export async function resolveLocation(source: LocationSource, signal?: AbortSignal): Promise<WeatherLocation> {
    try {
        const cached = JSON.parse(localStorage.getItem(LOCATION_CACHE_KEY) ?? "null");
        if (cached?.source === source && Date.now() - cached.savedAt < LOCATION_TTL_MS) return cached.location;
    } catch { /* caché corrupta o inaccesible */ }

    const location = source === "ip"
        ? await fromIp(signal)
        : await fromDevice(signal).catch(() => fromIp(signal));

    try {
        localStorage.setItem(LOCATION_CACHE_KEY, JSON.stringify({ location, source, savedAt: Date.now() }));
    } catch { /* sin almacenamiento, se vuelve a pedir la próxima vez */ }

    return location;
}

interface GeocodingResponse {
    results?: {
        name: string;
        latitude: number;
        longitude: number;
        admin1?: string;
        country?: string;
    }[];
}

// Buscador de ciudades de Open-Meteo, para elegir la ubicación a mano
export async function searchCities(query: string, signal?: AbortSignal): Promise<WeatherLocation[]> {
    const params = new URLSearchParams({ name: query, count: "6", language: "es", format: "json" });
    const { results = [] } = await getJson<GeocodingResponse>(
        `https://geocoding-api.open-meteo.com/v1/search?${params}`,
        signal,
    );
    return results.map((r) => ({
        latitude: r.latitude,
        longitude: r.longitude,
        name: r.name,
        region: r.admin1,
        country: r.country,
    }));
}

/* ----------------------------- Pronóstico ---------------------------- */

interface ForecastResponse {
    current: {
        temperature_2m: number;
        apparent_temperature: number;
        relative_humidity_2m: number;
        wind_speed_10m: number;
        precipitation: number;
        weather_code: number;
        is_day: number;
    };
    daily: {
        time: string[];
        weather_code: number[];
        temperature_2m_max: number[];
        temperature_2m_min: number[];
        precipitation_probability_max: (number | null)[];
        uv_index_max: (number | null)[];
        sunrise: string[];
        sunset: string[];
    };
}

export async function fetchWeather(
    { latitude, longitude }: WeatherLocation,
    { temperatureUnit, windUnit, forecastDays }: ForecastOptions,
    signal?: AbortSignal,
): Promise<WeatherData> {
    const params = new URLSearchParams({
        latitude: String(latitude),
        longitude: String(longitude),
        current: "temperature_2m,apparent_temperature,relative_humidity_2m,wind_speed_10m,precipitation,weather_code,is_day",
        daily: "weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,uv_index_max,sunrise,sunset",
        timezone: "auto",
        temperature_unit: temperatureUnit,
        wind_speed_unit: windUnit,
        forecast_days: String(forecastDays),
    });

    const { current: c, daily: d } = await getJson<ForecastResponse>(`${FORECAST_URL}?${params}`, signal);

    return {
        current: {
            temperature: c.temperature_2m,
            apparent: c.apparent_temperature,
            humidity: c.relative_humidity_2m,
            windSpeed: c.wind_speed_10m,
            precipitation: c.precipitation,
            code: c.weather_code,
            isDay: c.is_day === 1,
        },
        daily: d.time.map((date, i) => ({
            date,
            code: d.weather_code[i],
            max: d.temperature_2m_max[i],
            min: d.temperature_2m_min[i],
            precipitationChance: d.precipitation_probability_max[i],
            uvIndex: d.uv_index_max[i],
            sunrise: d.sunrise[i],
            sunset: d.sunset[i],
        })),
    };
}

/* ------------------------- Códigos WMO → UI -------------------------- */

interface WeatherInfo {
    label: string;
    icon: LucideIcon;
}

export function describeWeather(code: number, isDay = true): WeatherInfo {
    if (code === 0) return { label: "Despejado", icon: isDay ? Sun : Moon };
    if (code <= 2) return { label: code === 1 ? "Mayormente despejado" : "Parcialmente nublado", icon: isDay ? CloudSun : CloudMoon };
    if (code === 3) return { label: "Nublado", icon: Cloud };
    if (code <= 48) return { label: "Niebla", icon: CloudFog };
    if (code <= 57) return { label: "Llovizna", icon: CloudDrizzle };
    if (code <= 67) return { label: code >= 66 ? "Lluvia helada" : "Lluvia", icon: CloudRain };
    if (code <= 77) return { label: "Nieve", icon: CloudSnow };
    if (code <= 82) return { label: "Chubascos", icon: CloudRain };
    if (code <= 86) return { label: "Chubascos de nieve", icon: CloudSnow };
    if (code === 95) return { label: "Tormenta", icon: CloudLightning };
    return { label: "Tormenta con granizo", icon: CloudHail };
}
