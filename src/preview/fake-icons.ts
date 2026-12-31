// Iconos inventados para la vista previa de la ventana del escritorio (topbar-preview.html): apps
// de ejemplo, iconos de la bandeja y la papelera. Dibujos propios y genéricos (SVG), no los de
// ninguna app de verdad.
import type { OpenWindow, PinnedApp, RunningInfo } from "@/types/apps";
import type { TrayIconInfo } from "@/types/taskbar";

const svg = (body: string, size = 96) =>
    `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 64 64">${body}</svg>`)}`;

// Un cuadrado redondeado con degradado, la base de casi todos
const tile = (id: string, from: string, to: string, inner: string) =>
    svg(
        `<defs><linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${from}"/><stop offset="1" stop-color="${to}"/></linearGradient></defs>` +
            `<rect x="4" y="4" width="56" height="56" rx="14" fill="url(#${id})"/>${inner}`
    );

const ICONS = {
    browser: svg(
        `<defs><radialGradient id="g" cx="0.35" cy="0.3" r="0.8"><stop offset="0" stop-color="#7dd3fc"/><stop offset="1" stop-color="#1d4ed8"/></radialGradient></defs>` +
            `<circle cx="32" cy="32" r="28" fill="url(#g)"/>` +
            `<g fill="none" stroke="#e0f2fe" stroke-width="2.5" opacity="0.9"><ellipse cx="32" cy="32" rx="11" ry="27"/><path d="M5 32h54M9 19h46M9 45h46"/></g>`
    ),
    files: svg(
        `<path d="M6 16a5 5 0 0 1 5-5h14l6 6h22a5 5 0 0 1 5 5v4H6z" fill="#d97706"/>` +
            `<rect x="6" y="21" width="52" height="33" rx="5" fill="#fbbf24"/><rect x="6" y="21" width="52" height="6" fill="#fcd34d"/>`
    ),
    terminal: tile("t", "#3f3f46", "#18181b", `<path d="M17 24l9 8-9 8" fill="none" stroke="#a3e635" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/><path d="M31 41h15" stroke="#e4e4e7" stroke-width="4" stroke-linecap="round"/>`),
    store: tile("s", "#fb923c", "#ea580c", `<path d="M20 26h24l-2 20H22z" fill="#fff7ed"/><path d="M26 26v-3a6 6 0 0 1 12 0v3" fill="none" stroke="#fff7ed" stroke-width="3"/>`),
    recorder: svg(`<circle cx="32" cy="32" r="28" fill="#27272a"/><circle cx="32" cy="32" r="20" fill="none" stroke="#a1a1aa" stroke-width="3"/><circle cx="32" cy="32" r="10" fill="#ef4444"/>`),
    notebook: tile("n", "#a78bfa", "#6d28d9", `<path d="M32 13l13 12-6 26H25l-6-26z" fill="#ede9fe" opacity="0.95"/><path d="M32 13v38M19 25h26" stroke="#7c3aed" stroke-width="2"/>`),
    picker: svg(
        `<circle cx="32" cy="32" r="28" fill="#f4f4f5"/>` +
            ["#ef4444", "#f59e0b", "#22c55e", "#06b6d4", "#3b82f6", "#a855f7"]
                .map((c, i) => `<circle cx="${32 + 15 * Math.cos((i * Math.PI) / 3)}" cy="${32 + 15 * Math.sin((i * Math.PI) / 3)}" r="8" fill="${c}"/>`)
                .join("")
    ),
    toggles: tile("o", "#2dd4bf", "#0f766e", `<rect x="14" y="24" width="36" height="16" rx="8" fill="#134e4a"/><circle cx="42" cy="32" r="6" fill="#f0fdfa"/>`),
};

/** Fijadas, como las del dock de ejemplo: un navegador, archivos, una terminal y una tienda */
export const FAKE_PINNED: PinnedApp[] = [
    { id: "p1", kind: "app", target: "Ejemplo.Navegador", name: "Navegador", icon: ICONS.browser },
    { id: "p2", kind: "app", target: "Ejemplo.Archivos", name: "Archivos", icon: ICONS.files },
    { id: "p3", kind: "app", target: "Ejemplo.Terminal", name: "Terminal", icon: ICONS.terminal },
    { id: "p4", kind: "app", target: "Ejemplo.Tienda", name: "Tienda de apps", icon: ICONS.store },
];

/** Cuáles de las fijadas están abiertas (el navegador con dos ventanas) */
export const FAKE_RUNNING: Record<string, RunningInfo> = {
    "Ejemplo.Navegador": { windows: 2, active: false },
    "Ejemplo.Terminal": { windows: 1, active: false },
};

/** Abiertas sin fijar: salen tras la raya; la última está en primer plano */
export const FAKE_WINDOWS: OpenWindow[] = [
    { hwnd: "101", title: "Grabación 1", name: "Grabador de pantalla", group: "recorder", pinned: null, active: false, minimized: false, iconUrl: ICONS.recorder },
    { hwnd: "102", title: "Notas del viaje", name: "Cuaderno", group: "notebook", pinned: null, active: false, minimized: false, iconUrl: ICONS.notebook },
    { hwnd: "103", title: "Selector de color", name: "Selector de color", group: "picker", pinned: null, active: false, minimized: false, iconUrl: ICONS.picker },
    { hwnd: "104", title: "Interruptores", name: "Interruptores", group: "toggles", pinned: null, active: true, minimized: false, iconUrl: ICONS.toggles },
];

// Los de la bandeja: glifos blancos de 16 px
const glyph = (body: string) => svg(`<g fill="none" stroke="#f4f4f5" stroke-width="5" stroke-linecap="round" stroke-linejoin="round">${body}</g>`, 32);

export const FAKE_TRAY: TrayIconInfo[] = [
    { key: "t1", tip: "Nube de ejemplo\nTodo al día", icon: glyph(`<path d="M18 46h28a10 10 0 0 0 0-20 14 14 0 0 0-27-3 11 11 0 0 0-1 23z"/>`), hidden: false },
    { key: "t2", tip: "Chat inventado: 2 mensajes", icon: glyph(`<path d="M12 14h40v26H28l-10 9v-9h-6z"/>`), hidden: false },
    { key: "t3", tip: "Escudo de ejemplo: protegido", icon: glyph(`<path d="M32 8l20 8v14c0 13-9 22-20 26-11-4-20-13-20-26V16z"/><path d="M23 32l6 6 12-12"/>`), hidden: false },
    { key: "t4", tip: "Actualizador de ejemplo", icon: glyph(`<path d="M50 32a18 18 0 1 1-6-13"/><path d="M46 8v12H34"/>`), hidden: true },
    { key: "t5", tip: "Impresora de ejemplo", icon: glyph(`<path d="M18 26V10h28v16"/><rect x="10" y="26" width="44" height="20" rx="4"/><path d="M20 40h24v14H20z"/>`), hidden: true },
    { key: "t6", tip: "Reproductor en segundo plano", icon: glyph(`<path d="M24 46V14l24-5v32"/><circle cx="18" cy="46" r="6"/><circle cx="42" cy="41" r="6"/>`), hidden: true },
    { key: "t7", tip: "Teclado de ejemplo", icon: glyph(`<rect x="6" y="18" width="52" height="28" rx="5"/><path d="M16 28h2M26 28h2M36 28h2M46 28h2M20 37h24"/>`), hidden: true },
    // Del Explorador: en la barra superior van a la flecha (la red y el volumen ya están en sus ajustes)
    { key: "s1", tip: "Red\nAcceso a Internet", icon: glyph(`<rect x="10" y="14" width="44" height="28" rx="4"/><path d="M24 52h16M32 42v10"/>`), hidden: false, system: true },
    { key: "s2", tip: "Altavoces: 45 %", icon: glyph(`<path d="M10 26h10l14-12v36L20 38H10z"/><path d="M42 24a12 12 0 0 1 0 16"/>`), hidden: false, system: true },
];

/** La papelera, vacía y llena: una papelera de rejilla, con papeles si tiene algo */
const bin = (full: boolean) =>
    svg(
        `<defs><linearGradient id="b" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#cbd5e1"/><stop offset="0.5" stop-color="#f8fafc"/><stop offset="1" stop-color="#94a3b8"/></linearGradient></defs>` +
            (full ? `<path d="M20 18l8-9 7 7 8-6 3 10z" fill="#fefce8" stroke="#a8a29e" stroke-width="1.5"/>` : "") +
            `<path d="M14 18h36l-4 40H18z" fill="url(#b)" stroke="#64748b" stroke-width="2"/>` +
            `<path d="M24 24l2 28M32 24v28M40 24l-2 28" stroke="#94a3b8" stroke-width="2"/>` +
            `<ellipse cx="32" cy="18" rx="18" ry="4" fill="#e2e8f0" stroke="#64748b" stroke-width="2"/>`
    );

export const FAKE_BIN_ICONS = { empty: bin(false), full: bin(true) };
