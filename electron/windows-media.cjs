const COMMANDS = new Set(["toggle", "next", "previous", "volume-get", "mute"]);
const SEEK = /^seek \d{1,10}$/; // seek <ms>
const VOLUME = /^(volume [+-]\d{1,3}|volume-set \d{1,3})$/; // cambio relativo o nivel 0-100
const STATS = /^stats (0|[1-9]\d{2,4})$/; // monitor del sistema: cada cuántos ms (0 = parar)
const STATUSES = new Set(["playing", "paused", "stopped"]);

const str = (value, max) => (typeof value === "string" ? value.slice(0, max) : "");

/** Valida lo que llega del helper antes de enviarlo a la UI */
function sanitize(state) {
    if (!state || typeof state !== "object") return null;

    const thumbnail =
        typeof state.thumbnail === "string" &&
        state.thumbnail.startsWith("data:image/") &&
        state.thumbnail.length < 900_000
            ? state.thumbnail
            : undefined;

    return {
        title: str(state.title, 200),
        artist: str(state.artist, 200),
        album: str(state.album, 200),
        app: str(state.app, 60),
        status: STATUSES.has(state.status) ? state.status : "stopped",
        canPrevious: Boolean(state.canPrevious),
        canNext: Boolean(state.canNext),
        thumbnail,
    };
}

const num = (value, min, max) => (typeof value === "number" && Number.isFinite(value) && value >= min && value <= max ? value : null);

/** Línea de tiempo de la pista: posición en el instante `updatedAt` (la UI la extrapola) */
function sanitizeTimeline(timeline) {
    if (!timeline || typeof timeline !== "object") return null;
    const durationMs = num(timeline.durationMs, 1000, 7 * 24 * 3600 * 1000);
    const updatedAt = num(timeline.updatedAt, 0, Number.MAX_SAFE_INTEGER);
    if (durationMs === null || updatedAt === null) return null;
    return {
        positionMs: Math.min(num(timeline.positionMs, 0, Number.MAX_SAFE_INTEGER) ?? 0, durationMs),
        durationMs,
        updatedAt,
        rate: num(timeline.rate, 0.01, 16) ?? 1,
        canSeek: Boolean(timeline.canSeek),
    };
}

/** Volumen general de Windows: { level: 0-100, muted, external } (external: cambiado fuera del dock) */
function sanitizeVolume(volume, external) {
    if (!volume || typeof volume !== "object") return null;
    const level = num(volume.level, 0, 100);
    return level === null ? null : { level: Math.round(level), muted: Boolean(volume.muted), external: Boolean(external) };
}

/** Monitor del sistema: cpu/gpu en %, ram en bytes, red en bytes/s */
function sanitizeStats(msg) {
    const pct = (v) => num(v, 0, 100);
    const bytes = (v) => num(v, 0, Number.MAX_SAFE_INTEGER);
    return {
        cpu: pct(msg.cpu),
        gpu: pct(msg.gpu),
        ram: { used: bytes(msg.ram?.used) ?? 0, total: bytes(msg.ram?.total) ?? 0 },
        net: { down: bytes(msg.net?.down) ?? 0, up: bytes(msg.net?.up) ?? 0 },
        at: Date.now(),
    };
}

/** Apps usando el micrófono o la cámara: { microphone: [{ id, name }], camera: [...] } */
function sanitizePrivacy(msg) {
    const list = (apps) =>
        (Array.isArray(apps) ? apps : [])
            .slice(0, 20)
            .map((a) => ({ id: str(a?.id, 300), name: str(a?.name, 120).trim() }))
            .filter((a) => a.id && a.name);
    return { microphone: list(msg.microphone), camera: list(msg.camera) };
}

/** Nueva salida de audio predeterminada: { name } */
function sanitizeDevice(device) {
    if (!device || typeof device !== "object") return null;
    const name = str(device.name, 120).trim();
    return name ? { name } : null;
}

/**
 * Lee lo que se reproduce en Windows (módulo "media" del helper compartido)
 * y avisa con onChange(state | null), onTimeline(timeline | null), onVolume(volume | null) y
 * onAudioDevice(device | null), onPrivacy({ microphone, camera }) y onStats(stats).
 * Devuelve { send(command), getLast(), getTimeline(), stop() }.
 */
function startWindowsMedia(hub, onChange, onTimeline = () => {}, onVolume = () => {}, onAudioDevice = () => {}, onPrivacy = () => {}, onStats = () => {}) {
    const noop = { send() {}, getLast: () => null, getTimeline: () => null, getPrivacy: () => null, stop() {} };

    if (!hub.available) return noop;

    let last = null;
    let timeline = null;
    let privacy = null;
    let statsCommand = null; // se repite si el helper se reinicia

    const off = hub.on("media", (msg) => {
        if (msg.type === "media") {
            last = sanitize(msg.state);
            if (!last) timeline = null;
            onChange(last);
        } else if (msg.type === "timeline") {
            timeline = sanitizeTimeline(msg.timeline);
            onTimeline(timeline);
        } else if (msg.type === "volume") {
            // Respuesta a un comando del dock o cambio externo (teclas de volumen, Windows...)
            onVolume(sanitizeVolume(msg.volume, msg.external));
        } else if (msg.type === "audio-device") {
            onAudioDevice(sanitizeDevice(msg.device));
        } else if (msg.type === "privacy") {
            privacy = sanitizePrivacy(msg);
            onPrivacy(privacy);
        } else if (msg.type === "stats") {
            onStats(sanitizeStats(msg));
        } else if (msg.type === "status" && msg.status === "ready" && statsCommand) {
            hub.send("media", statsCommand); // helper (re)iniciado: el monitor sigue midiendo
        }
    });

    return {
        send(command) {
            // Lista blanca: nunca se escribe en el helper algo que no sea un comando conocido
            if (typeof command !== "string") return;
            if (STATS.test(command)) statsCommand = command === "stats 0" ? null : command;
            if (COMMANDS.has(command) || SEEK.test(command) || VOLUME.test(command) || STATS.test(command)) hub.send("media", command);
        },
        getLast: () => last,
        getTimeline: () => timeline,
        getPrivacy: () => privacy,
        stop: off,
    };
}

module.exports = { startWindowsMedia };
