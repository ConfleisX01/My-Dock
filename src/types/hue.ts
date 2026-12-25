// Luz Philips Hue por Bluetooth (ver src-tauri/src/hue.rs y hue/hue_service.py)

/** off: píldora desactivada · searching: buscando el foco · unavailable: falta Python o HueBLE */
export type HueStatus = "off" | "searching" | "connected" | "unavailable";

export interface HueState {
    address: string | null; // dirección Bluetooth del foco conectado
    name: string | null;
    power: boolean | null;
    brightness: number | null; // %
    mode: "color" | "temperature" | null;
    kelvin: number | null;
    xy: [number, number] | null;
    color: string | null; // #rrggbb aproximado, para pintarlo en la UI
    effect: string | null; // efecto nativo activo (clave de catalog.effects)
    animation: string | null; // animación por software (clave de catalog.animations, o "amanecer (15 min)"…)
    timerEndsAt: number | null; // ms epoch del apagado programado
    supportsEffects: boolean;
    // Lo que puso el dock y sigue puesto (servicios de antes de la 1.8 no los mandan)
    scene?: string | null; // clave de catalog.scenes
    named?: string | null; // clave de catalog.colors
    gradual?: { kind: "wake" | "sleep"; minutes: number } | null; // amanecer o dormir en marcha
}

export interface HueOption {
    key: string;
    name: string;
}

export interface HueScene extends HueOption {
    color: string;
    custom: boolean;
}

export interface HueCatalog {
    scenes: HueScene[];
    effects: HueOption[];
    animations: HueOption[];
    colors: { key: string; name?: string; color: string }[];
}

/** Foco encontrado al buscar en Configuración */
export interface HueDevice {
    address: string; // "AA:BB:CC:DD:EE:FF"
    name: string | null; // el que anuncia (el de la app de Hue), si lo da
    rssi: number | null; // dBm: más cerca de 0, más cerca está
}

export interface HueScanResult {
    ok: boolean;
    devices: HueDevice[];
    error?: string;
}

export interface HueSnapshot {
    status: HueStatus;
    message: string;
    state: HueState | null;
    catalog: HueCatalog | null;
}

export type HueCommand =
    | { cmd: "power"; on: boolean; fade?: number }
    | { cmd: "toggle" | "random" | "stop" | "timer_cancel" | "refresh" }
    | { cmd: "brightness"; value: number }
    | { cmd: "color"; color: string }
    | { cmd: "temperature"; kelvin: number }
    | { cmd: "scene" | "delete_scene"; key: string }
    | { cmd: "effect" | "animation"; key: string; speed?: number }
    | { cmd: "wake" | "sleep" | "timer"; minutes: number }
    | { cmd: "save_scene"; name: string };
