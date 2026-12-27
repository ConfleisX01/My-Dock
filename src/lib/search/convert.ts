// Conversiones del buscador: «5 km a mi», «70 kg en lb», «30 c a f». Longitud, peso, volumen y
// temperatura; nada que necesite internet (monedas no).

import { fold } from "@/lib/text";

type Dimension = "length" | "mass" | "volume" | "temperature";

interface Unit {
    dimension: Dimension;
    factor: number; // a la unidad base (m, kg, l); la temperatura va aparte
    name: string; // cómo se escribe en el resultado
}

const UNITS: Record<string, Unit> = {
    km: { dimension: "length", factor: 1000, name: "km" },
    m: { dimension: "length", factor: 1, name: "m" },
    cm: { dimension: "length", factor: 0.01, name: "cm" },
    mm: { dimension: "length", factor: 0.001, name: "mm" },
    mi: { dimension: "length", factor: 1609.344, name: "millas" },
    ft: { dimension: "length", factor: 0.3048, name: "pies" },
    in: { dimension: "length", factor: 0.0254, name: "pulgadas" },
    yd: { dimension: "length", factor: 0.9144, name: "yardas" },
    kg: { dimension: "mass", factor: 1, name: "kg" },
    g: { dimension: "mass", factor: 0.001, name: "g" },
    lb: { dimension: "mass", factor: 0.45359237, name: "libras" },
    oz: { dimension: "mass", factor: 0.028349523125, name: "onzas" },
    l: { dimension: "volume", factor: 1, name: "litros" },
    ml: { dimension: "volume", factor: 0.001, name: "ml" },
    gal: { dimension: "volume", factor: 3.785411784, name: "galones" },
    c: { dimension: "temperature", factor: 1, name: "°C" },
    f: { dimension: "temperature", factor: 1, name: "°F" },
};

// Otras formas de escribirlas (ya sin tildes)
const ALIASES: Record<string, string> = {
    kilometros: "km", kilometro: "km", metros: "m", metro: "m", centimetros: "cm", centimetro: "cm", milimetros: "mm",
    millas: "mi", milla: "mi", pies: "ft", pie: "ft", pulgadas: "in", pulgada: "in", pulg: "in", yardas: "yd",
    kilos: "kg", kilo: "kg", kilogramos: "kg", gramos: "g", gramo: "g", libras: "lb", libra: "lb", lbs: "lb", onzas: "oz", onza: "oz",
    litros: "l", litro: "l", mililitros: "ml", galones: "gal", galon: "gal",
    "°c": "c", celsius: "c", centigrados: "c", "°f": "f", fahrenheit: "f",
};

const PATTERN = /^(-?\d+(?:[.,]\d+)?)\s*([a-z°]+)\s+(?:a|en|to|->)\s+([a-z°]+)$/;

const unitOf = (text: string) => UNITS[ALIASES[text] ?? text];

const formatter = new Intl.NumberFormat("es-MX", { maximumFractionDigits: 4 });

export interface Conversion {
    value: number;
    /** «3.1069 millas» */
    text: string;
    /** «5 km» */
    from: string;
}

/** La conversión que pide el texto, o null si no es una */
export function convert(input: string): Conversion | null {
    const m = PATTERN.exec(fold(input.trim()).replace(/\s+/g, " "));
    if (!m) return null;
    const amount = Number(m[1].replace(",", "."));
    const from = unitOf(m[2]);
    const to = unitOf(m[3]);
    if (!from || !to || from.dimension !== to.dimension || from === to || !Number.isFinite(amount)) return null;

    let value: number;
    if (from.dimension === "temperature") value = from.name === "°C" ? (amount * 9) / 5 + 32 : ((amount - 32) * 5) / 9;
    else value = (amount * from.factor) / to.factor;
    return { value, text: `${formatter.format(value)} ${to.name}`, from: `${formatter.format(amount)} ${from.name}` };
}

/** El número para copiar: sin separador de miles y con punto decimal */
export const plainNumber = (value: number) => String(Math.round(value * 1e4) / 1e4);
