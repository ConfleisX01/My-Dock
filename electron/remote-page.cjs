// Página que sirve GET / para enviar notificaciones desde el navegador del teléfono.
// Sin recursos externos: todo va inline (la CSP del servidor solo permite 'self').

const REMOTE_PAGE = /* html */ `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="theme-color" content="#0f0f12">
<title>My Dock · Enviar aviso</title>
<style>
  :root { color-scheme: dark; --bg:#0f0f12; --card:#1a1a20; --line:#2a2a33; --fg:#f2f2f5; --muted:#9a9aa6; --accent:#7c6cff; }
  * { box-sizing: border-box; }
  body { margin:0; min-height:100dvh; background:var(--bg); color:var(--fg);
         font:16px/1.4 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
         padding: max(16px, env(safe-area-inset-top)) 16px max(16px, env(safe-area-inset-bottom)); }
  main { max-width:480px; margin:0 auto; display:flex; flex-direction:column; gap:14px; }
  h1 { font-size:20px; margin:8px 0 0; }
  p.sub { margin:0; color:var(--muted); font-size:14px; }
  .card { background:var(--card); border:1px solid var(--line); border-radius:18px; padding:16px; display:flex; flex-direction:column; gap:12px; }
  label { display:flex; flex-direction:column; gap:6px; font-size:13px; color:var(--muted); }
  input, textarea, select { font:inherit; color:var(--fg); background:var(--bg); border:1px solid var(--line);
         border-radius:12px; padding:12px; width:100%; outline:none; }
  input:focus, textarea:focus, select:focus { border-color:var(--accent); }
  textarea { resize:vertical; min-height:90px; }
  .variants { display:grid; grid-template-columns:repeat(5,1fr); gap:6px; }
  .variants input { display:none; }
  .variants span { display:block; text-align:center; padding:10px 0; border-radius:10px; border:1px solid var(--line);
         font-size:12px; color:var(--muted); cursor:pointer; }
  .variants input:checked + span { color:var(--fg); border-color:var(--c); background:color-mix(in srgb, var(--c) 18%, transparent); }
  button { font:inherit; font-weight:600; border:0; border-radius:14px; padding:14px; background:var(--accent); color:#fff; cursor:pointer; }
  button:disabled { opacity:.5; }
  #status { min-height:20px; font-size:14px; text-align:center; color:var(--muted); }
  #status.ok { color:#4ade80; } #status.err { color:#f87171; }
  details { font-size:13px; color:var(--muted); }
  details .card { margin-top:8px; }
</style>
</head>
<body>
<main>
  <div>
    <h1>Enviar aviso al dock</h1>
    <p class="sub">Aparecerá como notificación emergente en la PC.</p>
  </div>

  <form id="form" class="card" autocomplete="off">
    <label>Título
      <input name="title" maxlength="80" placeholder="Ej. Llegó el paquete">
    </label>
    <label>Mensaje
      <textarea name="message" maxlength="300" placeholder="Escribe el mensaje…"></textarea>
    </label>
    <label>Origen
      <input name="source" maxlength="40" placeholder="Teléfono">
    </label>
    <div class="variants" role="radiogroup" aria-label="Tipo">
      <label><input type="radio" name="variant" value="default" checked><span style="--c:#a1a1aa">Normal</span></label>
      <label><input type="radio" name="variant" value="info"><span style="--c:#60a5fa">Info</span></label>
      <label><input type="radio" name="variant" value="success"><span style="--c:#4ade80">Éxito</span></label>
      <label><input type="radio" name="variant" value="warning"><span style="--c:#fbbf24">Aviso</span></label>
      <label><input type="radio" name="variant" value="danger"><span style="--c:#f87171">Error</span></label>
    </div>
    <button id="send" type="submit">Enviar</button>
    <div id="status" role="status"></div>
  </form>

  <details id="tokenBox">
    <summary>Token de acceso</summary>
    <div class="card">
      <label>Token (se guarda en este dispositivo)
        <input id="token" placeholder="Pega aquí el token" autocapitalize="off" spellcheck="false">
      </label>
    </div>
  </details>
</main>

<script>
(() => {
  const KEY = "my-dock:token";
  const $ = (id) => document.getElementById(id);
  const form = $("form"), status = $("status"), tokenInput = $("token"), sendBtn = $("send");

  const read = () => { try { return localStorage.getItem(KEY) || ""; } catch { return ""; } };
  const save = (t) => { try { localStorage.setItem(KEY, t); } catch {} };

  // El token puede venir en la URL (?token=...): se guarda y se quita de la barra de direcciones
  const fromUrl = new URLSearchParams(location.search).get("token");
  if (fromUrl) { save(fromUrl); history.replaceState(null, "", location.pathname); }
  tokenInput.value = fromUrl || read();
  if (!tokenInput.value) $("tokenBox").open = true;
  tokenInput.addEventListener("change", () => save(tokenInput.value.trim()));

  const setStatus = (text, kind = "") => { status.textContent = text; status.className = kind; };

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const data = Object.fromEntries(new FormData(form));
    if (!data.title.trim() && !data.message.trim()) return setStatus("Escribe un título o un mensaje", "err");
    if (!data.source.trim()) data.source = "Teléfono";

    sendBtn.disabled = true;
    setStatus("Enviando…");
    try {
      const res = await fetch("/notify", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Authorization": "Bearer " + tokenInput.value.trim() },
        body: JSON.stringify(data),
      });
      if (res.ok) {
        setStatus("Enviado ✓", "ok");
        form.elements.title.value = ""; form.elements.message.value = "";
      } else {
        const body = await res.json().catch(() => ({}));
        if (res.status === 401) $("tokenBox").open = true;
        setStatus(body.error || ("Error " + res.status), "err");
      }
    } catch {
      setStatus("No se pudo conectar con la PC", "err");
    } finally {
      sendBtn.disabled = false;
    }
  });
})();
</script>
</body>
</html>`;

module.exports = { REMOTE_PAGE };
