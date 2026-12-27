import { createElement, useEffect, useState, type CSSProperties } from "react";
import {
    ArrowDownLeft, ArrowUpRight, Ban, Banknote, Car, Clapperboard, Cloud, Coffee, CreditCard, Dumbbell, Fuel, Gamepad2, Music, Plane, Receipt,
    Nfc, RotateCcw, ShieldAlert, ShoppingBag, ShoppingCart, Smartphone, Store, TrendingUp, Tv, UserRound, Utensils, Wifi, Zap, type LucideIcon,
} from "lucide-react";
import { motion } from "motion/react";
import { BANKS, MOVEMENT_KINDS, type BankAlert, type BankProfile, type BudgetLine, type MovementKind } from "@/lib/bank-movements";
import { budgetLevel, money, moneyRound } from "@/lib/expenses";
import { ACCENT, entranceOf } from "./card-motion";
import { AnimatedAmount, Halo, IconMotion } from "./effects";

// La tarjeta de un movimiento del banco: del color del banco, con el monto en grande, qué fue y
// con quién. La muestra src/alert/AlertApp.tsx en el centro de la pantalla. Cada tipo tiene su
// animación (src/alert/effects.tsx), y una tarjeta temporal que expiró se rompe en dos (aquí abajo).
// Si su categoría tiene presupuesto (src/lib/expenses.ts), abajo va cuánto llevas

// El icono de con quién fue, por el nombre del comercio (lo más concreto primero)
const MERCHANTS: [RegExp, LucideIcon][] = [
    [/uber ?eats|didi ?food|rappi|restaur|taco|burger|mcdonald|kfc|domino|pizza|little caesars|subway|sushi|wings/i, Utensils],
    [/starbucks|caf[eé]|coffee|punta del cielo/i, Coffee],
    [/volaris|viva ?aerobus|aerom[eé]xico|airbnb|booking|expedia|hotel/i, Plane],
    [/pemex|gasolin|oxxo gas|\bshell\b|\bbp\b|mobil|g500/i, Fuel],
    [/uber|didi|cabify|indriver|taxi|metrob[uú]s|\bado\b/i, Car],
    [/steam|playstation|\bpsn\b|sony|xbox|nintendo|epic ?games|riot|blizzard|battle\.?net|roblox|ubisoft|twitch/i, Gamepad2],
    [/netflix|disney|hbo|\bmax\b|prime video|\bvix\b|crunchyroll|paramount|youtube|apple tv/i, Tv],
    [/spotify|deezer|apple music|tidal/i, Music],
    [/cin[eé]polis|cinemex/i, Clapperboard],
    [/amazon|mercado ?libre|\bmeli\b|shein|temu|aliexpress|liverpool|palacio de hierro|coppel|elektra|sears|suburbia|best buy/i, ShoppingBag],
    [/walmart|aurrera|soriana|chedraui|la comer|costco|sams|\bheb\b|city market|superama|fresko/i, ShoppingCart],
    [/oxxo|7.?eleven|circle k|\bextra\b|kiosko|farmacia|benavides|similares|san pablo/i, Store],
    [/telcel|at&t|\batt\b|movistar|\bbait\b|unefon/i, Smartphone],
    [/izzi|totalplay|telmex|megacable|starlink|infinitum/i, Wifi],
    [/\bcfe\b|naturgy|agua|predial/i, Zap],
    [/google|apple\.com|icloud|microsoft|openai|chatgpt|anthropic|claude|adobe|github|notion|canva/i, Cloud],
    [/gym|smart ?fit|sport ?city|fitness/i, Dumbbell],
];

const KIND_ICONS: Record<MovementKind, LucideIcon> = {
    purchase: CreditCard,
    verify: ShieldAlert,
    declined: Ban,
    received: ArrowDownLeft,
    sent: ArrowUpRight,
    charge: Receipt,
    withdrawal: Banknote,
    refund: RotateCcw,
    "card-payment": CreditCard,
    yield: TrendingUp,
    "card-expired": CreditCard,
};

function counterpartIcon(alert: BankAlert): LucideIcon {
    const merchant = alert.counterpart && MERCHANTS.find(([re]) => re.test(alert.counterpart!))?.[1];
    if (merchant) return merchant;
    // Una transferencia es con una persona
    if (alert.counterpart && (alert.kind === "received" || alert.kind === "sent")) return UserRound;
    return KIND_ICONS[alert.kind];
}

// La etiqueta de arriba a la derecha: verde si entra dinero, roja si se rechazó, ámbar si hay que confirmar
const CHIP: Partial<Record<MovementKind, string>> = {
    declined: "bg-red-500/85 text-white",
    charge: "bg-rose-400/90 text-white",
    verify: "bg-amber-300 text-amber-950",
    received: "bg-emerald-300/25 text-emerald-50",
    refund: "bg-emerald-300/25 text-emerald-50",
    yield: "bg-emerald-300/25 text-emerald-50",
};

const time = (ms: number) => new Date(ms).toLocaleTimeString("es-MX", { hour: "numeric", minute: "2-digit" });

export function BankCard({ alert }: { alert: BankAlert }) {
    const bank = BANKS[alert.bank];
    const kind = MOVEMENT_KINDS[alert.kind];
    const sign = kind.flow === "in" ? "+" : kind.flow === "out" ? "−" : "";
    const expired = alert.kind === "card-expired";
    const surface: CSSProperties = {
        background: [
            "radial-gradient(120% 85% at 100% 0%, rgba(255,255,255,.24), transparent 55%)",
            "radial-gradient(90% 70% at 0% 100%, rgba(0,0,0,.22), transparent 60%)",
            `linear-gradient(150deg, ${bank.light} 0%, ${bank.color} 48%, ${bank.dark} 100%)`,
        ].join(", "),
        boxShadow: `0 34px 90px -24px ${bank.color}d9, 0 14px 34px -14px rgba(0,0,0,.55), inset 0 1px 0 rgba(255,255,255,.25)`,
    };

    const enter = entranceOf(alert.kind);
    const accent = ACCENT[alert.kind] ?? "rgba(255,255,255,0.7)";

    return (
        <motion.div
            initial={enter.initial}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: -10, transition: { duration: 0.25, ease: "easeIn" } }}
            transition={enter.transition}
            className="relative"
            role="alert"
        >
            <Halo kind={alert.kind} />
            <div className="relative w-[380px] overflow-hidden rounded-[30px] p-5 text-white ring-1 ring-white/15 select-none" style={surface}>
                <header className="flex items-center gap-3">
                    <span
                        className={`flex size-10 items-center justify-center rounded-[13px] bg-white font-bold lowercase tracking-tight ${bank.name.length > 2 ? "text-[12px]" : "text-[17px]"}`}
                        style={{ color: bank.color }}
                    >
                        {bank.name}
                    </span>
                    <div className="min-w-0 flex-1 leading-tight">
                        <p className="text-[15px] font-semibold">{bank.name}</p>
                        <p className="truncate text-[12px] text-white/70">{alert.test ? "Prueba · no es real" : time(alert.receivedAt)}</p>
                    </div>
                    <span className={`shrink-0 whitespace-nowrap rounded-full px-2.5 py-1 text-[11px] font-semibold backdrop-blur ${CHIP[alert.kind] ?? "bg-white/18 text-white"}`}>
                        {kind.label}
                    </span>
                </header>

                <div className="mt-6">
                    <p className="text-[13px] font-medium text-white/80">{kind.headline}</p>
                    {expired ? (
                        <BrokenCard bank={bank} ending={alert.detail?.match(/•(\d{4})/)?.[1] ?? null} />
                    ) : (
                        alert.amount !== null && (
                            <AnimatedAmount
                                kind={alert.kind}
                                amount={alert.amount}
                                sign={sign}
                                currency={<span className="text-[15px] font-medium text-white/70">{alert.currency}</span>}
                            />
                        )
                    )}
                </div>

                {!expired && (alert.counterpart || alert.detail) && (
                    <div className="mt-5 flex items-center gap-3 rounded-[18px] bg-white/12 p-3 ring-1 ring-white/10">
                        <IconMotion kind={alert.kind}>{createElement(counterpartIcon(alert), { className: "size-5", strokeWidth: 2.2 })}</IconMotion>
                        <div className="min-w-0 leading-tight">
                            <p className="truncate text-[15px] font-semibold">{alert.counterpart ?? kind.label}</p>
                            {alert.detail && <p className="mt-0.5 truncate text-[12px] text-white/70">{alert.detail}</p>}
                        </div>
                    </div>
                )}

                {alert.budget && !expired && <BudgetMeter budget={alert.budget} />}

                {/* Cuánto le queda en pantalla */}
                <div className="absolute inset-x-0 bottom-0 h-[3px] bg-white/12">
                    <motion.div
                        className="h-full origin-left"
                        style={{ background: accent }}
                        initial={{ scaleX: 1 }}
                        animate={{ scaleX: 0 }}
                        transition={{ duration: alert.durationMs / 1000, ease: "linear" }}
                    />
                </div>
            </div>
        </motion.div>
    );
}

// Lo que llevas: blanco si vas bien, ámbar desde el 80 % y rosa si te pasaste (el texto lo dice también)
const METER: Record<ReturnType<typeof budgetLevel>, string> = { ok: "rgba(255,255,255,0.9)", near: "#fcd34d", over: "#fda4af" };

/** Cuánto llevas del presupuesto de la categoría (o del mes) */
function BudgetMeter({ budget }: { budget: BudgetLine }) {
    const level = budgetLevel(budget.spent, budget.limit);
    const share = budget.limit > 0 ? Math.min(1, budget.spent / budget.limit) : 0;
    const left = budget.limit - budget.spent;
    return (
        <div className="mt-4 px-1" aria-label={`${budget.name}: ${money(budget.spent)} de ${money(budget.limit)}`}>
            <div className="flex items-baseline justify-between gap-3 text-[12px] leading-tight">
                <span className="min-w-0 truncate text-white/75">
                    {budget.name} · {level === "over" ? `${money(-left)} de más` : `te quedan ${money(left)}`}
                </span>
                <span className="shrink-0 font-semibold">
                    {moneyRound(budget.spent)} <span className="font-normal text-white/60">de {moneyRound(budget.limit)}</span>
                </span>
            </div>
            <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-white/15">
                <motion.div
                    className="h-full rounded-full"
                    style={{ background: METER[level] }}
                    initial={{ width: 0 }}
                    animate={{ width: `${share * 100}%` }}
                    transition={{ delay: 0.45, duration: 0.8, ease: "easeOut" }}
                />
            </div>
        </div>
    );
}

// La grieta, en % del ancho y del alto de la tarjeta, de arriba abajo
const CRACK: [number, number][] = [[55, 0], [48, 16], [57, 33], [45, 50], [55, 66], [47, 83], [52, 100]];
const crackPoints = CRACK.map(([x, y]) => `${x}% ${y}%`).join(", ");
const HALVES = [
    { clipPath: `polygon(0% 0%, ${crackPoints}, 0% 100%)`, away: { x: -34, y: 58, rotate: -16 } },
    { clipPath: `polygon(100% 0%, ${crackPoints}, 100% 100%)`, away: { x: 34, y: 70, rotate: 13 } },
];
const SHADOW = { filter: "drop-shadow(0 16px 20px rgba(0,0,0,0.45))" };

/** La tarjeta temporal: aparece, se agrieta, tiembla, se parte en dos y las mitades caen */
function BrokenCard({ bank, ending }: { bank: BankProfile; ending: string | null }) {
    const [phase, setPhase] = useState<"intact" | "cracked" | "split">("intact");
    useEffect(() => {
        const timers = [setTimeout(() => setPhase("cracked"), 950), setTimeout(() => setPhase("split"), 1550)];
        return () => timers.forEach(clearTimeout);
    }, []);
    const split = phase === "split";

    return (
        <div className="relative mt-3 flex h-[168px] items-center justify-center">
            <motion.div
                className="relative h-[136px] w-[216px]"
                initial={{ opacity: 0, scale: 0.88, rotate: -4 }}
                // Sin quitar opacity ni scale al agrietarse: motion las devolvería a las de initial
                animate={phase === "intact" ? { opacity: 1, scale: 1, rotate: -4 } : { opacity: 1, scale: 1, rotate: -4, x: [0, -5, 5, -4, 3, 0] }}
                transition={phase === "intact" ? { type: "spring", stiffness: 260, damping: 22, delay: 0.15 } : { duration: 0.4 }}
            >
                {phase === "intact" ? (
                    <div className="absolute inset-0" style={SHADOW}>
                        <CardFace bank={bank} ending={ending} />
                    </div>
                ) : (
                    <>
                        {HALVES.map((half, i) => (
                            <motion.div
                                key={i}
                                className="absolute inset-0"
                                style={SHADOW}
                                animate={split ? { ...half.away, opacity: 0 } : {}}
                                transition={{ duration: 1.1, ease: [0.45, 0, 0.8, 0.35], opacity: { duration: 1.1, ease: "easeIn" } }}
                            >
                                <div className="absolute inset-0" style={{ clipPath: half.clipPath }}>
                                    <CardFace bank={bank} ending={ending} />
                                </div>
                            </motion.div>
                        ))}
                        {/* La grieta se dibuja de arriba abajo y se va al partirse */}
                        <motion.svg
                            viewBox="0 0 100 100"
                            preserveAspectRatio="none"
                            className="pointer-events-none absolute inset-0 size-full overflow-visible"
                            initial={{ clipPath: "inset(0% 0% 100% 0%)" }}
                            animate={split ? { clipPath: "inset(0% 0% 0% 0%)", opacity: 0 } : { clipPath: "inset(0% 0% 0% 0%)" }}
                            transition={{ duration: split ? 0.15 : 0.3, ease: "easeOut" }}
                        >
                            <polyline
                                points={CRACK.map(([x, y]) => `${x},${y}`).join(" ")}
                                fill="none"
                                stroke="white"
                                strokeWidth={2}
                                strokeLinejoin="round"
                                vectorEffect="non-scaling-stroke"
                            />
                        </motion.svg>
                    </>
                )}
            </motion.div>
            <motion.p
                className="absolute inset-0 flex items-center justify-center text-[14px] font-medium text-white/80"
                initial={{ opacity: 0, y: 6 }}
                animate={split ? { opacity: 1, y: 0 } : {}}
                transition={{ delay: 0.75, duration: 0.4 }}
            >
                Ya no se puede usar
            </motion.p>
        </div>
    );
}

/** La cara de la tarjeta de Nu: logo, chip, contactless y la terminación */
function CardFace({ bank, ending }: { bank: BankProfile; ending: string | null }) {
    return (
        <div
            className="absolute inset-0 overflow-hidden rounded-[14px] p-3.5 text-white ring-1 ring-white/35"
            style={{ background: `linear-gradient(135deg, ${bank.light} 0%, ${bank.color} 45%, ${bank.dark} 100%)` }}
        >
            <div className="absolute inset-0 bg-[linear-gradient(115deg,transparent_30%,rgba(255,255,255,0.22)_45%,transparent_60%)]" />
            <div className="relative flex items-start justify-between">
                <span className="text-[22px] font-bold lowercase leading-none tracking-tight">{bank.name}</span>
                <Nfc className="size-5 text-white/80" />
            </div>
            <span className="relative mt-3 block h-[22px] w-[30px] rounded-[5px]" style={{ background: "linear-gradient(135deg, #f7dfa0, #c99b45)" }} />
            <div className="absolute inset-x-3.5 bottom-3 flex items-end justify-between">
                <span className="text-[14px] font-medium tracking-[0.14em] tabular-nums">•••• {ending ?? "••••"}</span>
                <span className="text-[9px] font-semibold uppercase tracking-wider text-white/70">Temporal</span>
            </div>
        </div>
    );
}
