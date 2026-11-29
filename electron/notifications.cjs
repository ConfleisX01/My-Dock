const http = require("http");
const os = require("os");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { app, globalShortcut } = require("electron");
const { REMOTE_PAGE } = require("./remote-page.cjs");

const PORT = 47200;
// Escucha en todas las interfaces para que el teléfono llegue por la IP de la PC,
// pero cada petición se filtra: solo se aceptan IPs de la red local (ver isPrivateAddress)
const HOST = "0.0.0.0";
const MAX_BODY = 10 * 1024;
const VARIANTS = ["default", "success", "info", "warning", "danger"];

// Límite por IP remota: N avisos por ventana de tiempo
const RATE_LIMIT = 20;
const RATE_WINDOW_MS = 10_000;

/** Valida y normaliza lo que llega desde fuera */
function normalize(raw, defaults = {}) {
    if (!raw || typeof raw !== "object") return null;

    const title = typeof raw.title === "string" ? raw.title.trim().slice(0, 80) : "";
    const message = typeof raw.message === "string" ? raw.message.trim().slice(0, 300) : "";
    if (!title && !message) return null;

    const source = typeof raw.source === "string" ? raw.source.trim().slice(0, 40) : "";

    return {
        id: crypto.randomUUID(),
        variant: VARIANTS.includes(raw.variant) ? raw.variant : "default",
        title: title || "Nueva notificación",
        source: source || defaults.source || "Sistema",
        message,
        receivedAt: Date.now(),
        origin: defaults.origin || "local",
    };
}

// ---------------------------------------------------------------------------
// Seguridad: solo red local + token para los dispositivos que no son la propia PC
// ---------------------------------------------------------------------------

/** Quita el prefijo IPv4-mapeado (::ffff:192.168.1.5 → 192.168.1.5) */
function cleanAddress(address = "") {
    return address.startsWith("::ffff:") ? address.slice(7) : address;
}

function isLoopback(address) {
    return address === "::1" || address.startsWith("127.");
}

/** true si la IP pertenece a un rango privado / de red local (RFC 1918, link-local, ULA) */
function isPrivateAddress(address) {
    if (isLoopback(address)) return true;

    const v4 = address.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
    if (v4) {
        const [a, b] = [Number(v4[1]), Number(v4[2])];
        return (
            a === 10 ||                          // 10.0.0.0/8
            (a === 172 && b >= 16 && b <= 31) || // 172.16.0.0/12
            (a === 192 && b === 168) ||          // 192.168.0.0/16
            (a === 169 && b === 254)             // 169.254.0.0/16 (link-local)
        );
    }

    const lower = address.toLowerCase();
    return lower.startsWith("fe80:") || lower.startsWith("fc") || lower.startsWith("fd"); // link-local / ULA
}

/** Token persistente en la carpeta de datos de la app; se genera la primera vez */
function loadToken() {
    const file = path.join(app.getPath("userData"), "remote-notifications.json");
    try {
        const saved = JSON.parse(fs.readFileSync(file, "utf8"));
        if (typeof saved.token === "string" && saved.token.length >= 16) return saved.token;
    } catch {
        // no existe o está corrupto: se genera uno nuevo
    }

    const token = crypto.randomBytes(16).toString("base64url");
    try {
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, JSON.stringify({ token }, null, 2));
    } catch (err) {
        console.error("[dock] no se pudo guardar el token remoto:", err.message);
    }
    return token;
}

function safeEqual(a, b) {
    const ba = Buffer.from(String(a));
    const bb = Buffer.from(String(b));
    return ba.length === bb.length && crypto.timingSafeEqual(ba, bb);
}

/** Lee el token de `Authorization: Bearer`, `X-Dock-Token` o `?token=` */
function readToken(req, url) {
    const auth = req.headers["authorization"] || "";
    if (auth.toLowerCase().startsWith("bearer ")) return auth.slice(7).trim();
    return req.headers["x-dock-token"] || url.searchParams.get("token") || "";
}

function createRateLimiter() {
    const hits = new Map(); // ip -> { count, resetAt }

    const sweep = setInterval(() => {
        const now = Date.now();
        for (const [ip, entry] of hits) if (entry.resetAt <= now) hits.delete(ip);
    }, RATE_WINDOW_MS);
    sweep.unref();

    return {
        allow(ip) {
            const now = Date.now();
            const entry = hits.get(ip);
            if (!entry || entry.resetAt <= now) {
                hits.set(ip, { count: 1, resetAt: now + RATE_WINDOW_MS });
                return true;
            }
            return ++entry.count <= RATE_LIMIT;
        },
        stop: () => clearInterval(sweep),
    };
}

/** IPv4 de la PC en la red local (Wi-Fi / Ethernet), para mostrar las URLs */
function localAddresses() {
    return Object.values(os.networkInterfaces())
        .flat()
        .filter((i) => i && i.family === "IPv4" && !i.internal && isPrivateAddress(i.address))
        .map((i) => i.address);
}

// ---------------------------------------------------------------------------
// Servidor
// ---------------------------------------------------------------------------

function send(res, status, body, headers = {}) {
    const json = body !== undefined;
    res.writeHead(status, json ? { "Content-Type": "application/json", ...headers } : headers);
    res.end(json ? JSON.stringify(body) : undefined);
}

/**
 * Servidor de notificaciones accesible desde la red local.
 *
 *   POST http://<ip-de-la-pc>:47200/notify
 *   Headers: Content-Type: application/json
 *            Authorization: Bearer <token>      (no hace falta desde la propia PC)
 *   Body:    { "title": "...", "message": "...", "source": "...", "variant": "success" }
 *
 *   GET  http://<ip-de-la-pc>:47200/?token=<token>   → página para enviar avisos desde el teléfono
 *
 * Las peticiones desde IPs que no son de la red local se rechazan con 403.
 */
function startNotificationServer(onNotification) {
    const token = loadToken();
    const limiter = createRateLimiter();

    const server = http.createServer((req, res) => {
        const remote = cleanAddress(req.socket.remoteAddress);

        // 1) Solo red local
        if (!isPrivateAddress(remote)) {
            req.socket.destroy();
            return;
        }

        const url = new URL(req.url || "/", "http://localhost");

        // 2) Página para el teléfono (el token lo pide la propia página al enviar)
        if (req.method === "GET" && url.pathname === "/") {
            res.writeHead(200, {
                "Content-Type": "text/html; charset=utf-8",
                "Cache-Control": "no-store",
                "Referrer-Policy": "no-referrer",
                "Content-Security-Policy":
                    "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; form-action 'none'; frame-ancestors 'none'",
            });
            res.end(REMOTE_PAGE);
            return;
        }

        if (req.method !== "POST" || url.pathname !== "/notify") {
            send(res, 404);
            return;
        }

        // 3) Token obligatorio salvo desde la propia PC
        const local = isLoopback(remote);
        if (!local && !safeEqual(readToken(req, url), token)) {
            send(res, 401, { error: "Token inválido" });
            return;
        }

        if (!limiter.allow(remote)) {
            send(res, 429, { error: "Demasiadas notificaciones, espera un momento" });
            return;
        }

        // application/json obliga al navegador a hacer preflight CORS (que no respondemos),
        // así una web cualquiera abierta en la red no puede enviar avisos
        if (!(req.headers["content-type"] || "").startsWith("application/json")) {
            send(res, 415, { error: "Usa Content-Type: application/json" });
            return;
        }

        let body = "";
        let aborted = false;
        req.on("data", (chunk) => {
            if (aborted) return;
            body += chunk;
            if (body.length > MAX_BODY) {
                aborted = true;
                send(res, 413, { error: "Cuerpo demasiado grande" });
                req.destroy();
            }
        });

        req.on("end", () => {
            if (aborted) return;
            let raw;
            try {
                raw = JSON.parse(body);
            } catch {
                send(res, 400, { error: "JSON inválido" });
                return;
            }

            const notification = normalize(raw, {
                source: local ? "Sistema" : "Red local",
                origin: local ? "local" : "network",
            });
            if (!notification) {
                send(res, 400, { error: "Falta title o message" });
                return;
            }

            onNotification(notification);
            send(res, 202, { id: notification.id });
        });
    });

    server.on("error", (err) => console.error("[dock] servidor de notificaciones:", err.message));
    server.on("close", () => limiter.stop());

    server.listen(PORT, HOST, () => {
        console.log(`[dock] notificaciones: http://127.0.0.1:${PORT}/notify (local, sin token)`);
        for (const ip of localAddresses()) {
            console.log(`[dock] desde el teléfono: http://${ip}:${PORT}/?token=${token}`);
        }
    });

    return server;
}

/** Atajo para probar sin escribir curl: Ctrl+Alt+Mayús+N (Ctrl+Alt+N abre las notificaciones) */
function registerTestShortcut(onNotification) {
    const samples = [
        { variant: "default", title: "Nuevo mensaje", source: "Whatsapp", message: "Hola, ¿estás disponible para una llamada rápida?" },
        { variant: "success", title: "Build completado", source: "CI", message: "La compilación terminó sin errores." },
        { variant: "info", title: "Recordatorio", source: "Calendario", message: "Reunión de equipo en 10 minutos." },
        { variant: "warning", title: "Batería baja", source: "Sistema", message: "Queda un 15% de batería." },
        { variant: "danger", title: "Falló el despliegue", source: "CI", message: "El job 'deploy' terminó con error." },
    ];
    let i = 0;

    const ok = globalShortcut.register("CommandOrControl+Alt+Shift+N", () => {
        const n = normalize(samples[i++ % samples.length]);
        if (n) onNotification(n);
    });
    if (!ok) console.warn("[dock] no se pudo registrar Ctrl+Alt+Mayús+N (¿está en uso?)");
}

module.exports = { startNotificationServer, registerTestShortcut, normalize };
