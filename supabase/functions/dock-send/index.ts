// Edge Function: el teléfono (MacroDroid, Tasker, HTTP Shortcuts…) envía un aviso al dock por
// internet, con el mismo JSON que POST /notify en la red local:
//
//   POST https://<proyecto>.supabase.co/functions/v1/dock-send
//   Authorization: Bearer <DOCK_SEND_TOKEN>
//   Content-Type: application/json
//   { "title": "…", "message": "…", "source": "WhatsApp", "variant": "info" }
//
// Secretos (Supabase › Edge Functions › Secrets, o `supabase secrets set`):
//   DOCK_SEND_TOKEN  un token largo y aleatorio, solo para enviar (no da acceso a leer nada)
//   DOCK_OWNER_ID    el id de tu usuario (Authentication › Users)
// SUPABASE_URL y SUPABASE_SERVICE_ROLE_KEY los pone Supabase solo.
//
// Despliegue (sin JWT de Supabase: la protege DOCK_SEND_TOKEN):
//   supabase functions deploy dock-send --no-verify-jwt

import { createClient } from "npm:@supabase/supabase-js@2";

const VARIANTS = ["default", "success", "info", "warning", "danger"];
const MAX_BODY = 16 * 1024;

const SEND_TOKEN = Deno.env.get("DOCK_SEND_TOKEN") ?? "";
const OWNER_ID = Deno.env.get("DOCK_OWNER_ID") ?? "";
const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
    auth: { persistSession: false },
});

const json = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

/** Comparación en tiempo constante (no revela cuántos caracteres coinciden) */
function safeEqual(a: string, b: string): boolean {
    const ea = new TextEncoder().encode(a);
    const eb = new TextEncoder().encode(b);
    let diff = ea.length ^ eb.length;
    for (let i = 0; i < Math.max(ea.length, eb.length); i++) diff |= (ea[i] ?? 0) ^ (eb[i] ?? 0);
    return diff === 0;
}

const text = (value: unknown, max: number) =>
    typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, max) : "";

Deno.serve(async (req) => {
    if (req.method !== "POST") return json(405, { error: "Usa POST" });
    if (SEND_TOKEN.length < 24 || !OWNER_ID) return json(500, { error: "Faltan DOCK_SEND_TOKEN o DOCK_OWNER_ID" });

    const auth = req.headers.get("Authorization") ?? "";
    const token = auth.startsWith("Bearer ") ? auth.slice(7) : (req.headers.get("X-Dock-Token") ?? "");
    if (!safeEqual(token, SEND_TOKEN)) return json(401, { error: "Token inválido" });

    const raw = await req.text();
    if (raw.length > MAX_BODY) return json(413, { error: "Cuerpo demasiado grande" });
    let body: Record<string, unknown>;
    try {
        body = JSON.parse(raw);
    } catch {
        return json(400, { error: "JSON inválido" });
    }
    if (!body || typeof body !== "object") return json(400, { error: "JSON inválido" });

    const title = text(body.title, 80);
    const message = text(body.message, 300);
    if (!title && !message) return json(400, { error: "Falta title o message" });
    const variant = typeof body.variant === "string" && VARIANTS.includes(body.variant) ? body.variant : "default";

    const { data, error } = await db
        .from("dock_messages")
        .insert({ owner: OWNER_ID, title, message, source: text(body.source, 40), variant })
        .select("id")
        .single();
    if (error) {
        console.error("dock-send:", error.message);
        return json(500, { error: "No se pudo guardar el aviso" });
    }
    return json(202, { id: data.id });
});
