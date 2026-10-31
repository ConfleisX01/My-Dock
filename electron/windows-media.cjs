const { helperPath, spawnHelper, fs } = require("./helper-process.cjs");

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
 * Lee lo que se reproduce en Windows y avisa con onChange(state | null).
 * Devuelve { send(command), getLast(), stop() }.
 */
function startWindowsMedia(onChange) {
    const noop = { send() {}, getLast: () => null, stop() {} };

    if (process.platform !== "win32") return noop;

    const exe = helperPath();
    if (!fs.existsSync(exe)) {
        console.warn(`[dock] helper no encontrado: ${exe} (¿ejecutaste helper/build.ps1?)`);
        return noop;
    }

    let last = null;

    const helper = spawnHelper({
        exe,
        args: ["--media"],
        label: "media",
        onMessage(msg) {
            if (msg.type !== "media") return;
            last = sanitize(msg.state);
            onChange(last);
        },
    });

    return {
        send(command) {
            // Lista blanca: nunca se escribe en el helper algo que no sea un comando conocido
            if (COMMANDS.has(command)) helper.send(command);
        },
        getLast: () => last,
        stop: () => helper.stop(),
    };
}

module.exports = { startWindowsMedia };
