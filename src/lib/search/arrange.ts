// Cómo se ordena y agrupa lo que encuentra el buscador. Sin React ni el dock: se prueba aparte.

import { fold } from "@/lib/text";
import type { ResultKind, SearchResult } from "./results";

export type SearchTab = "all" | "app" | "file" | "sys" | "dock" | "web";

export const TABS: { id: SearchTab; label: string }[] = [
    { id: "all", label: "Todo" },
    { id: "app", label: "Apps" },
    { id: "file", label: "Archivos" },
    { id: "sys", label: "Sistema" },
    { id: "dock", label: "Dock" },
    { id: "web", label: "Web" },
];

export interface ResultGroup {
    id: string;
    title: string;
    items: SearchResult[];
}

export interface Arranged {
    groups: ResultGroup[];
    /** En el orden de la lista: lo que recorren las flechas */
    flat: SearchResult[];
    counts: Record<SearchTab, number>;
}

export interface ArrangeInput {
    query: string;
    tab: SearchTab;
    /** Lo que se busca aquí mismo: apps, juegos, Windows y el dock */
    local: SearchResult[];
    /** Del índice, ya ordenados por él */
    files: SearchResult[];
    programs: SearchResult[];
    /** La cuenta o la conversión, y la web (solo con texto) */
    special: SearchResult[];
    web: SearchResult[];
    recent: string[];
    /** Sin texto: qué sugerir en cada pestaña si falta historial */
    suggested: Partial<Record<SearchTab, string[]>>;
    /** Lo usado hace poco que ya no está en `local` (archivos, programas) */
    resolve?: (id: string) => SearchResult | undefined;
    /**
     * Acciones rápidas (encender y apagar el foco Hue): sin texto, lo primero en Todo y Dock; con
     * texto, en su grupo justo después del mejor resultado
     */
    quick?: SearchResult[];
}

const GROUP_TITLE: Record<Exclude<ResultKind, "calc">, string> = {
    app: "Apps",
    window: "Ventanas abiertas",
    file: "Archivos y carpetas",
    sys: "Sistema y ajustes de Windows",
    dock: "Dock",
    web: "Web",
};

const QUICK_TITLE = "Acciones rápidas";

const PER_GROUP = 4; // en «Todo»
const PER_TAB = 60;
const MAX_RECENT = 8;
const MIN_RECENT = 4; // con menos, también sugerencias

// Las ventanas abiertas van con las apps
const tabOf = (r: SearchResult): SearchTab => (r.kind === "calc" ? "all" : r.kind === "window" ? "app" : r.kind);
const inTab = (r: SearchResult, tab: SearchTab) => tab === "all" || tabOf(r) === tab;

// ---------------------------------------------------------------------------
// Puntuación
// ---------------------------------------------------------------------------

const BOUNDARY = /[\s\-_./:(,+&'›]/;

interface Folded {
    title: string;
    keywords: string[];
    all: string; // título y palabras clave: varias palabras pueden estar repartidas
}

// Se pliega una vez por resultado (las notas llevan su texto entero como palabra clave)
const foldedCache = new WeakMap<SearchResult, Folded>();

function folded(r: SearchResult): Folded {
    let f = foldedCache.get(r);
    if (!f) {
        const title = fold(r.title);
        const keywords = (r.keywords ?? []).map(fold);
        f = { title, keywords, all: [title, ...keywords].join(" ") };
        foldedCache.set(r, f);
    }
    return f;
}

/** Exacto 100 · empieza por 85 · empieza una palabra 70 · contiene 50 (desde dos letras) */
export function textScore(text: string, q: string): number {
    if (!q) return 0;
    if (text === q) return 100;
    if (text.startsWith(q)) return 85;
    let at = text.indexOf(q);
    if (at < 0) return 0;
    while (at >= 0) {
        if (BOUNDARY.test(text[at - 1])) return 70;
        at = text.indexOf(q, at + 1);
    }
    return q.length >= 2 ? 50 : 0;
}

/** Varias palabras en cualquier orden: tienen que estar todas */
function wordsScore(text: string, words: string[]): number {
    let starts = 0;
    for (const word of words) {
        let at = text.indexOf(word);
        if (at < 0) return 0;
        let boundary = false;
        while (at >= 0 && !boundary) {
            boundary = at === 0 || BOUNDARY.test(text[at - 1]);
            at = text.indexOf(word, at + 1);
        }
        if (boundary) starts++;
        else if (word.length < 3) return 0; // «a» dentro de cualquier palabra no cuenta
    }
    return 40 + 6 * Math.min(starts, 5);
}

/**
 * Siglas: cada letra empieza una palabra del título, en orden («vsc» → Visual Studio Code). Letras
 * sueltas en cualquier parte no: casarían con casi todo («code» con «Opciones de inicio de sesión»)
 */
function initialsScore(text: string, q: string): number {
    if (q.length < 2 || q.includes(" ")) return 0;
    const initials = text
        .split(BOUNDARY)
        .filter(Boolean)
        .map((word) => word[0])
        .join("");
    let from = 0;
    for (const ch of q) {
        const found = initials.indexOf(ch, from);
        if (found < 0) return 0;
        from = found + 1;
    }
    return initials.startsWith(q) ? 38 : 30; // mejor si son las primeras palabras
}

/** Qué tan bien casa un resultado (0 = no casa). `q` ya plegada y sin espacios de sobra */
export function scoreResult(r: SearchResult, q: string): number {
    const f = folded(r);
    let best = textScore(f.title, q);
    if (best >= 85) return best;
    for (const keyword of f.keywords) {
        best = Math.max(best, Math.round(textScore(keyword, q) * 0.8)); // un poco menos que el título
    }
    const words = q.split(" ");
    if (words.length > 1) best = Math.max(best, wordsScore(f.all, words));
    if (best === 0) best = initialsScore(f.title, q);
    return best;
}

// Desempate al elegir el mejor resultado: lo que más se busca suele ser una app
function kindWeight(r: SearchResult): number {
    if (r.id.startsWith("program:")) return 20; // fuera del menú Inicio
    if (r.id.startsWith("game:")) return 26;
    // «apagar» es antes el foco que el equipo (apagar el equipo pide confirmarlo)
    if (r.id.startsWith("quick:")) return 18;
    switch (r.kind) {
        case "window":
            return 32; // ya abierta: lo más probable es querer volver a ella
        case "app":
            return 30;
        case "sys":
            return 15;
        case "dock":
            return 10;
        default:
            return 0;
    }
}

const recentBoost = (recent: string[], id: string) => {
    const at = recent.indexOf(id);
    return at >= 0 ? 24 - at * 2 : 0;
};

// ---------------------------------------------------------------------------
// Agrupar
// ---------------------------------------------------------------------------

const normalize = (query: string) => fold(query).trim().split(/\s+/).filter(Boolean).join(" ");

function emptyCounts(): Record<SearchTab, number> {
    return { all: 0, app: 0, file: 0, sys: 0, dock: 0, web: 0 };
}

function finish(groups: ResultGroup[], counts: Record<SearchTab, number>): Arranged {
    const kept = groups.filter((g) => g.items.length > 0);
    return { groups: kept, flat: kept.flatMap((g) => g.items), counts };
}

/** Sin texto: lo usado hace poco, sugerencias y (en Apps) todas las apps */
function arrangeEmpty(input: ArrangeInput): Arranged {
    const { tab, local, recent, suggested, resolve } = input;
    const byId = new Map(local.map((r) => [r.id, r]));
    const find = (id: string) => byId.get(id) ?? resolve?.(id);

    const used = recent
        .map(find)
        .filter((r): r is SearchResult => !!r && inTab(r, tab))
        .slice(0, MAX_RECENT);
    const groups: ResultGroup[] = [];
    if ((tab === "all" || tab === "dock") && input.quick?.length) groups.push({ id: "quick", title: QUICK_TITLE, items: input.quick });
    groups.push({ id: "recent", title: "Usado hace poco", items: used });

    if (tab === "app") {
        groups.push({ id: "window", title: GROUP_TITLE.window, items: local.filter((r) => r.kind === "window") });
        const all = local.filter((r) => r.id.startsWith("app:")).sort((a, b) => a.title.localeCompare(b.title, "es"));
        groups.push({ id: "all-apps", title: "Todas las apps", items: all });
    } else if (used.length < MIN_RECENT) {
        const seen = new Set(used.map((r) => r.id));
        const items = (suggested[tab] ?? [])
            .map(find)
            .filter((r): r is SearchResult => !!r && !seen.has(r.id) && inTab(r, tab));
        groups.push({ id: "suggested", title: "Sugerencias", items });
    }
    return finish(groups, emptyCounts());
}

export function arrange(input: ArrangeInput): Arranged {
    const q = normalize(input.query);
    if (!q) return arrangeEmpty(input);
    const { tab, recent } = input;

    // Lo de aquí: puntuado y ordenado (en empate, el título más corto)
    const matched = input.local
        .map((r) => ({ r, score: scoreResult(r, q) }))
        .filter((m) => m.score > 0)
        .map((m) => ({ ...m, rank: m.score + kindWeight(m.r) + recentBoost(recent, m.r.id) }))
        .sort((a, b) => b.rank - a.rank || a.r.title.length - b.r.title.length);

    // Programas del índice: con las apps, por su puntuación
    const programs = input.programs.map((r) => {
        const score = r.score ?? 50;
        return { r, score, rank: score + kindWeight(r) + recentBoost(recent, r.id) };
    });
    const apps = [...matched.filter((m) => m.r.kind === "app"), ...programs].sort((a, b) => b.rank - a.rank);

    const of = (kind: ResultKind) => (kind === "app" ? apps : matched.filter((m) => m.r.kind === kind));
    const quick = (input.quick ?? [])
        .map((r) => ({ r, score: scoreResult(r, q) }))
        .filter((m) => m.score > 0)
        .map((m) => ({ ...m, rank: m.score + kindWeight(m.r) + recentBoost(recent, m.r.id) }))
        .sort((a, b) => b.rank - a.rank);
    // Los archivos vienen ordenados del índice (reciente y poco profundo primero); lo usado sube
    const files = input.files
        .map((r, i) => ({ r, score: r.score ?? 50, i, boost: recentBoost(recent, r.id) }))
        .sort((a, b) => b.boost - a.boost || a.i - b.i);

    const counts: Record<SearchTab, number> = {
        all: 0,
        app: apps.length + of("window").length,
        file: files.length,
        sys: of("sys").length,
        dock: of("dock").length + quick.length,
        web: input.web.length,
    };
    counts.all = counts.app + counts.file + counts.sys + counts.dock + counts.web + input.special.length;

    if (tab === "web") return finish([{ id: "web", title: GROUP_TITLE.web, items: input.web }], counts);
    if (tab === "app") {
        const items = (kind: "window" | "app") => of(kind).slice(0, PER_TAB).map((m) => m.r);
        return finish(
            [
                { id: "window", title: GROUP_TITLE.window, items: items("window") },
                { id: "app", title: GROUP_TITLE.app, items: items("app") },
            ],
            counts
        );
    }
    if (tab === "dock") {
        return finish(
            [
                { id: "quick", title: QUICK_TITLE, items: quick.map((m) => m.r) },
                { id: "dock", title: GROUP_TITLE.dock, items: of("dock").slice(0, PER_TAB).map((m) => m.r) },
            ],
            counts
        );
    }
    if (tab !== "all") {
        const items = (tab === "file" ? files : of(tab)).slice(0, PER_TAB).map((m) => m.r);
        return finish([{ id: tab, title: GROUP_TITLE[tab], items }], counts);
    }

    // «Todo»: la cuenta, o el mejor resultado; después unos pocos de cada clase y la web
    const groups: ResultGroup[] = [];
    let best: SearchResult | undefined;
    if (input.special.length) {
        groups.push({ id: "result", title: "Resultado", items: input.special });
    } else {
        // Lo de aquí y los programas están desde la primera tecla; los archivos llegan un
        // momento después. Para que el mejor resultado no cambie bajo el dedo, solo gana un
        // archivo si nada de lo demás casa bien
        const top = [...apps, ...matched.filter((m) => m.r.kind !== "app"), ...quick].sort((a, b) => b.rank - a.rank)[0];
        const file = files[0];
        best = top && (top.score >= 70 || !file || top.score >= file.score) ? top.r : file?.r;
        if (best) groups.push({ id: "best", title: "Mejor resultado", items: [best] });
    }
    groups.push({ id: "quick", title: QUICK_TITLE, items: quick.map((m) => m.r).filter((r) => r !== best) });
    for (const kind of ["window", "app", "file", "sys", "dock"] as const) {
        const list = kind === "file" ? files : of(kind);
        const items = list
            .map((m) => m.r)
            .filter((r) => r !== best)
            .slice(0, PER_GROUP);
        groups.push({ id: kind, title: GROUP_TITLE[kind], items });
    }
    groups.push({ id: "web", title: GROUP_TITLE.web, items: input.web });
    return finish(groups, counts);
}

/** id de la fila `index` de la lista (para aria-activedescendant) */
export const optionId = (index: number) => `search-option-${index}`;

/** El siguiente filtro (Tab) o el anterior (Mayús+Tab) */
export function nextTab(tab: SearchTab, step: 1 | -1): SearchTab {
    const at = TABS.findIndex((t) => t.id === tab);
    return TABS[(at + step + TABS.length) % TABS.length].id;
}
