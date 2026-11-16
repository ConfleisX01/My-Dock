const COMMANDS = new Set(["toggle", "next", "previous"]);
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

/**
 * Lee lo que se reproduce en Windows (módulo "media" del helper compartido)
 * y avisa con onChange(state | null).
 * Devuelve { send(command), getLast(), stop() }.
 */
function startWindowsMedia(hub, onChange) {
    const noop = { send() {}, getLast: () => null, stop() {} };

    if (!hub.available) return noop;

    let last = null;

    const off = hub.on("media", (msg) => {
        if (msg.type !== "media") return;
        last = sanitize(msg.state);
        onChange(last);
    });

    return {
        send(command) {
            // Lista blanca: nunca se escribe en el helper algo que no sea un comando conocido
            if (COMMANDS.has(command)) hub.send("media", command);
        },
        getLast: () => last,
        stop: off,
    };
}

module.exports = { startWindowsMedia };
