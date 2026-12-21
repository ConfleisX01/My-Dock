import { createElement, useEffect, useState, type CSSProperties, type ReactNode } from "react";
import {
    ArrowDownLeft, ArrowUpRight, Ban, Banknote, Car, Clapperboard, Cloud, Coffee, CreditCard, Dumbbell, Fuel, Gamepad2, Music, Plane, Receipt,
    Nfc, RotateCcw, ShieldAlert, ShoppingBag, ShoppingCart, Smartphone, Store, TrendingUp, Tv, UserRound, Utensils, Wifi, Zap, type LucideIcon,
} from "lucide-react";
import { animate, motion, useMotionValue, useReducedMotion, useTransform } from "motion/react";
import { BANKS, MOVEMENT_KINDS, formatAmount, type BankAlert, type BankProfile, type MovementKind } from "@/lib/bank-movements";

// La tarjeta de un movimiento del banco: del color del banco, con el monto en grande, qué fue y
// con quién. La muestra src/alert/AlertApp.tsx en el centro de la pantalla. Tres tipos se animan:
// lo que te depositan cuenta de 0 al monto y se pone verde, un cargo (suscripción) late, y una
// tarjeta temporal que expiró se rompe en dos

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

    return (
        <motion.div
            initial={{ opacity: 0, scale: 0.9, y: 18, filter: "blur(8px)" }}
            animate={{ opacity: 1, scale: 1, y: 0, filter: "blur(0px)" }}
            exit={{ opacity: 0, scale: 0.96, y: -10, filter: "blur(4px)" }}
            transition={{ type: "spring", stiffness: 360, damping: 30 }}
            className="relative w-[380px] overflow-hidden rounded-[30px] p-5 text-white ring-1 ring-white/15 select-none"
            style={surface}
            role="alert"
        >
            <header className="flex items-center gap-3">
                <span className="flex size-10 items-center justify-center rounded-[13px] bg-white text-[17px] font-bold lowercase tracking-tight" style={{ color: bank.color }}>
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
                    alert.amount !== null && <Amount alert={alert} amount={alert.amount} sign={sign} />
                )}
            </div>

            {!expired && (alert.counterpart || alert.detail) && (
                <div className="mt-5 flex items-center gap-3 rounded-[18px] bg-white/12 p-3 ring-1 ring-white/10">
                    <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-white/18">
                        {createElement(counterpartIcon(alert), { className: "size-5", strokeWidth: 2.2 })}
                    </span>
                    <div className="min-w-0 leading-tight">
                        <p className="truncate text-[15px] font-semibold">{alert.counterpart ?? kind.label}</p>
                        {alert.detail && <p className="mt-0.5 truncate text-[12px] text-white/70">{alert.detail}</p>}
                    </div>
                </div>
            )}

            {/* Cuánto le queda en pantalla */}
            <div className="absolute inset-x-0 bottom-0 h-[3px] bg-white/12">
                <motion.div
                    className="h-full origin-left bg-white/70"
                    initial={{ scaleX: 1 }}
                    animate={{ scaleX: 0 }}
                    transition={{ duration: alert.durationMs / 1000, ease: "linear" }}
                />
            </div>
        </motion.div>
    );
}

const AMOUNT = "text-[46px] font-semibold tracking-tight tabular-nums";
const GREEN = "#6ee7b7";

/** El monto: lo que te depositan cuenta hacia arriba, un cargo late y lo demás se queda quieto */
function Amount({ alert, amount, sign }: { alert: BankAlert; amount: number; sign: string }) {
    const currency = <span className="text-[15px] font-medium text-white/70">{alert.currency}</span>;
    if (alert.kind === "received") return <CountUp amount={amount} sign={sign} currency={currency} />;
    const value = (
        <span className={`${AMOUNT} ${alert.kind === "declined" ? "text-white/75 line-through decoration-2" : ""}`}>
            {sign}
            {formatAmount(amount)}
        </span>
    );
    if (alert.kind === "charge") {
        // Sube y baja de opacidad unas veces y se queda visible
        return (
            <motion.p
                className="mt-1.5 flex items-baseline gap-2 leading-none"
                initial={{ opacity: 0.3 }}
                animate={{ opacity: 1 }}
                transition={{ delay: 0.2, duration: 0.9, ease: "easeInOut", repeat: 4, repeatType: "reverse" }}
            >
                {value}
                {currency}
            </motion.p>
        );
    }
    return (
        <p className="mt-1.5 flex items-baseline gap-2 leading-none">
            {value}
            {currency}
        </p>
    );
}

/** De 0 al monto recibido y, al llegar, en verde (sin animaciones en Windows: directo en verde) */
function CountUp({ amount, sign, currency }: { amount: number; sign: string; currency: ReactNode }) {
    const reduce = useReducedMotion() ?? false;
    const value = useMotionValue(reduce ? amount : 0);
    const text = useTransform(value, (v) => sign + formatAmount(v));
    const [done, setDone] = useState(reduce);

    useEffect(() => {
        if (reduce) return;
        const controls = animate(value, amount, { delay: 0.3, duration: 1.5, ease: [0.5, 1, 0.89, 1], onComplete: () => setDone(true) });
        return () => controls.stop();
    }, [amount, reduce, value]);

    return (
        <p className="mt-1.5 flex items-baseline gap-2 leading-none">
            <motion.span
                className={`${AMOUNT} grid origin-left`}
                initial={false}
                animate={done
                    ? { color: GREEN, textShadow: "0 0 26px rgba(110,231,183,0.55)", scale: [1, 1.06, 1] }
                    : { color: "#ffffff", textShadow: "0 0 0px rgba(110,231,183,0)" }}
                transition={{ duration: 0.5, ease: "easeOut" }}
            >
                {/* El monto final, invisible, reserva el ancho: «MXN» no se mueve mientras cuenta */}
                <span className="invisible col-start-1 row-start-1" aria-hidden>
                    {sign}
                    {formatAmount(amount)}
                </span>
                <motion.span className="col-start-1 row-start-1">{text}</motion.span>
            </motion.span>
            {currency}
        </p>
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
