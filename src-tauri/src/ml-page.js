// El script de My Dock en las páginas de Mercado Libre (src-tauri/src/mercadolibre.rs). Corre en
// cada página de sus ventanas antes que los de la página, y Rust lo llama con su CONFIG:
//
//   { mode: "login" }  la ventana para iniciar sesión: avisa cuando ya se ve tu cuenta
//   { mode: "map", id, url, order, product, slot }  la del mapa: la página es invisible. En la
//      lista de tus compras busca el item de la compra: por su número (id, si el paquete ya tiene
//      su página url; order, los últimos 4 de su correo), por el producto o, si solo uno lo trae,
//      el que trae el mapa del repartidor (los que van en camino lo traen en la lista). Deja ver
//      solo ese mapa, donde cae el hueco de la tarjeta (slot: left, top, width, height y las
//      esquinas, en píxeles CSS de esta ventana); si el item no lo trae, entra en la página de la
//      compra (la del enlace de su foto) y lo busca ahí
//   { mode: "list" }  la que lee tu lista de compras (una ventana que no se ve): de cada item (un
//      <li>), la página de su compra, sus renglones, el nombre del producto si lo dice y si trae
//      el mapa (list)
//
// Lo que pasa queda en window.__myDockMap ({ state, info, list, url }), que Rust lee cada poco.
// info solo dice qué se encontró (cuántos marcos y de qué sitios); list va solo al dock, que guarda
// de cada compra su página, el producto y el estado; url, la página de la compra del mapa que se ve.
(function (CONFIG) {
    "use strict";
    if (window.top !== window) return;

    const status = { state: "start", info: null, list: null, url: null };
    try {
        Object.defineProperty(window, "__myDockMap", { value: status });
    } catch (_) {
        return; // ya corre en esta página
    }
    const set = (state, info) => {
        status.state = state;
        status.info = info ?? null;
    };

    /** Sin acentos, en minúsculas y con un solo espacio (como plain() en src/lib/email-text.ts) */
    const fold = (text) =>
        String(text ?? "")
            .normalize("NFD")
            .replace(/\p{Diacritic}/gu, "")
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, " ")
            .trim();

    const ACCOUNT = /^myaccount\.mercadolibre\.com(\.[a-z]{2})?$/i;
    const STORE = /(^|\.)mercadolibre\.com(\.[a-z]{2})?$/i;
    const LOGIN_PATH = /\/(lgz|login|signin|registration)(\/|$)/i;
    /** La página de una compra: …/my-purchases/2000000000000001/status, …/purchases/…/detail */
    const PURCHASE = /\/(?:my-purchases|my_purchases|purchases)\/(\d{6,})/i;
    const onLogin = STORE.test(location.hostname) && (LOGIN_PATH.test(location.pathname) || /^auth\./i.test(location.hostname));
    const onAccount = ACCOUNT.test(location.hostname) && !onLogin;

    // --- Iniciar sesión --------------------------------------------------------------------------------

    if (CONFIG.mode === "login") {
        if (onLogin) {
            set("login");
            return;
        }
        if (!onAccount) return;
        // Las páginas de tu cuenta solo se ven con la sesión iniciada (si no, mandan a la de entrar)
        let timer = 0;
        const confirm = () => {
            timer = setTimeout(() => set("signed-in"), 2000);
        };
        if (document.readyState === "complete") confirm();
        else addEventListener("load", confirm, { once: true });
        addEventListener("pagehide", () => clearTimeout(timer), { once: true });
        return;
    }
    const MAP = CONFIG.mode === "map";
    if (!MAP && CONFIG.mode !== "list") return;

    // --- El mapa: la página, invisible -------------------------------------------------------------------

    const slot = { left: 0, top: 0, width: 380, height: 236, radius: [0, 0, 0, 0], ...CONFIG.slot };
    const sheet = (css) => {
        const s = new CSSStyleSheet();
        s.replaceSync(css);
        return s;
    };
    // Desde el principio, para que no se vea la página mientras carga (sin tocar su HTML: React la
    // arma y no debe encontrar nada que no puso). Cada elemento y no solo <html>: lo que pide
    // visibility: visible para sí (un aviso, un menú) le gana a lo heredado
    const HIDDEN = sheet(
        "html,html *:not([data-my-dock-map],[data-my-dock-map] *){visibility:hidden!important}html,body{background:transparent!important}html{scrollbar-width:none!important}",
    );
    // Con el mapa: él solo, fijo en el hueco. Lo que lo rodea no puede moverlo (con un transform, un
    // position: fixed queda dentro de ese elemento y no de la ventana)
    const SHOWN = sheet(
        [
            "html,body{overflow:hidden!important}",
            "[data-my-dock-chain]{transform:none!important;translate:none!important;rotate:none!important;scale:none!important;filter:none!important;backdrop-filter:none!important;perspective:none!important;contain:none!important;container-type:normal!important;will-change:auto!important;clip-path:none!important;mask:none!important;opacity:1!important;content-visibility:visible!important;zoom:1!important}",
            "[data-my-dock-map]{visibility:visible!important;position:fixed!important;z-index:2147483647!important;margin:0!important;padding:0!important;max-width:none!important;max-height:none!important;min-width:0!important;min-height:0!important;box-sizing:border-box!important;overflow:hidden!important;opacity:1!important;display:block!important;transform-origin:0 0!important;border:0!important;box-shadow:none!important}",
        ].join(""),
    );
    const adopt = (...sheets) => {
        const list = document.adoptedStyleSheets;
        const missing = sheets.filter((s) => !list.includes(s));
        if (missing.length > 0) document.adoptedStyleSheets = [...list, ...missing];
    };
    // La de la lista no se ve, y así se lee su texto (innerText no da lo que está oculto)
    if (MAP) adopt(HIDDEN);

    if (onLogin) {
        set("login");
        return;
    }

    const hostOf = (src) => {
        try {
            const url = new URL(src, location.href);
            return url.protocol === "about:" || !url.hostname ? "vacío" : url.hostname;
        } catch (_) {
            return "?";
        }
    };
    const sized = (el, width = 120, height = 90) => {
        const r = el.getBoundingClientRect();
        return r.width >= width && r.height >= height ? r : null;
    };
    // La visibilidad no: con la página invisible, todo es visibility: hidden
    const shows = (el) => {
        const cs = getComputedStyle(el);
        return cs.display !== "none" && Number.parseFloat(cs.opacity || "1") > 0.2 && el.getAttribute("aria-hidden") !== "true";
    };
    /** Lo que no se mueve con la página (el chat de ayuda, un aviso): casi nunca es el mapa */
    const pinned = (el) => {
        for (let up = el; up && up !== document.documentElement; up = up.parentElement) {
            if (getComputedStyle(up).position === "fixed") return true;
        }
        return false;
    };
    const purchaseLinks = () => [...document.querySelectorAll("a[href]")].filter((a) => PURCHASE.test(a.href));
    const hops = (add) => {
        try {
            const n = Number(sessionStorage.getItem("myDockHops") || "0");
            if (add) sessionStorage.setItem("myDockHops", String(n + 1));
            return n;
        } catch (_) {
            return 0;
        }
    };

    /** Qué hay en la página (para el porqué de una prueba): cuántos marcos y de qué sitios, cuántos items y enlaces, nada más */
    function diag() {
        const frames = [...document.querySelectorAll("iframe")];
        const hosts = [...new Set(frames.map((f) => hostOf(f.src || f.getAttribute("src") || "")))].slice(0, 4);
        const list = items();
        return [
            `marcos: ${frames.length}${hosts.length > 0 ? ` (${hosts.join(", ")})` : ""}`,
            `Google Maps: ${document.querySelectorAll(".gm-style").length}`,
            `items: ${list.length} (con mapa: ${list.filter((it) => it.map).length})`,
            `enlaces a compras: ${purchaseLinks().length}`,
        ].join(" · ");
    }

    /** Entra en otra página (como mucho 4 veces por ventana: nunca en un círculo) */
    function go(target) {
        if (hops(false) >= 4) return false;
        hops(true);
        set("opening");
        if (target.href) location.assign(target.href);
        else target.button.click();
        return true;
    }

    // --- En la lista de tus compras: la de este paquete ---------------------------------------------------

    const TODAY = /\b(llega hoy|llegara hoy|lo recibes hoy|hoy llega|esta cerca|ya esta cerca|ya casi llega|esta llegando|en reparto|el repartidor|tu repartidor)\b/;
    const SOON = /\b(en camino|va en camino|esta en camino|llega manana|llegara|llega el|llega entre|en preparacion)\b/;
    /** Los botones que llevan a la compra (si no son enlaces) */
    const OPEN = /^(ver compra|ver detalle|ver detalle de la compra|ver envio|ver estado|ver estado del envio|seguir envio|seguir paquete|seguir compra)$/;

    // Lo que se lee: no el texto de los scripts (los datos de la página también dicen «llega hoy») ni
    // el de los mapas (los items que van en camino traen uno de Google Maps, con sus avisos y botones)
    const SKIP = /^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE|TEXTAREA)$/;
    const MAP_PARTS = "[data-testid='map'], .gm-style, .mapboxgl-map, .maplibregl-map, .leaflet-container, [id^='google-map'], [id^='map-list-item-desktop-map'], iframe";
    const readable = {
        acceptNode: (n) => {
            const el = n.parentElement;
            return !el || SKIP.test(el.tagName) || el.closest(MAP_PARTS) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT;
        },
    };

    /**
     * Los textos que dicen algo así, en orden. Si uno está partido en varios («Llega <b>hoy</b>», o dos
     * textos seguidos como los arma React), el elemento más chico que los junta (no uno que junta varias
     * compras: ese contiene a otro que también lo dice)
     */
    function texts(test, max = 40, root = document.body) {
        const nodes = [];
        const boxes = [];
        const tried = new Set();
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, readable);
        for (let node = walker.nextNode(); node && nodes.length < max; node = walker.nextNode()) {
            if (test(fold(node.nodeValue))) {
                nodes.push(node);
                continue;
            }
            for (let box = node.parentElement; box && box !== root && box !== document.body && !tried.has(box); box = box.parentElement) {
                tried.add(box);
                const text = box.textContent;
                if (text.length > 240) break;
                if (test(fold(text))) {
                    boxes.push(box);
                    break;
                }
            }
        }
        const inner = boxes.filter((box) => ![...boxes, ...nodes].some((other) => other !== box && box.contains(other)));
        return [...nodes, ...inner].sort((a, b) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1)).slice(0, max);
    }

    /**
     * La compra de un texto de la lista: lo que lo rodea hasta que aparece un enlace a una compra (o
     * un botón para entrar). Si ahí caben varias compras, la del primero que va después del texto
     * (los botones van debajo del producto)
     */
    function purchaseNear(node) {
        const after = (el) => (node.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
        const pick = (list) => list.find(after) ?? list[list.length - 1];
        const start = node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement;
        for (let box = start; box && box !== document.documentElement; box = box.parentElement) {
            const links = [...box.querySelectorAll("a[href]")].filter((a) => PURCHASE.test(a.href));
            if (links.length > 0) {
                const ids = new Set(links.map((a) => a.href.match(PURCHASE)[1]));
                const status = links.filter((a) => /\/status\b/i.test(a.href));
                const link = pick(ids.size === 1 && status.length > 0 ? status : links);
                return { href: link.href, id: link.href.match(PURCHASE)[1] };
            }
            const buttons = [...box.querySelectorAll("a, button, [role='button']")].filter((b) => OPEN.test(fold(b.textContent)));
            if (buttons.length > 0) return { button: pick(buttons), id: null };
        }
        return null;
    }

    /** Las compras de los textos que dicen algo así (una vez cada una) */
    function purchasesSaying(re) {
        const found = [];
        for (const node of texts((t) => re.test(t))) {
            const p = purchaseNear(node);
            if (p && !found.some((f) => (p.id ? f.id === p.id : f.button === p.button))) found.push(p);
        }
        return found;
    }

    /** Lo que trae un mapa (Google Maps en los items que van en camino; Mapbox o Leaflet en otras páginas) */
    const MAP_BOX = ".gm-style, [data-testid='map'], .mapboxgl-map, .maplibregl-map, .leaflet-container";
    /** Los números largos de un enlace: el de la compra, packId y orderId */
    const numbersOf = (href) => href.match(/\d{10,20}/g) ?? [];

    /**
     * Los items de tu lista: cada <li> con el enlace de una sola compra. Su página es la del enlace de
     * su foto (lleva a la compra, con packId y orderId); `map`, si trae el mapa del repartidor
     */
    function items() {
        const out = [];
        const seen = new Set();
        for (const li of document.querySelectorAll("li")) {
            const own = [...li.querySelectorAll("a[href]")].filter((a) => PURCHASE.test(a.href));
            const ids = new Set(own.map((a) => a.href.match(PURCHASE)[1]));
            // Uno que junta varias compras (la lista dentro de otra) no es un item
            if (ids.size !== 1) continue;
            const [id] = ids;
            if (seen.has(id)) continue;
            seen.add(id);
            const photo = own.find((a) => /thumbnail/i.test(`${a.id} ${a.dataset.testid ?? ""}`)) ?? own.find((a) => a.querySelector("img"));
            const link = photo ?? own.find((a) => /\/status\b/i.test(a.href)) ?? own[0];
            out.push({ el: li, id, url: link.href, numbers: [...new Set(own.flatMap((a) => numbersOf(a.href)))], map: !!li.querySelector(MAP_BOX) });
            if (out.length === 60) break;
        }
        return out;
    }

    /**
     * El item de la compra en tu lista: por su número (todo si el paquete ya tiene su página; si no,
     * los últimos 4 del de su correo) o por el producto. Si no, y después de dar tiempo a que salga
     * toda la lista, el único que trae el mapa (va en camino ahora; con dos o más, ninguno: mejor nada
     * que el mapa de otra). En una lista sin items (<li>), por lo que dicen sus textos
     */
    function findPurchase(waited) {
        const list = items();
        const { id, order } = CONFIG;
        if (id) return list.find((it) => it.numbers.includes(id)) ?? null;
        if (order) {
            const mine = list.filter((it) => it.numbers.some((n) => n.endsWith(order)));
            if (mine.length === 1) return mine[0];
        }
        // El producto («Lámpara De Escrit...» de un aviso de la app también vale: por el principio)
        const head = fold(CONFIG.product).split(" ").slice(0, 3).join(" ");
        const named = head.length >= 6;
        if (named) {
            const item = list.find((it) => texts((t) => t.includes(head), 1, it.el).length > 0);
            if (item) return item;
            if (list.length === 0) {
                for (const node of texts((t) => t.includes(head))) {
                    const p = purchaseNear(node);
                    if (p) return p;
                }
            }
        }
        if (waited < 3000) return null;
        const live = list.filter((it) => it.map);
        if (live.length === 1) return live[0];
        if (live.length > 1) return named || order ? null : live[0];
        // Con otro nombre: solo si una sola llega hoy. Sin producto (la prueba): la que llega hoy y, si
        // no, la que va en camino
        if (named || order) {
            const today = purchasesSaying(TODAY);
            return today.length === 1 ? today[0] : null;
        }
        return purchasesSaying(TODAY)[0] ?? purchasesSaying(SOON)[0] ?? null;
    }

    function searchList() {
        set("searching");
        const started = Date.now();
        // El item con mapa que se encontró, y desde cuándo (su mapa puede tardar en armarse)
        let waiting = null;
        const tick = () => {
            const waited = Date.now() - started;
            const found = waiting?.item ?? (document.body ? findPurchase(waited) : null);
            if (found?.el && found.map) {
                const scope = items().find((it) => it.id === found.id);
                const map = scope ? findMap(10000, scope.el) : null;
                if (map) {
                    showFrom(scope, map);
                    return;
                }
                if (!waiting) {
                    waiting = { item: found, since: Date.now() };
                    // Un mapa lejos de la vista puede no armarse hasta verse
                    scope?.el.scrollIntoView({ block: "center" });
                }
                // No se armó: el de la página de la compra
                if (Date.now() - waiting.since > 8000 && go({ href: found.url })) return;
            } else if (found && go(found.el ? { href: found.url } : found)) {
                return;
            }
            // El paquete ya tiene su página pero no está en la lista: directo a ella
            if (!found && CONFIG.url && waited > 6000 && go({ href: CONFIG.url })) return;
            if (waited > 20000) {
                set("nopurchase", diag());
                return;
            }
            setTimeout(tick, 500);
        };
        tick();
    }

    // --- Tu lista de compras: cada una con su página y lo que dice su tarjeta -------------------------------

    /** Lo que no es el nombre del producto: los botones, las fotos sin nombre, el logo de un mapa */
    const NOT_TITLE = /^(volver a comprar|comprar (de nuevo|otra vez)|ver (compra|detalle|producto|envio|estado)|calificar|opinar|agregar al carrito|ayuda|devolver|cancelar|imagen|foto|thumbnail|image|logo|mercado ?libre|google)\b/;
    /** La página de un producto (MLM-1234567890, /p/MLM…) */
    const ITEM = /(?:^|[/.-])MLM-?\d{6,}|articulo\.mercadolibre|\/p\/MLM/i;

    /** Las compras con enlaces en esa caja */
    const idsIn = (el) => new Set([...el.querySelectorAll("a[href]")].map((a) => a.href.match(PURCHASE)?.[1]).filter(Boolean));

    /** La tarjeta de una compra: lo más grande alrededor de su enlace sin otra compra (y no toda la página) */
    function cardOf(link, id) {
        let card = link;
        for (let up = link.parentElement; up && up !== document.body && up !== document.documentElement; up = up.parentElement) {
            const ids = idsIn(up);
            if (ids.size > 1 || !ids.has(id) || up.textContent.length > 1500) break;
            card = up;
        }
        return card;
    }

    /** Lo que dice la tarjeta, renglón por renglón (los textos de cada párrafo o caja juntos) y sin repetir; sin lo de su mapa */
    function linesOf(card) {
        const out = [];
        let line = "";
        let block = null;
        const flush = () => {
            const text = line.replace(/\s+/g, " ").trim().slice(0, 160);
            if (text && !out.includes(text)) out.push(text);
            line = "";
        };
        const walker = document.createTreeWalker(card, NodeFilter.SHOW_TEXT, readable);
        for (let node = walker.nextNode(); node && out.length < 16; node = walker.nextNode()) {
            const box = node.parentElement.closest("p, h1, h2, h3, h4, h5, h6, li, div, a, button, td") ?? card;
            if (box !== block) {
                flush();
                block = box;
            }
            line += node.nodeValue;
        }
        flush();
        return out.slice(0, 16);
    }

    /** El nombre del producto: el de su foto o el de su enlace (no los de un mapa) */
    function titlesOf(card) {
        const found = [...card.querySelectorAll("img[alt]")].filter((img) => !img.closest(MAP_PARTS)).map((img) => img.alt);
        for (const a of card.querySelectorAll("a[href]")) if (ITEM.test(a.href) && !PURCHASE.test(a.href)) found.push(a.textContent);
        const out = [];
        for (const raw of found) {
            const title = raw.replace(/\s+/g, " ").trim().slice(0, 200);
            if (title.length >= 4 && !NOT_TITLE.test(fold(title)) && !out.includes(title)) out.push(title);
        }
        return out.slice(0, 6);
    }

    /** Cada compra de la lista (una vez), con la página de su envío si su tarjeta la tiene */
    function cards() {
        const out = [];
        const seen = new Set();
        for (const a of purchaseLinks()) {
            const id = a.href.match(PURCHASE)[1];
            if (seen.has(id)) continue;
            seen.add(id);
            const card = cardOf(a, id);
            const own = [...card.querySelectorAll("a[href]")].filter((l) => l.href.match(PURCHASE)?.[1] === id);
            const link = own.find((l) => /\/status\b/i.test(l.href)) ?? a;
            out.push({ url: link.href, lines: linesOf(card), titles: titlesOf(card) });
            if (out.length === 60) break;
        }
        return out;
    }

    /** Los items de la lista (si no tiene, las tarjetas alrededor de cada enlace a una compra) */
    function listed() {
        const list = items();
        if (list.length === 0) return cards();
        return list.map((it) => ({ url: it.url, lines: linesOf(it.el), titles: titlesOf(it.el), map: it.map }));
    }

    /** Espera a que salga la lista (y deje de crecer) y la deja en status.list */
    function readList() {
        set("searching");
        const started = Date.now();
        let last = -1;
        let steady = 0;
        const tick = () => {
            const count = document.body ? purchaseLinks().length : 0;
            steady = count > 0 && count === last ? steady + 1 : 0;
            last = count;
            if (steady >= 2 || Date.now() - started > 15000) {
                status.list = count > 0 ? listed() : [];
                set("list", diag());
                return;
            }
            setTimeout(tick, 500);
        };
        tick();
    }

    // --- En la página de la compra: el mapa ----------------------------------------------------------------

    const MAPISH = /map|mapa|track|rastre|seguimiento|ubicaci|location|geo|route|ruta|driver|repartidor|courier|carrier/i;
    const NOT_MAP = /recaptcha|captcha|doubleclick|googletag|googlesyndication|adservice|analytics|hotjar|clarity|facebook|youtube|vimeo|player|zendesk|survey|feedback|chat|melidata/i;

    /** El mapa de la página (o de un item de la lista: `root`) */
    function findMap(waited, root = document) {
        // Google Maps (o Mapbox, Leaflet) en la misma página: su caja
        for (const gm of root.querySelectorAll(".gm-style")) {
            const box = gm.parentElement;
            if (box && sized(box) && shows(box)) return { el: box, kind: "Google Maps" };
        }
        for (const el of root.querySelectorAll(".mapboxgl-map, .maplibregl-map, .leaflet-container")) {
            if (sized(el) && shows(el)) return { el, kind: el.classList.contains("leaflet-container") ? "Leaflet" : "Mapbox" };
        }
        // Un marco con el mapa: el que se llama así y va con la página; si no, uno que no se mueve
        let biggest = null;
        let floating = null;
        for (const frame of root.querySelectorAll("iframe")) {
            const src = frame.src || frame.getAttribute("src") || "";
            const words = [src, frame.title, frame.name, frame.id, String(frame.className), frame.getAttribute("aria-label") || ""].join(" ");
            const r = sized(frame);
            if (!r || !shows(frame) || NOT_MAP.test(words)) continue;
            const fixed = pinned(frame);
            const found = { el: frame, kind: `marco de ${hostOf(src)}` };
            if (MAPISH.test(words)) {
                if (!fixed) return found;
                floating ??= found;
            } else if (!fixed && (!biggest || r.width * r.height > biggest.area)) {
                biggest = { ...found, area: r.width * r.height };
            }
        }
        // Un mapa fijo (una imagen)
        for (const img of root.querySelectorAll("img")) {
            const src = img.currentSrc || img.getAttribute("src") || "";
            if (/staticmap|maps\.googleapis\.com|maps\.google\./i.test(src) && sized(img) && shows(img)) return { el: img, kind: "imagen de un mapa" };
        }
        if (floating) return floating;
        // Si no hay otro, el marco más grande que va con la página (después de dar tiempo a que salga
        // uno que se llame «mapa»)
        if (biggest && waited >= 6000 && biggest.area >= 200 * 140) return { el: biggest.el, kind: biggest.kind };
        return null;
    }

    let shown = null;
    /** El item de la lista cuyo mapa se ve (si es de la lista y no de la página de la compra) */
    let shownItem = null;

    /** Pone el mapa en el hueco. Si es más ancho, se achica (hasta un 70 %): así se ve casi lo mismo que en la página */
    function place() {
        if (!shown) return;
        const s = Math.min(1, Math.max(0.7, slot.width / Math.max(shown.width, 1)));
        const css = {
            position: "fixed",
            visibility: "visible",
            display: "block",
            "z-index": "2147483647",
            left: `${slot.left}px`,
            top: `${slot.top}px`,
            width: `${slot.width / s}px`,
            height: `${slot.height / s}px`,
            transform: `scale(${s})`,
            "border-radius": slot.radius.map((r) => `${r / s}px`).join(" "),
        };
        for (const [key, value] of Object.entries(css)) shown.el.style.setProperty(key, value, "important");
    }

    function show(found) {
        const width = found.el.getBoundingClientRect().width;
        for (const el of document.querySelectorAll("[data-my-dock-chain]")) el.removeAttribute("data-my-dock-chain");
        for (const el of document.querySelectorAll("[data-my-dock-map]")) el.removeAttribute("data-my-dock-map");
        found.el.setAttribute("data-my-dock-map", "");
        for (let up = found.el.parentElement; up; up = up.parentElement) up.setAttribute("data-my-dock-chain", "");
        shown = { el: found.el, width };
        place();
        adopt(HIDDEN, SHOWN);
        // La compra de este mapa: Rust se la guarda al paquete
        if (!shownItem && PURCHASE.test(location.pathname)) status.url = location.href;
        set("map", found.kind);
    }

    /** El mapa de un item de la lista, sin entrar en la página de la compra */
    function showFrom(item, found) {
        shownItem = item.id;
        status.url = item.url;
        show(found);
        keep();
    }

    // La tarjeta se movió (Rust lo llama con el hueco nuevo)
    if (MAP) {
        Object.defineProperty(window, "__myDockPlace", {
            value: (next) => {
                Object.assign(slot, next);
                place();
            },
        });
    }

    function searchMap() {
        set("loading");
        const started = Date.now();
        let followed = false;
        let scrolls = 0;
        const tick = () => {
            const waited = Date.now() - started;
            const found = document.body ? findMap(waited) : null;
            if (found) {
                show(found);
                keep();
                return;
            }
            // Lo que carga al verse está más abajo; si no, la página del estado del envío
            if (waited > 2500 && scrolls < 12) {
                scrollBy(0, innerHeight * 0.8);
                scrolls += 1;
            }
            if (!followed && waited > 8000) {
                followed = true;
                const link = purchaseLinks().find((a) => /\/status\b/i.test(a.href) && a.href.split("#")[0] !== location.href.split("#")[0]);
                if (link && go({ href: link.href })) return;
            }
            if (waited > 20000) {
                set("nomap", diag());
                return;
            }
            setTimeout(tick, 400);
        };
        tick();
    }

    /** Mientras se ve: si la página cambia el mapa por otro (React lo vuelve a armar), lo busca otra vez (en el mismo item, si es de la lista) */
    function keep() {
        let lost = 0;
        setInterval(() => {
            adopt(HIDDEN, ...(shown ? [SHOWN] : []));
            if (shown?.el.isConnected) {
                lost = 0;
                place();
                return;
            }
            if (shown) {
                shown = null;
                set("loading");
            }
            const root = shownItem ? items().find((it) => it.id === shownItem)?.el : document;
            const found = root ? findMap(10000, root) : null;
            if (found) show(found);
            else if (++lost === 20) set("nomap", diag());
        }, 1000);
    }

    const start = () => {
        if (!onAccount) {
            setTimeout(() => status.state === "start" && set("away", location.hostname), 5000);
            return;
        }
        if (!MAP) readList();
        else if (PURCHASE.test(location.pathname)) searchMap();
        else searchList();
    };
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start, { once: true });
    else start();
})
