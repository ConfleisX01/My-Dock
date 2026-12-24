import { createElement, type CSSProperties, type ReactNode } from "react";
import { ArrowDown, ArrowUp, BellRing, CalendarDays, Clock, CreditCard } from "lucide-react";
import { motion } from "motion/react";
import { iconOf } from "@/lib/subscription-icons";
import {
    CYCLE_LABEL, CYCLE_PER, daysBetween, formatLeft, formatMoney, formatTime, isoDate, isValidTime, longDate, palette, parseDate, relativeDay, shortDate,
    type SubscriptionAlert, type SubscriptionCardData,
} from "@/lib/subscriptions";
import { AMOUNT } from "./effects";

// Las tarjetas de los cobros de las suscripciones, en la ventana del centro (AlertApp), con el
// mismo cuerpo que la del banco pero del color de cada servicio:
//   renewal (se cobra en unos días), price (y con otro precio), today (se cobra hoy, urgente),
//   trial (termina la prueba gratis) y summary (los cobros de la semana, el lunes).
// Las de antes del cobro llevan «Recordar mañana» / «Está bien»; al pulsar el primero la tarjeta
// se recoge hacia arriba y queda una píldora (SnoozePill)

export type CardAction = "snooze" | "dismiss";

const AMBER = "#fcd34d";
const ROSE_CHIP = { background: "#fff1f2", color: "#9f1239" };
const fade = { opacity: { duration: 0.2, ease: "easeOut" } } as const;
const time = (ms: number) => new Date(ms).toLocaleTimeString("es-MX", { hour: "numeric", minute: "2-digit" });

/** «Tarjeta de crédito Nu •4821» → «Nu •4821» (para las líneas cortas) */
function shortCard(card?: string) {
    if (!card) return null;
    const m = card.match(/(\S+)\s*•\s*(\d{4})/);
    return m ? `${m[1]} •${m[2]}` : card;
}

const joinDot = (...parts: (string | null | undefined | false)[]) => parts.filter(Boolean).join(" · ");

function surface(sub: SubscriptionCardData, dark = false): CSSProperties {
    const pal = palette(sub.color);
    const base = dark ? "linear-gradient(150deg, #26262e 0%, #18181d 48%, #101014 100%)" : `linear-gradient(150deg, ${pal.light} 0%, ${pal.color} 48%, ${pal.dark} 100%)`;
    return {
        background: [
            `radial-gradient(120% 85% at 100% 0%, rgba(255,255,255,${dark ? 0.08 : 0.24}), transparent 55%)`,
            "radial-gradient(90% 70% at 0% 100%, rgba(0,0,0,.22), transparent 60%)",
            base,
        ].join(", "),
        boxShadow: `0 34px 90px -24px ${dark ? "#000000" : pal.color}d9, 0 14px 34px -14px rgba(0,0,0,.55), inset 0 1px 0 rgba(255,255,255,${dark ? 0.1 : 0.25})`,
    };
}

export function SubscriptionCard({ alert, tucked, onAction }: { alert: SubscriptionAlert; tucked: boolean; onAction: (action: CardAction) => void }) {
    const { sub, variant } = alert;
    const today = variant === "today";
    const days = daysBetween(isoDate(new Date(alert.at)), sub.nextCharge);
    // Lo urgente entra de golpe; lo demás, normal
    const enter = today
        ? { initial: { opacity: 0, scale: 1.14, y: 0 }, transition: { type: "spring", stiffness: 520, damping: 17, ...fade } as const }
        : { initial: { opacity: 0, scale: 0.92, y: 18 }, transition: { type: "spring", stiffness: 360, damping: 30, ...fade } as const };

    return (
        <motion.div
            initial={enter.initial}
            // Recordar mañana: se recoge hacia arriba, hacia la píldora
            animate={tucked ? { opacity: 0, scale: 0.2, y: -140 } : { opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: -10, transition: { duration: 0.25, ease: "easeIn" } }}
            transition={tucked ? { duration: 0.75, ease: [0.55, 0, 0.75, 0.2] } : enter.transition}
            className="relative"
            role="alert"
        >
            {today && <UrgentHalos />}
            <div
                className="relative w-[380px] overflow-hidden rounded-[30px] p-5 text-white ring-1 ring-white/15 select-none"
                style={{ ...surface(sub, variant === "summary"), ...(today ? { boxShadow: `0 0 0 2px rgba(252,211,77,.9), 0 0 28px rgba(252,211,77,.45), ${surface(sub).boxShadow}` } : null) }}
            >
                {variant === "summary" ? <Summary alert={alert} /> : (
                    <>
                        <Header alert={alert} days={days} />
                        {variant === "renewal" && <Renewal sub={sub} days={days} />}
                        {variant === "price" && <PriceChange sub={sub} days={days} at={alert.at} />}
                        {variant === "today" && <Today sub={sub} at={alert.at} />}
                        {variant === "trial" && <Trial sub={sub} days={days} />}
                        {alert.interactive && <Actions sub={sub} onAction={onAction} />}
                    </>
                )}

                {/* Cuánto le queda en pantalla */}
                <div className="absolute inset-x-0 bottom-0 h-[3px] bg-white/12">
                    <motion.div
                        className="h-full origin-left"
                        style={{ background: today ? AMBER : "rgba(255,255,255,.7)" }}
                        initial={{ scaleX: 1 }}
                        animate={{ scaleX: 0 }}
                        transition={{ duration: alert.durationMs / 1000, ease: "linear" }}
                    />
                </div>
            </div>
        </motion.div>
    );
}

// --- Piezas comunes -------------------------------------------------------------------------------

function ServiceTile({ sub, size = 40 }: { sub: SubscriptionCardData; size?: number }) {
    return (
        <span className="flex shrink-0 items-center justify-center bg-white" style={{ width: size, height: size, borderRadius: size * 0.33, color: sub.color }}>
            {createElement(iconOf(sub.icon), { className: size >= 40 ? "size-5" : "size-4", strokeWidth: 2.3 })}
        </span>
    );
}

function Chip({ children, style, className = "" }: { children: ReactNode; style?: CSSProperties; className?: string }) {
    return (
        <span className={`flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-2.5 py-1 text-[11px] font-semibold ${className}`} style={style}>
            {children}
        </span>
    );
}

function Header({ alert, days }: { alert: SubscriptionAlert; days: number }) {
    const { sub, variant } = alert;
    const label = variant === "trial" ? "Prueba gratis" : "Renovación";
    let chip: ReactNode;
    if (variant === "today") {
        chip = <Chip style={{ background: AMBER, color: "#451a03" }}>{sub.chargeTime && isValidTime(sub.chargeTime) ? `Hoy · ${formatTime(sub.chargeTime)}` : "Hoy"}</Chip>;
    } else if (variant === "trial") {
        chip = <Chip style={ROSE_CHIP}>Termina pronto</Chip>;
    } else if (variant === "price") {
        chip = <PriceChip sub={sub} />;
    } else {
        chip = <Chip className="bg-white/18 text-white backdrop-blur">{relativeDay(days)}</Chip>;
    }
    return (
        <header className="flex items-center gap-3">
            <ServiceTile sub={sub} />
            <div className="min-w-0 flex-1 leading-tight">
                <p className="truncate text-[15px] font-semibold">{sub.name}</p>
                <p className="truncate text-[12px] text-white/70">{alert.test ? "Prueba · no es real" : `${label} · ${time(alert.at)}`}</p>
            </div>
            {chip}
        </header>
    );
}

function Amount({ amount, currency, per }: { amount: number; currency: string; per?: string }) {
    return (
        <p className={`${AMOUNT} leading-none`}>
            {formatMoney(amount)}
            <span className="ml-1.5 text-[15px] font-medium tracking-normal text-white/70">{per ? `${currency} ${per}` : currency}</span>
        </p>
    );
}

/** La fila de abajo: con qué se paga y el plan */
function Detail({ sub, extra }: { sub: SubscriptionCardData; extra?: string }) {
    return (
        <div className="mt-5 flex items-center gap-3 rounded-[18px] bg-white/12 p-3 ring-1 ring-white/10">
            <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-white/15">
                <CreditCard className="size-[18px]" strokeWidth={2.2} />
            </span>
            <div className="min-w-0 leading-tight">
                <p className="truncate text-[14px] font-semibold">{sub.card || "Método de pago sin indicar"}</p>
                <p className="mt-0.5 truncate text-[12px] text-white/70">{extra ?? joinDot(sub.plan, CYCLE_LABEL[sub.cycle])}</p>
            </div>
        </div>
    );
}

function Actions({ sub, onAction }: { sub: SubscriptionCardData; onAction: (action: CardAction) => void }) {
    const button = "min-h-11 rounded-[14px] px-3 text-[14px] font-semibold transition-[background-color,transform] active:scale-[0.97]";
    return (
        <div className="mt-4 grid grid-cols-2 gap-2">
            <button type="button" data-interactive onClick={() => onAction("snooze")} className={`${button} bg-white/18 text-white hover:bg-white/26`}>
                Recordar mañana
            </button>
            <button type="button" data-interactive onClick={() => onAction("dismiss")} className={`${button} bg-white hover:bg-white/90`} style={{ color: palette(sub.color).dark }}>
                Está bien
            </button>
        </div>
    );
}

// --- A · Se cobra en unos días --------------------------------------------------------------------

function Renewal({ sub, days }: { sub: SubscriptionCardData; days: number }) {
    return (
        <>
            <div className="mt-6">
                <p className="text-[13px] font-medium text-white/80">{days === 1 ? "Se cobrará mañana" : `Se cobrará en ${days} días`}</p>
                <div className="mt-1"><Amount amount={sub.amount} currency={sub.currency} /></div>
            </div>
            <Detail sub={sub} extra={joinDot(longDate(sub.nextCharge), sub.plan, CYCLE_LABEL[sub.cycle])} />
        </>
    );
}

// --- B · Con otro precio: el calendario pasa la hoja y el precio sube ----------------------------

function PriceChip({ sub }: { sub: SubscriptionCardData }) {
    const diff = sub.amount - (sub.previousAmount ?? sub.amount);
    const up = diff > 0;
    return (
        <motion.span
            initial={{ opacity: 0, scale: 0.4 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ delay: 1.45, type: "spring", stiffness: 520, damping: 18, opacity: { delay: 1.45, duration: 0.15 } }}
        >
            <Chip style={up ? { background: "#fef3c7", color: "#78350f" } : { background: "#d1fae5", color: "#064e3b" }}>
                {up ? <ArrowUp className="size-3" strokeWidth={3} /> : <ArrowDown className="size-3" strokeWidth={3} />}
                {up ? "+" : "−"}{formatMoney(Math.abs(diff))}
            </Chip>
        </motion.span>
    );
}

function PriceChange({ sub, days, at }: { sub: SubscriptionCardData; days: number; at: number }) {
    const before = sub.previousAmount ?? sub.amount;
    return (
        <>
            <div className="mt-5 flex items-center gap-4">
                <CalendarFlip date={sub.nextCharge} from={isoDate(new Date(at))} dark={palette(sub.color).dark} />
                <div className="min-w-0 leading-tight">
                    <p className="text-[15px] font-semibold">{longDate(sub.nextCharge)}</p>
                    <p className="mt-0.5 truncate text-[12px] text-white/70">{joinDot(relativeDay(days), sub.plan, CYCLE_LABEL[sub.cycle])}</p>
                </div>
            </div>
            <div className="mt-5">
                <p className="text-[13px] font-medium text-white/80">{sub.amount > before ? "Sube el precio" : "Baja el precio"}</p>
                {/* El precio de antes se va hacia arriba y el nuevo entra desde abajo */}
                <div className="relative mt-1 h-[50px] overflow-hidden">
                    <motion.div
                        className="absolute inset-x-0 top-0 text-white/60"
                        initial={{ y: "0%" }}
                        animate={{ y: ["0%", "0%", "-110%"] }}
                        transition={{ duration: 1.4, delay: 0.3, times: [0, 0.55, 1], ease: "easeInOut" }}
                    >
                        <Amount amount={before} currency={sub.currency} />
                    </motion.div>
                    <motion.div
                        className="absolute inset-x-0 top-0"
                        initial={{ y: "110%" }}
                        animate={{ y: ["110%", "110%", "0%"] }}
                        transition={{ duration: 1.4, delay: 0.3, times: [0, 0.55, 1], ease: "easeInOut" }}
                    >
                        <Amount amount={sub.amount} currency={sub.currency} />
                    </motion.div>
                </div>
                <p className="mt-2 truncate text-[12px] text-white/70">{joinDot(`Antes pagabas ${formatMoney(before)}`, shortCard(sub.card))}</p>
            </div>
        </>
    );
}

const MONTH = (iso: string) => parseDate(iso).toLocaleDateString("es-MX", { month: "short" }).replace(".", "").toUpperCase();

/** La hoja del calendario: la de hoy se levanta (desde arriba) y deja ver el día del cobro */
function CalendarFlip({ date, from, dark }: { date: string; from: string; dark: string }) {
    const page = (iso: string) => (
        <>
            <span className="block py-[3px] text-center text-[10px] font-bold tracking-[0.12em] text-white" style={{ background: dark }}>{MONTH(iso)}</span>
            <span className="flex flex-1 items-center justify-center text-[26px] font-bold leading-none tabular-nums text-zinc-900">{parseDate(iso).getDate()}</span>
        </>
    );
    return (
        <div className="relative h-16 w-[58px] shrink-0" style={{ perspective: 300 }}>
            <div className="absolute inset-0 flex flex-col overflow-hidden rounded-[14px] bg-white shadow-[0_6px_14px_-6px_rgba(0,0,0,.45)]">{page(date)}</div>
            {from !== date && (
                <motion.div
                    className="absolute inset-0 flex flex-col overflow-hidden rounded-[14px] bg-white"
                    style={{ transformOrigin: "top", backfaceVisibility: "hidden" }}
                    initial={{ rotateX: 0, opacity: 1 }}
                    animate={{ rotateX: 95, opacity: 0 }}
                    transition={{ delay: 0.5, duration: 0.6, ease: [0.5, 0, 0.75, 0], opacity: { delay: 1.05, duration: 0.05 } }}
                >
                    {page(from)}
                </motion.div>
            )}
        </div>
    );
}

// --- D · Se cobra hoy ---------------------------------------------------------------------------

/** Dos ondas ámbar que salen del borde, tres veces */
function UrgentHalos() {
    return (
        <>
            {[0.4, 0.85].map((delay) => (
                <motion.span
                    key={delay}
                    className="pointer-events-none absolute inset-0 rounded-[30px]"
                    style={{ boxShadow: "0 0 0 2px rgba(252,211,77,.9), 0 0 28px rgba(252,211,77,.45)" }}
                    initial={{ opacity: 0, scale: 1 }}
                    animate={{ opacity: [0.9, 0], scale: [1, 1.09] }}
                    transition={{ duration: 1.1, delay, repeat: 2, ease: "easeOut" }}
                />
            ))}
        </>
    );
}

function RingingClock({ className }: { className?: string }) {
    return (
        <motion.span
            className={`flex shrink-0 items-center justify-center ${className ?? ""}`}
            animate={{ rotate: [0, -14, 14, -14, 14, -8, 0] }}
            transition={{ duration: 0.9, delay: 0.5, repeat: 1, repeatDelay: 0.3 }}
        >
            <Clock className="size-[18px]" strokeWidth={2.3} />
        </motion.span>
    );
}

const DIAL = 2 * Math.PI * 30;

function Today({ sub, at }: { sub: SubscriptionCardData; at: number }) {
    const time = sub.chargeTime && isValidTime(sub.chargeTime) ? sub.chargeTime : null;
    if (!time) {
        return (
            <>
                <div className="mt-6">
                    <p className="text-[13px] font-medium text-white/80">Se cobra hoy</p>
                    <div className="mt-1"><Amount amount={sub.amount} currency={sub.currency} /></div>
                </div>
                <div className="mt-5 flex items-center gap-3 rounded-[18px] bg-white/12 p-3 ring-1 ring-white/10">
                    <RingingClock className="size-9 rounded-xl bg-amber-300/25 text-amber-200" />
                    <div className="min-w-0 leading-tight">
                        <p className="truncate text-[14px] font-semibold">{sub.card || "Hoy, en algún momento del día"}</p>
                        <p className="mt-0.5 truncate text-[12px] text-white/70">{joinDot(sub.plan, CYCLE_LABEL[sub.cycle])}</p>
                    </div>
                </div>
            </>
        );
    }

    // Cuenta atrás: el anillo muestra lo que queda de las próximas 12 h y se vacía hasta ahí
    const [h, m] = time.split(":").map(Number);
    const charge = new Date(at);
    charge.setHours(h, m, 0, 0);
    const left = Math.max(0, (charge.getTime() - at) / 60_000);
    const fraction = Math.min(1, left / (12 * 60));
    return (
        <>
            <div className="mt-6 flex items-center gap-4">
                <div className="relative size-[72px] shrink-0">
                    <svg viewBox="0 0 72 72" className="size-full -rotate-90">
                        <circle cx="36" cy="36" r="30" fill="none" stroke="rgba(255,255,255,.18)" strokeWidth="7" />
                        <motion.circle
                            cx="36" cy="36" r="30" fill="none" stroke={AMBER} strokeWidth="7" strokeLinecap="round"
                            strokeDasharray={DIAL}
                            initial={{ strokeDashoffset: 0 }}
                            animate={{ strokeDashoffset: DIAL * (1 - fraction) }}
                            transition={{ duration: 6, ease: "linear" }}
                        />
                    </svg>
                    <RingingClock className="absolute inset-0 text-amber-200" />
                </div>
                <div className="min-w-0 leading-tight">
                    <p className="text-[13px] font-medium text-white/80">Se cobra en</p>
                    <p className="text-[34px] font-semibold leading-tight tracking-tight tabular-nums">{formatLeft(left)}</p>
                    <p className="truncate text-[12px] text-white/75">{joinDot(`${formatMoney(sub.amount)} ${sub.currency}`, shortCard(sub.card))}</p>
                </div>
            </div>
            <div className="mt-5 flex items-center gap-2 rounded-[18px] bg-white/12 px-3 py-2.5 text-[12px] text-white/80 ring-1 ring-white/10">
                <Clock className="size-3.5 shrink-0" />
                <span className="truncate">{joinDot(`Hoy a las ${formatTime(time)}`, sub.plan, CYCLE_LABEL[sub.cycle])}</span>
            </div>
        </>
    );
}

// --- E · Termina la prueba gratis -----------------------------------------------------------------

const MAX_SEGMENTS = 14;

function Trial({ sub, days }: { sub: SubscriptionCardData; days: number }) {
    const total = Math.max(1, sub.trialDays ?? 7);
    const day = Math.min(total, Math.max(1, total - days));
    // Pruebas largas: los segmentos son tramos, no días
    const segments = Math.min(total, MAX_SEGMENTS);
    const used = Math.round((day / total) * segments);
    const ends = days <= 1 ? "mañana" : `en ${days} días`;

    return (
        <>
            <div className="mt-6">
                <p className="text-[13px] font-medium text-white/80">Tu prueba termina {ends}</p>
                <div className="mt-1"><Amount amount={sub.amount} currency={sub.currency} per={CYCLE_PER[sub.cycle]} /></div>
            </div>
            <div className="mt-5 rounded-[18px] bg-white/12 p-3 ring-1 ring-white/10">
                <div className="flex gap-1.5">
                    {Array.from({ length: segments }, (_, i) => {
                        const left = i >= used;
                        return (
                            <motion.span
                                key={i}
                                className="h-2 flex-1 origin-left rounded-full"
                                style={{ background: left ? AMBER : "rgba(255,255,255,.92)" }}
                                initial={{ scaleX: 0 }}
                                animate={left ? { scaleX: 1, filter: ["brightness(1)", "brightness(1)", "brightness(1.35)", "brightness(1)", "brightness(1.35)", "brightness(1)"] } : { scaleX: 1 }}
                                transition={{
                                    scaleX: { delay: 0.25 + i * 0.12, duration: 0.3, ease: "easeOut" },
                                    filter: { delay: 1.4, duration: 1.2, times: [0, 0.01, 0.25, 0.5, 0.75, 1] },
                                }}
                            />
                        );
                    })}
                </div>
                <p className="mt-2.5 truncate text-[12px] text-white/80">
                    {joinDot(`Día ${day} de ${total}`, `primer cobro el ${shortDate(sub.nextCharge).toLowerCase()}${sub.card ? ` a ${shortCard(sub.card)}` : ""}`)}
                </p>
            </div>
        </>
    );
}

// --- F · Los cobros de la semana -----------------------------------------------------------------

const MAX_ROWS = 4;

function Summary({ alert }: { alert: SubscriptionAlert }) {
    const items = alert.items ?? [alert.sub];
    const mxn = items.filter((s) => s.currency === "MXN").reduce((sum, s) => sum + s.amount, 0);
    const usd = items.filter((s) => s.currency === "USD").reduce((sum, s) => sum + s.amount, 0);
    const shown = items.slice(0, MAX_ROWS);
    const today = isoDate(new Date(alert.at));

    return (
        <>
            <header className="flex items-center gap-3">
                <span className="flex size-10 shrink-0 items-center justify-center rounded-[13px] bg-white text-zinc-900">
                    <CalendarDays className="size-5" strokeWidth={2.3} />
                </span>
                <div className="min-w-0 flex-1 leading-tight">
                    <p className="text-[15px] font-semibold">Esta semana</p>
                    <p className="truncate text-[12px] text-white/60">{alert.test ? "Prueba · no es real" : `${shortDate(today).split(" ")[0]} · ${time(alert.at)}`}</p>
                </div>
                <Chip className="bg-white/12 text-white">{items.length} renovaciones</Chip>
            </header>

            <div className="mt-6">
                <p className="text-[13px] font-medium text-white/70">Se cobrarán en total</p>
                <motion.p
                    className={`${AMOUNT} mt-1 origin-left leading-none`}
                    initial={{ scale: 0.85, opacity: 0 }}
                    animate={{ scale: 1, opacity: 1 }}
                    transition={{ delay: 0.85, type: "spring", stiffness: 420, damping: 20, opacity: { delay: 0.85, duration: 0.2 } }}
                >
                    {formatMoney(mxn || usd)}
                    <span className="ml-1.5 text-[15px] font-medium tracking-normal text-white/60">{mxn ? "MXN" : "USD"}</span>
                </motion.p>
                {mxn > 0 && usd > 0 && <p className="mt-1 text-[12px] text-white/60">y {formatMoney(usd)} USD</p>}
            </div>

            <ul className="mt-4">
                {shown.map((sub, i) => (
                    <motion.li
                        key={sub.id}
                        className="flex items-center gap-3 border-t border-white/8 py-2.5"
                        initial={{ opacity: 0, x: -16 }}
                        animate={{ opacity: 1, x: 0 }}
                        transition={{ delay: 0.35 + i * 0.14, duration: 0.35, ease: "easeOut" }}
                    >
                        <span className="flex size-8 shrink-0 items-center justify-center rounded-[10px] text-white" style={{ background: sub.color }}>
                            {createElement(iconOf(sub.icon), { className: "size-4", strokeWidth: 2.3 })}
                        </span>
                        <div className="min-w-0 flex-1 leading-tight">
                            <p className="truncate text-[14px] font-semibold">{sub.name}</p>
                            <p className="text-[12px] text-white/55">{sub.nextCharge === today ? "Hoy" : shortDate(sub.nextCharge)}</p>
                        </div>
                        <span className="text-[14px] font-semibold tabular-nums">{formatMoney(sub.amount, sub.currency)}</span>
                    </motion.li>
                ))}
            </ul>
            {items.length > MAX_ROWS && <p className="border-t border-white/8 pt-2.5 text-[12px] text-white/55">y {items.length - MAX_ROWS} más</p>}
        </>
    );
}

// --- Recordar mañana ------------------------------------------------------------------------------

/** La píldora que queda arriba cuando la tarjeta se recoge */
export function SnoozePill({ alert }: { alert: SubscriptionAlert }) {
    return (
        <motion.div
            className="absolute left-1/2 top-6 flex w-max max-w-[300px] -translate-x-1/2 items-center gap-2.5 rounded-full py-2 pl-2 pr-4 text-white ring-1 ring-white/10 select-none"
            style={{ background: "rgba(24,24,29,.92)", boxShadow: "0 14px 34px -14px rgba(0,0,0,.6)" }}
            initial={{ opacity: 0, scale: 0.6, y: -6 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.9, transition: { duration: 0.2 } }}
            transition={{ delay: 0.55, type: "spring", stiffness: 420, damping: 24, opacity: { delay: 0.55, duration: 0.2 } }}
        >
            <span className="flex size-7 shrink-0 items-center justify-center rounded-full" style={{ background: alert.sub.color }}>
                <BellRing className="size-3.5" strokeWidth={2.4} />
            </span>
            <div className="min-w-0 leading-tight">
                <p className="truncate text-[13px] font-semibold">Te lo recuerdo de nuevo</p>
                <p className="truncate text-[11px] text-white/60">{joinDot(alert.sub.name, alert.snoozeLabel ?? "Mañana")}</p>
            </div>
        </motion.div>
    );
}
