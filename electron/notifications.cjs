const http = require("http");
const crypto = require("crypto");
const { globalShortcut } = require("electron");

const PORT = 47200;
const HOST = "127.0.0.1"; // solo local, nunca 0.0.0.0
const MAX_BODY = 10 * 1024;
const VARIANTS = ["default", "success", "info", "warning", "danger"];

/** Valida y normaliza lo que llega desde fuera */
function normalize(raw) {
    if (!raw || typeof raw !== "object") return null;

    const title = typeof raw.title === "string" ? raw.title.trim().slice(0, 80) : "";
    const message = typeof raw.message === "string" ? raw.message.trim().slice(0, 300) : "";
    if (!title && !message) return null;

    return {
        id: crypto.randomUUID(),
        variant: VARIANTS.includes(raw.variant) ? raw.variant : "default",
        title: title || "Nueva notificación",
        source: typeof raw.source === "string" ? raw.source.trim().slice(0, 40) : "Sistema",
        message,
    };
}

/**
 * Servidor local: POST http://127.0.0.1:47200/notify
 * Body JSON: { "title": "...", "message": "...", "source": "...", "variant": "success" }
 */
function startNotificationServer(onNotification) {
    const server = http.createServer((req, res) => {
        if (req.method !== "POST" || req.url !== "/notify") {
            res.writeHead(404).end();
            return;
        }

        if (!(req.headers["content-type"] || "").startsWith("application/json")) {
            res.writeHead(415).end();
            return;
        }

        let body = "";
        req.on("data", (chunk) => {
            body += chunk;
            if (body.length > MAX_BODY) {
                res.writeHead(413).end();
                req.destroy();
            }
        });

        req.on("end", () => {
            try {
                const notification = normalize(JSON.parse(body));
                if (!notification) {
                    res.writeHead(400).end();
                    return;
                }

                onNotification(notification);
                res.writeHead(202, { "Content-Type": "application/json" });
                res.end(JSON.stringify({ id: notification.id }));
            } catch {
                res.writeHead(400).end();
            }
        });
    });

    server.on("error", (err) => console.error("[dock] servidor de notificaciones:", err.message));
    server.listen(PORT, HOST, () => console.log(`[dock] escuchando en http://${HOST}:${PORT}/notify`));
    return server;
}

/** Atajo para probar sin escribir curl: Ctrl+Alt+N */
function registerTestShortcut(onNotification) {
    const samples = [
        { variant: "default", title: "Nuevo mensaje", source: "Whatsapp", message: "Hola, ¿estás disponible para una llamada rápida?" },
        { variant: "success", title: "Build completado", source: "CI", message: "La compilación terminó sin errores." },
        { variant: "info", title: "Recordatorio", source: "Calendario", message: "Reunión de equipo en 10 minutos." },
        { variant: "warning", title: "Batería baja", source: "Sistema", message: "Queda un 15% de batería." },
        { variant: "danger", title: "Falló el despliegue", source: "CI", message: "El job 'deploy' terminó con error." },
    ];
    let i = 0;

    const ok = globalShortcut.register("CommandOrControl+Alt+N", () => {
        const n = normalize(samples[i++ % samples.length]);
        if (n) onNotification(n);
    });
    if (!ok) console.warn("[dock] no se pudo registrar Ctrl+Alt+N (¿está en uso?)");
}

module.exports = { startNotificationServer, registerTestShortcut, normalize };