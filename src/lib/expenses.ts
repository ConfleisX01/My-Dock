import type { LucideIcon } from "lucide-react";
import {
    ArrowDownLeft, Banknote, Car, CircleEllipsis, Gamepad2, GraduationCap, HeartPulse, House, Percent, Plane, Repeat, RotateCcw, Send, ShoppingBag,
    ShoppingCart, Sparkles, TrendingUp, Utensils, Zap,
} from "lucide-react";
import { BANKS, MOVEMENT_KINDS, type BankId, type BankMovement, type MovementKind } from "@/lib/bank-movements";

// Tus gastos: cada movimiento de Nu y Klar que llega como aviso (src/lib/bank-movements.ts) se apunta
// solo, con su categoría, y lo que pagas en efectivo lo apuntas tú (aquí o desde el buscador:
// «gasto 120 tacos»). Con eso: lo gastado y lo que entró en el mes, por día y por categoría, y
// presupuestos. Solo en este equipo (src/stores/expenses.store.ts): no va a la nube.
//
// No todo movimiento es un gasto: pagar tu tarjeta de crédito no lo es (sus compras ya se contaron)
// y mandarte dinero de Nu a Klar tampoco (sale de una cuenta y entra en la otra). Esos se apuntan
// pero no cuentan.

/** El origen de los avisos de presupuesto (para las reglas por app) */
export const EXPENSES_SOURCE = "Gastos";

export type Flow = "out" | "in";
export type Currency = "MXN" | "USD";
export type AccountId = BankId | "cash";

/** Por qué un movimiento no cuenta: entre tus cuentas, el pago de tu tarjeta o lo dijiste tú */
export type SkipReason = "own" | "card" | "user";

export type CategoryId =
    | "food" | "groceries" | "transport" | "shopping" | "subscriptions" | "services" | "health" | "fun" | "travel" | "home" | "education"
    | "personal" | "transfers" | "cash" | "fees" | "other"
    | "income" | "refund" | "yield";

export interface Category {
    id: CategoryId;
    name: string;
    icon: LucideIcon;
    /** El del icono (con el icono en blanco encima) */
    color: string;
    flow: Flow;
}

export interface Entry {
    id: string;
    /** Cuándo fue (la hora del aviso) */
    at: number;
    /** Siempre positivo: hacia dónde va lo dice `flow` */
    amount: number;
    currency: Currency;
    flow: Flow;
    /** Qué dijo el aviso; null si lo apuntaste tú */
    kind: MovementKind | null;
    account: AccountId;
    /** Comercio o persona, como lo dijo el aviso */
    merchant: string | null;
    /** Lo que escribiste tú («Tacos con Ana»); se ve en lugar del comercio */
    note: string | null;
    category: CategoryId;
    /** La categoría la elegiste tú: una regla nueva ya no la cambia */
    fixed?: boolean;
    /** null: cuenta en los totales */
    skip: SkipReason | null;
    /** «Tarjeta de crédito •4821», «SPEI»… */
    detail: string | null;
    /** El aviso, recortado (para verlo y saber de dónde salió) */
    text: string | null;
    /** id de la notificación de la que salió */
    source: string | null;
    /** El otro lado de una transferencia entre tus cuentas */
    pair?: string;
}

export type EntryDraft = Omit<Entry, "id">;

export const CATEGORIES: Category[] = [
    { id: "food", name: "Comida", icon: Utensils, color: "#c2410c", flow: "out" },
    { id: "groceries", name: "Súper y tiendas", icon: ShoppingCart, color: "#15803d", flow: "out" },
    { id: "transport", name: "Transporte", icon: Car, color: "#0e7490", flow: "out" },
    { id: "shopping", name: "Compras", icon: ShoppingBag, color: "#a21caf", flow: "out" },
    { id: "subscriptions", name: "Suscripciones", icon: Repeat, color: "#6d28d9", flow: "out" },
    { id: "services", name: "Servicios", icon: Zap, color: "#a16207", flow: "out" },
    { id: "health", name: "Salud y deporte", icon: HeartPulse, color: "#b91c1c", flow: "out" },
    { id: "fun", name: "Ocio", icon: Gamepad2, color: "#4338ca", flow: "out" },
    { id: "travel", name: "Viajes", icon: Plane, color: "#0369a1", flow: "out" },
    { id: "home", name: "Hogar", icon: House, color: "#92400e", flow: "out" },
    { id: "education", name: "Educación", icon: GraduationCap, color: "#1d4ed8", flow: "out" },
    { id: "personal", name: "Cuidado personal", icon: Sparkles, color: "#be185d", flow: "out" },
    { id: "transfers", name: "Transferencias", icon: Send, color: "#475569", flow: "out" },
    { id: "cash", name: "Retiros de efectivo", icon: Banknote, color: "#4d7c0f", flow: "out" },
    { id: "fees", name: "Comisiones e intereses", icon: Percent, color: "#57534e", flow: "out" },
    { id: "other", name: "Otros", icon: CircleEllipsis, color: "#52525b", flow: "out" },
    { id: "income", name: "Ingresos", icon: ArrowDownLeft, color: "#047857", flow: "in" },
    { id: "refund", name: "Reembolsos", icon: RotateCcw, color: "#0f766e", flow: "in" },
    { id: "yield", name: "Rendimientos", icon: TrendingUp, color: "#15803d", flow: "in" },
];

const BY_ID = new Map(CATEGORIES.map((c) => [c.id, c]));
export const categoryOf = (id: CategoryId): Category => BY_ID.get(id) ?? BY_ID.get("other")!;
export const isCategory = (id: unknown): id is CategoryId => typeof id === "string" && BY_ID.has(id as CategoryId);
export const categoriesFor = (flow: Flow) => CATEGORIES.filter((c) => c.flow === flow);

export const ACCOUNTS: { id: AccountId; name: string; color: string }[] = [
    { id: "nu", name: BANKS.nu.name, color: BANKS.nu.color },
    { id: "klar", name: BANKS.klar.name, color: BANKS.klar.color },
    { id: "cash", name: "Efectivo", color: "#4d7c0f" },
];
export const accountOf = (id: AccountId) => ACCOUNTS.find((a) => a.id === id) ?? ACCOUNTS[2];

export const SKIP_TEXT: Record<SkipReason, string> = {
    own: "Entre tus cuentas",
    card: "Pago de tu tarjeta",
    user: "No cuenta",
};

/** Sin tildes ni mayúsculas, para comparar */
const fold = (text: string) => text.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();

// --- La categoría -------------------------------------------------------------------------------------

// Por el nombre del comercio, en este orden: lo más concreto primero («UBER EATS» es comida antes que
// transporte, «OXXO GAS» gasolina antes que tienda, «AMAZON PRIME» una suscripción antes que una compra)
const MATCH: [CategoryId, RegExp][] = [
    ["fees", /\bcomision(es)?\b(?! federal)|\bintereses?\b|\banualidad|penalizacion|recargo por|cargo por (retraso|mora|pago tardio)/],
    [
        "subscriptions",
        /netflix|spotify|disney|hbo ?max|\bmax\.com|prime ?video|amazon prime|youtube (premium|music)|google one|icloud|apple\.com\/bill|apple ?(music|tv|one)|crunchyroll|paramount|\bvix\b|deezer|tidal|game ?pass|playstation plus|ps ?plus|nintendo (switch )?online|chatgpt|openai|anthropic|claude\.ai|adobe|microsoft 365|office 365|canva|notion|github|patreon|duolingo|audible|uber one|rappi ?pro|dropbox|mega\.nz/,
    ],
    [
        "food",
        /uber ?eats|didi ?food|rappi(?! ?(pro|card|pay))|restaur|taquer|\btacos?\b|burger|hamburgues|mcdonald|\bkfc\b|domino|pizz|little caesars|subway|sushi|wings|starbucks|\bcafe\b|cafeteria|coffee|punta del cielo|cielito|\bvips\b|\btoks\b|carl'?s jr|popeyes|chili'?s|applebee|krispy|dunkin|cinnabon|panaderia|pasteleria|reposteria|el globo|\bfonda\b|mariscos|\bpollos?\b|birria|\btortas?\b|antojitos|cocina|comedor|helad|nieves|paleteria|tamales|\bbar\b|cantina|cerveceria|botanero|\bihop\b|italianni|el porton|sushi itto|church'?s/,
    ],
    [
        "transport",
        /\buber\b|\bubr\b|\bdidi\b|cabify|indriver?|\btaxi|metrobus|\bmetro\b|mexibus|macrobus|mi ?macro|tren (ligero|suburbano|maya)|suburbano|pemex|gasolin|oxxo gas|\bshell\b|\bbp\b|\bmobil\b|\bg ?500\b|chevron|\barco\b|hidrosina|repsol|\bgulf\b|petro ?(7|seven)|valero|\bcaseta|capufe|\biave\b|televia|pase urbano|estacionamiento|parking|parquimetro|autopista|ecobici|verificentro|tenencia|refrendo|autolavado|llantera|refaccionaria|autozone|taller mecanico/,
    ],
    [
        "services",
        /\bcfe\b|comision federal|naturgy|gas natural|\bgas\b|\bagua\b|sacmex|siapa|sapal|predial|telmex|telcel|at ?& ?t|\batt\b|movistar|\bbait\b|unefon|izzi|totalplay|megacable|infinitum|starlink|\bsky\b|\bdish\b|tesoreria|\bsat\b|infonavit|seguro|\bgnp\b|\baxa\b|qualitas|mapfre|metlife|chubb|recarga|tiempo aire|mantenimiento/,
    ],
    [
        "travel",
        /volaris|viva ?aerobus|aeromexico|interjet|magnicharters|airbnb|booking|expedia|despegar|best ?day|\bhotel|hostal|hilton|marriott|city express|fiesta (inn|americana)|holiday inn|\bado\b|\betn\b|primera plus|estrella (de oro|blanca)|omnibus|aeropuerto|\btua\b|agencia de viajes/,
    ],
    [
        "groceries",
        /walmart|wal-?mart|aurrera|soriana|chedraui|la comer|fresko|city market|costco|\bsams?\b|sam'?s club|\bheb\b|h-e-b|superama|\bmega\b|calimax|casa ley|alsuper|\bs-?mart\b(?! ?fit)|\boxxo\b|7.?eleven|circle k|\bextra\b|kiosko|\bneto\b|tiendas? 3b|abarrotes|carniceria|polleria|fruteria|verduleria|recauderia|cremeria|\bmercado\b(?! ?(libre|pago))|supermercado|minisuper|tortilleria|\bsuper\b/,
    ],
    [
        "health",
        /farmacia|benavides|similares|san pablo|del ahorro|\byza\b|hospital|medic|\bdr\b|doctor|clinica|consultorio|laboratorio|chopo|salud digna|dental|dentista|ortodonc|optica|devlyn|sport ?city|smart ?fit|\bgym\b|gimnasio|fitness|crossfit|\byoga\b|pilates|veterinari|psicolog|nutriolog|fisioterap/,
    ],
    [
        "fun",
        /steam|playstation|\bpsn\b|\bsony\b|\bxbox\b|nintendo|epic ?games|riot|blizzard|battle\.?net|roblox|ubisoft|twitch|google play|cinepolis|cinemex|ticketmaster|eticket|superboletos|boletia|funticket|six flags|kidzania|billar|boliche|bowling|museo|concierto|teatro|karaoke|\bantro|casino|caliente|codere|bet365|playdoit|strendus/,
    ],
    [
        "education",
        /universidad|colegio|escuela|colegiatura|inscripcion|udemy|platzi|coursera|domestika|crehana|\bedx\b|libreria|gandhi|el sotano|porrua|cambridge|open english|curso|academia|papeleria|office ?depot|office ?max/,
    ],
    ["personal", /estetica|barberia|barber|peluqueria|salon de belleza|\bspa\b|\bunas\b|nails|sephora|\bulta\b|perfumeria|body shop|bath ?& ?body|cosmetic|maquillaje|lavanderia|tintoreria/],
    ["home", /home depot|sodimac|\bikea\b|the home store|bed bath|\bcomex\b|ferreteria|tlapaleria|\brenta\b|inmobiliaria|muebl|colchon|truper|plomer|cerrajer|vivero/],
    [
        "shopping",
        /amazon|mercado ?libre|\bmeli\b|mercado ?pago|merpago|shein|temu|aliexpress|liverpool|palacio de hierro|coppel|elektra|sears|suburbia|best ?buy|\bzara\b|h ?& ?m\b|bershka|pull ?& ?bear|stradivarius|\bc ?& ?a\b|innovasport|\bmarti\b|\bnike\b|adidas|\bpuma\b|apple store|\bistore\b|cyberpuerta|ddtech|steren|claro ?shop|dportenis|price shoes|cuidado con el perro|sanborns|\bpetco\b|miniso|\bdaiso\b|zapateria|joyeria/,
    ],
];

const byName = (text: string) => MATCH.find(([, re]) => re.test(text))?.[0];

/** La categoría que le toca, por qué fue y con quién (o por el texto del aviso, si no lo dijo) */
export function guessCategory(kind: MovementKind | null, flow: Flow, merchant: string | null, text = ""): CategoryId {
    if (kind === "refund") return "refund";
    if (kind === "yield") return "yield";
    if (flow === "in") return "income";
    if (kind === "withdrawal") return "cash";
    // Pagar tu tarjeta es mover dinero (sus compras ya contaron)
    if (kind === "card-payment") return "transfers";
    const named = merchant ? byName(fold(merchant)) : undefined;
    if (named) return named;
    // Mandarle dinero a alguien
    if (kind === "sent") return "transfers";
    const folded = fold(text);
    const inText = !merchant && folded ? byName(folded) : undefined;
    if (inText) return inText;
    if (kind === "charge" && /recurrente|domiciliacion|suscripcion/.test(folded)) return "subscriptions";
    return "other";
}

// Quien cobra por otro: «PAYPAL *STEAM» es Steam
const PROCESSOR = /^(paypal|pp|merpago|mercadopago|dlo|dlocal|clip|conekta|openpay|stripe|ebanx)\s*\*\s*/;

/** Cómo se recuerda un comercio para tus reglas: sin números (de sucursal o de referencia) ni signos */
export function merchantKey(name: string | null): string | null {
    if (!name) return null;
    const words = fold(name)
        .replace(PROCESSOR, "")
        .replace(/[^a-z0-9&]+/g, " ")
        .split(" ")
        .filter((w) => w && !/\d/.test(w));
    return words.length ? words.slice(0, 4).join(" ") : null;
}

/** La regla que aprendió para ese comercio: la suya o la de su principio («cafe la esquina» vale para «cafe la esquina centro») */
export function ruleFor(rules: Record<string, CategoryId>, name: string | null): CategoryId | undefined {
    const key = merchantKey(name);
    if (!key) return undefined;
    if (rules[key]) return rules[key];
    const words = key.split(" ");
    for (let n = words.length - 1; n >= 2; n--) {
        const rule = rules[words.slice(0, n).join(" ")];
        if (rule) return rule;
    }
    return undefined;
}

// --- Del aviso al apunte -------------------------------------------------------------------------------

const TEXT_MAX = 240;

/** «Enviaste $500 a Klar» desde Nu, o «Recibiste $500 de Nu» en Klar: es dinero tuyo que cambia de cuenta */
export function isOwnTransfer(m: Pick<BankMovement, "bank" | "kind" | "text" | "counterpart">): boolean {
    if (m.kind !== "sent" && m.kind !== "received") return false;
    const others = Object.values(BANKS)
        .filter((b) => b.id !== m.bank)
        .flatMap((b) => b.aliases);
    if (others.length === 0) return false;
    const names = others.map((a) => a.replace(/ /g, "\\s+")).join("|");
    const re = new RegExp(`\\b(a|hacia|para|de|desde)\\s+(tu\\s+)?((cuenta|tarjeta)\\s+)?(de\\s+)?(${names})\\b`);
    return re.test(fold(m.text)) || (m.counterpart !== null && others.includes(fold(m.counterpart).trim()));
}

/**
 * Lo que se apunta de un movimiento del banco; null si no movió dinero (una compra por confirmar o
 * rechazada, una tarjeta temporal que expiró).
 */
export function entryFromMovement(m: BankMovement, rules: Record<string, CategoryId>, source: string | null): EntryDraft | null {
    const flow = MOVEMENT_KINDS[m.kind].flow;
    if (flow === "none" || m.amount === null || !(m.amount > 0)) return null;
    const skip: SkipReason | null = m.kind === "card-payment" ? "card" : isOwnTransfer(m) ? "own" : null;
    return {
        at: m.receivedAt,
        amount: m.amount,
        currency: m.currency,
        flow,
        kind: m.kind,
        account: m.bank,
        merchant: m.counterpart,
        note: null,
        category: ruleFor(rules, m.counterpart) ?? guessCategory(m.kind, flow, m.counterpart, m.text),
        skip,
        detail: m.detail,
        text: m.text.slice(0, TEXT_MAX),
        source,
    };
}

// El mismo aviso dos veces (llega del teléfono y de la nube, o Android lo vuelve a publicar)
const DUPLICATE_MS = 5 * 60_000;

export function isDuplicate(list: Entry[], draft: EntryDraft): boolean {
    // El mismo aviso por dos caminos (con su misma hora: uno repetido de verdad, como dos compras iguales,
    // llega con el mismo id pero otra hora)
    if (draft.source !== null && list.some((e) => e.source === draft.source && e.at === draft.at)) return true;
    if (draft.text === null) return false;
    return list.some((e) => e.account === draft.account && e.text === draft.text && Math.abs(e.at - draft.at) < DUPLICATE_MS);
}

// Lo que sale de una cuenta y entra en otra llega en dos avisos, casi a la vez
const PAIR_MS = 30 * 60_000;

/** El otro lado de una transferencia entre tus cuentas (mismo monto, otra cuenta, al poco rato) */
export function findPair(list: Entry[], e: Entry): Entry | undefined {
    const wanted: MovementKind[] = e.kind === "received" ? ["sent"] : e.kind === "sent" ? ["received", "card-payment"] : e.kind === "card-payment" ? ["sent"] : [];
    if (wanted.length === 0) return undefined;
    return list.find(
        (o) =>
            o.id !== e.id &&
            !o.pair &&
            o.kind !== null &&
            wanted.includes(o.kind) &&
            o.account !== e.account &&
            o.account !== "cash" &&
            o.currency === e.currency &&
            Math.abs(o.amount - e.amount) < 0.005 &&
            Math.abs(o.at - e.at) < PAIR_MS,
    );
}

/** Lo que se ve en la lista: lo que escribiste, o con quién fue, o qué fue */
// Más claro que la etiqueta corta de la tarjeta del banco («Retiro»)
const TITLES: Partial<Record<MovementKind, string>> = { withdrawal: "Retiro de efectivo", "card-payment": "Pago de tu tarjeta" };

export function entryTitle(e: Pick<Entry, "note" | "merchant" | "kind" | "category">): string {
    return e.note?.trim() || e.merchant || (e.kind ? (TITLES[e.kind] ?? MOVEMENT_KINDS[e.kind].label) : categoryOf(e.category).name);
}

// --- Apuntarlo desde el buscador -----------------------------------------------------------------------

export interface QuickEntry {
    flow: Flow;
    amount: number;
    note: string | null;
}

const QUICK = /^(gasto|gaste|gasté|pague|pagué|compre|compré|ingreso|cobre|cobré|recibi|recibí|me pagaron)\s+\$?\s*(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?(?:\s*(?:pesos|mxn))?(?:\s+(?:en|de|por|para|del|el|la|los|las|un|una)\b)?\s*(.*)$/i;

/** «gasto 120 tacos», «gasté $85.50 en uber», «ingreso 500 venta»; null si no es eso */
export function parseQuick(text: string): QuickEntry | null {
    const match = text.trim().match(QUICK);
    if (!match) return null;
    const [, verb, int, cents, rest] = match;
    const amount = Number(int.replace(/,/g, "") + (cents ? `.${cents.padEnd(2, "0")}` : ""));
    if (!Number.isFinite(amount) || amount <= 0 || amount > 10_000_000) return null;
    const flow: Flow = /^(ingreso|cobr|recib|me pagaron)/i.test(fold(verb)) ? "in" : "out";
    const note = rest.trim().replace(/\s+/g, " ").slice(0, 60);
    return { flow, amount, note: note || null };
}

// --- El mes (o el periodo, si tu mes empieza otro día) -------------------------------------------------

const DAY = 86_400_000;
const MONTHS = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
const MONTHS_SHORT = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];

export interface Period {
    start: number;
    end: number;
    /** «2026-12»: el mes en que empieza */
    key: string;
    /** Días que tiene */
    days: number;
}

const startDayOf = (day: number) => Math.min(28, Math.max(1, Math.round(day) || 1));

/** El periodo en que cae ese momento: del día `startDay` de un mes al anterior a ese día del siguiente */
export function periodOf(when: number, startDay = 1): Period {
    const first = startDayOf(startDay);
    const d = new Date(when);
    const month = d.getDate() < first ? d.getMonth() - 1 : d.getMonth();
    const start = new Date(d.getFullYear(), month, first);
    const end = new Date(d.getFullYear(), month + 1, first);
    return {
        start: start.getTime(),
        end: end.getTime(),
        key: `${start.getFullYear()}-${String(start.getMonth() + 1).padStart(2, "0")}`,
        days: Math.round((end.getTime() - start.getTime()) / DAY),
    };
}

export const shiftPeriod = (p: Period, startDay: number, dir: -1 | 1) => periodOf(dir === 1 ? p.end : p.start - 1, startDay);

/** «Diciembre 2026», o «15 dic – 14 ene» si tu mes empieza otro día */
export function periodLabel(p: Period, startDay = 1): string {
    const s = new Date(p.start);
    if (startDayOf(startDay) === 1) return `${MONTHS[s.getMonth()][0].toUpperCase()}${MONTHS[s.getMonth()].slice(1)} ${s.getFullYear()}`;
    const last = new Date(p.end - 1);
    return `${s.getDate()} ${MONTHS_SHORT[s.getMonth()]} – ${last.getDate()} ${MONTHS_SHORT[last.getMonth()]}`;
}

/** «diciembre» o «este periodo», para frases como «Llevas $3,200 en diciembre» */
export function periodName(p: Period, startDay = 1): string {
    return startDayOf(startDay) === 1 ? MONTHS[new Date(p.start).getMonth()] : "este periodo";
}

/** El día del periodo (0 el primero) */
export function dayIndex(p: Period, at: number): number {
    const d = new Date(at);
    const midnight = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
    return Math.round((midnight - p.start) / DAY);
}

/** La fecha del día `index` del periodo */
export const dayAt = (p: Period, index: number) => {
    const s = new Date(p.start);
    return new Date(s.getFullYear(), s.getMonth(), s.getDate() + index);
};

// --- Las cuentas ------------------------------------------------------------------------------------------

/** En pesos: los dólares, al tipo de cambio que pusiste */
export const inPesos = (e: Pick<Entry, "amount" | "currency">, usdRate: number) => (e.currency === "USD" ? e.amount * usdRate : e.amount);

export const counts = (e: Entry) => e.skip === null;

export interface CategoryTotal {
    id: CategoryId;
    total: number;
    count: number;
}

export interface Summary {
    spent: number;
    income: number;
    /** Movimientos que cuentan */
    count: number;
    /** Lo gastado por categoría, de más a menos */
    byCategory: CategoryTotal[];
    /** Lo que entró por categoría */
    incomeByCategory: CategoryTotal[];
    /** Lo gastado cada día del periodo */
    daily: number[];
    /** Movimientos de cada día (que cuentan) */
    dailyCount: number[];
}

/** Lo del periodo (lo que no cuenta, fuera); `until`: solo hasta ese momento (para comparar con el mes anterior) */
export function summarize(entries: Entry[], period: Period, usdRate: number, until = Infinity): Summary {
    const daily = new Array<number>(period.days).fill(0);
    const dailyCount = new Array<number>(period.days).fill(0);
    const out = new Map<CategoryId, CategoryTotal>();
    const inc = new Map<CategoryId, CategoryTotal>();
    let spent = 0;
    let income = 0;
    let count = 0;
    for (const e of entries) {
        if (e.at < period.start || e.at >= period.end || e.at > until || !counts(e)) continue;
        const pesos = inPesos(e, usdRate);
        const map = e.flow === "out" ? out : inc;
        const total = map.get(e.category) ?? { id: e.category, total: 0, count: 0 };
        total.total += pesos;
        total.count += 1;
        map.set(e.category, total);
        count += 1;
        if (e.flow === "out") {
            spent += pesos;
            const i = dayIndex(period, e.at);
            if (i >= 0 && i < daily.length) {
                daily[i] += pesos;
                dailyCount[i] += 1;
            }
        } else {
            income += pesos;
        }
    }
    const sorted = (map: Map<CategoryId, CategoryTotal>) => [...map.values()].sort((a, b) => b.total - a.total);
    return { spent, income, count, byCategory: sorted(out), incomeByCategory: sorted(inc), daily, dailyCount };
}

export type BudgetLevel = "ok" | "near" | "over";
/** Desde aquí se avisa de que te acercas */
export const NEAR_SHARE = 0.8;
export const budgetLevel = (spent: number, limit: number): BudgetLevel => (spent > limit ? "over" : spent >= limit * NEAR_SHARE ? "near" : "ok");

/** «$1,234.56» */
export function money(amount: number, currency: Currency = "MXN") {
    const text = amount.toLocaleString("es-MX", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    return currency === "USD" ? `US$${text}` : `$${text}`;
}

/** «$1,235» (sin centavos, para cifras grandes y ejes) */
export function moneyRound(amount: number) {
    return `$${Math.round(amount).toLocaleString("es-MX")}`;
}

/** «$12.5 mil» en un eje que llega a decenas de miles */
export function moneyCompact(amount: number) {
    if (Math.abs(amount) < 10_000) return moneyRound(amount);
    const thousands = amount / 1000;
    return `$${thousands.toLocaleString("es-MX", { maximumFractionDigits: thousands < 100 ? 1 : 0 })} mil`;
}

// --- Exportar -------------------------------------------------------------------------------------------

// Para Excel: un texto que empieza con = + - @ sería una fórmula. Los montos van como números, sin
// protegerlos: con la comilla delante, un gasto (−120.00) quedaría como texto y no se podría sumar
const cell = (value: string | number) => {
    if (typeof value === "number") return value.toFixed(2);
    const safe = /^[=+\-@]/.test(value) ? `'${value}` : value;
    return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};

const two = (n: number) => String(n).padStart(2, "0");

/** Tus movimientos en CSV (del más antiguo al más reciente), con el monto en pesos para sumar */
export function toCsv(entries: Entry[], usdRate: number): string {
    const header = ["Fecha", "Hora", "Tipo", "Monto", "Moneda", "Monto en pesos", "Categoría", "Cuenta", "Comercio o persona", "Nota", "Cuenta en el total", "Detalle"];
    const rows = [...entries]
        .sort((a, b) => a.at - b.at)
        .map((e) => {
            const d = new Date(e.at);
            const sign = e.flow === "out" ? -1 : 1;
            return [
                `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`,
                `${two(d.getHours())}:${two(d.getMinutes())}`,
                e.flow === "out" ? "Gasto" : "Ingreso",
                sign * e.amount,
                e.currency,
                sign * inPesos(e, usdRate),
                categoryOf(e.category).name,
                accountOf(e.account).name,
                e.merchant ?? "",
                e.note ?? "",
                e.skip ? `No (${SKIP_TEXT[e.skip].toLowerCase()})` : "Sí",
                e.detail ?? "",
            ];
        });
    return [header, ...rows].map((row) => row.map(cell).join(",")).join("\r\n");
}
