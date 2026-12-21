import { useEffect, useState, type ReactNode } from "react";
import { animate, motion, useMotionValue, useReducedMotion, useTransform, type Transition } from "motion/react";
import { formatAmount, type MovementKind } from "@/lib/bank-movements";
import { AMBER, GREEN, ROSE } from "./card-motion";

// Una animación propia para cada tipo de movimiento, para reconocerlo de reojo sin leer:
//
//   purchase      el monto se "imprime" de izquierda a derecha; del icono salen ondas de pago sin contacto
//   verify        un escáner ámbar pasa por el monto y la tarjeta late en ámbar
//   declined      el monto niega con la cabeza y se tacha
//   received      cuenta de 0 al monto, se pone verde y suben chispas
//   sent          el monto sale disparado hacia la derecha y la flecha se va
//   charge        alarma: la tarjeta entra de golpe, late en rosa, el monto palpita y el icono suena como campana
//   withdrawal    el billete sale de la ranura del cajero
//   refund        los dígitos giran como un marcador y el icono da vuelta hacia atrás
//   card-payment  se dibuja la palomita de "pagado"
//   yield         una gráfica sube detrás del monto
//   card-expired  la tarjeta se rompe (BrokenCard, en BankCard.tsx)
//
// Con "Efectos de animación" desactivado en Windows, motion no mueve ni escala (MotionConfig en
// main.tsx): quedan los cambios de opacidad y de color, que no marean.

export const AMOUNT = "text-[46px] font-semibold tracking-tight tabular-nums";
const ROW = "mt-1.5 flex items-baseline gap-2 leading-none";

interface AmountProps {
    kind: MovementKind;
    amount: number;
    sign: string;
    currency: ReactNode;
}

/** El monto con la animación de su tipo */
export function AnimatedAmount(props: AmountProps) {
    switch (props.kind) {
        case "received":
            return <CountUp {...props} />;
        case "purchase":
            return <PrintIn {...props} />;
        case "verify":
            return <Scan {...props} />;
        case "declined":
            return <ShakeAndStrike {...props} />;
        case "sent":
            return <Launch {...props} />;
        case "charge":
            return <Heartbeat {...props} />;
        case "withdrawal":
            return <FromSlot {...props} />;
        case "refund":
            return <Flip {...props} />;
        case "card-payment":
            return <Paid {...props} />;
        case "yield":
            return <Growth {...props} />;
        default:
            return (
                <p className={ROW}>
                    <span className={AMOUNT}>
                        {props.sign}
                        {formatAmount(props.amount)}
                    </span>
                    {props.currency}
                </p>
            );
    }
}

const text = ({ sign, amount }: AmountProps) => sign + formatAmount(amount);

/** Compra: se revela de izquierda a derecha, como un ticket que sale de la terminal */
function PrintIn(props: AmountProps) {
    return (
        <p className={ROW}>
            <motion.span
                className={AMOUNT}
                initial={{ clipPath: "inset(0% 100% 0% 0%)" }}
                animate={{ clipPath: "inset(0% 0% 0% 0%)" }}
                transition={{ delay: 0.3, duration: 0.65, ease: [0.22, 1, 0.36, 1] }}
            >
                {text(props)}
            </motion.span>
            {props.currency}
        </p>
    );
}

/** Confirmar: un escáner ámbar pasa dos veces sobre el monto */
function Scan(props: AmountProps) {
    return (
        <p className={ROW}>
            <span className="relative">
                <span className={AMOUNT}>{text(props)}</span>
                <motion.span
                    aria-hidden
                    className="absolute inset-y-1 w-[3px] rounded-full"
                    style={{ background: `rgb(${AMBER})`, boxShadow: `0 0 14px 4px rgba(${AMBER},0.55), -26px 0 22px -6px rgba(${AMBER},0.25)` }}
                    initial={{ left: "-4%", opacity: 0 }}
                    animate={{ left: ["-4%", "102%"], opacity: [0, 1, 1, 0] }}
                    transition={{ delay: 0.35, duration: 1.1, ease: "easeInOut", repeat: 2, repeatDelay: 0.5 }}
                />
            </span>
            {props.currency}
        </p>
    );
}

/** Rechazada: niega con la cabeza y una raya la tacha de izquierda a derecha */
function ShakeAndStrike(props: AmountProps) {
    return (
        <p className={ROW}>
            <motion.span
                className={`${AMOUNT} relative`}
                initial={{ x: 0, color: "#ffffff" }}
                animate={{ x: [0, -11, 10, -7, 5, -2, 0], color: "rgba(255,255,255,0.6)" }}
                transition={{ x: { delay: 0.3, duration: 0.55, ease: "easeOut" }, color: { delay: 0.9, duration: 0.3 } }}
            >
                {text(props)}
                <motion.span
                    aria-hidden
                    className="absolute inset-x-[-4px] top-[52%] h-[3px] origin-left rounded-full bg-white"
                    initial={{ scaleX: 0 }}
                    animate={{ scaleX: 1 }}
                    transition={{ delay: 0.85, duration: 0.35, ease: [0.65, 0, 0.35, 1] }}
                />
            </motion.span>
            {props.currency}
        </p>
    );
}

/** Recibida: de 0 al monto, en verde al llegar y unas chispas que suben */
function CountUp(props: AmountProps) {
    const { amount, sign, currency } = props;
    const reduce = useReducedMotion() ?? false;
    const value = useMotionValue(reduce ? amount : 0);
    const shown = useTransform(value, (v) => sign + formatAmount(v));
    const [done, setDone] = useState(reduce);

    useEffect(() => {
        if (reduce) return;
        const controls = animate(value, amount, { delay: 0.3, duration: 1.5, ease: [0.5, 1, 0.89, 1], onComplete: () => setDone(true) });
        return () => controls.stop();
    }, [amount, reduce, value]);

    return (
        <p className={ROW}>
            <motion.span
                className={`${AMOUNT} relative grid origin-left`}
                initial={false}
                animate={done ? { color: GREEN, textShadow: "0 0 26px rgba(110,231,183,0.55)", scale: [1, 1.06, 1] } : { color: "#ffffff", textShadow: "0 0 0px rgba(110,231,183,0)" }}
                transition={{ duration: 0.5, ease: "easeOut" }}
            >
                {/* El monto final, invisible, reserva el ancho: «MXN» no se mueve mientras cuenta */}
                <span className="invisible col-start-1 row-start-1" aria-hidden>
                    {text(props)}
                </span>
                <motion.span className="col-start-1 row-start-1">{shown}</motion.span>
                {done && !reduce && <Sparks />}
            </motion.span>
            {currency}
        </p>
    );
}

const SPARKS = [
    { x: "8%", d: 0, s: 5 },
    { x: "26%", d: 0.12, s: 4 },
    { x: "45%", d: 0.04, s: 6 },
    { x: "63%", d: 0.18, s: 4 },
    { x: "80%", d: 0.08, s: 5 },
    { x: "94%", d: 0.22, s: 3 },
];

function Sparks() {
    return (
        <span aria-hidden className="pointer-events-none absolute inset-0">
            {SPARKS.map((p, i) => (
                <motion.span
                    key={i}
                    className="absolute bottom-1/3 rounded-full"
                    style={{ left: p.x, width: p.s, height: p.s, background: GREEN, boxShadow: `0 0 8px ${GREEN}` }}
                    initial={{ y: 0, opacity: 0, scale: 0.6 }}
                    animate={{ y: -46 - i * 4, opacity: [0, 1, 0], scale: [0.6, 1, 0.4] }}
                    transition={{ delay: p.d, duration: 0.9, ease: "easeOut" }}
                />
            ))}
        </span>
    );
}

/** Enviada: entra disparada desde la izquierda con estela */
function Launch(props: AmountProps) {
    return (
        <p className={ROW}>
            <motion.span
                className={AMOUNT}
                initial={{ x: -60, opacity: 0, skewX: -12 }}
                animate={{ x: 0, opacity: 1, skewX: 0 }}
                transition={{ delay: 0.25, type: "spring", stiffness: 420, damping: 24, opacity: { delay: 0.25, duration: 0.2 } }}
                style={{ textShadow: "-18px 0 14px rgba(255,255,255,0.12)" }}
            >
                {text(props)}
            </motion.span>
            {props.currency}
        </p>
    );
}

/** Cargo (suscripción): el monto palpita dos veces con brillo rosa, como alarma */
function Heartbeat(props: AmountProps) {
    const glow = (a: number) => `0 0 ${Math.round(a * 30)}px rgba(${ROSE},${a})`;
    const beat: Transition = { delay: 0.45, duration: 0.9, ease: "easeInOut", times: [0, 0.18, 0.4, 0.58, 1], repeat: 2, repeatDelay: 0.7 };
    // Late la fila entera (monto y moneda) para que «MXN» no quede encimado
    return (
        <motion.p className={`${ROW} origin-left`} animate={{ scale: [1, 1.08, 1, 1.05, 1] }} transition={beat}>
            <motion.span className={AMOUNT} initial={{ textShadow: glow(0) }} animate={{ textShadow: [glow(0), glow(0.85), glow(0.2), glow(0.7), glow(0.35)] }} transition={beat}>
                {text(props)}
            </motion.span>
            {props.currency}
        </motion.p>
    );
}

/** Retiro: se abre la ranura del cajero y el billete baja por ella */
function FromSlot(props: AmountProps) {
    return (
        <div className="mt-1.5">
            <motion.div
                aria-hidden
                className="h-[5px] origin-center rounded-full bg-black/30 shadow-[inset_0_1px_2px_rgba(0,0,0,0.5)]"
                initial={{ scaleX: 0 }}
                animate={{ scaleX: 1 }}
                transition={{ delay: 0.2, duration: 0.3, ease: "easeOut" }}
            />
            <div className="overflow-hidden pt-1">
                <motion.p
                    className="flex items-baseline gap-2 leading-none"
                    initial={{ y: "-105%" }}
                    animate={{ y: 0 }}
                    transition={{ delay: 0.5, duration: 0.7, ease: [0.16, 1, 0.3, 1] }}
                >
                    <span className={AMOUNT}>{text(props)}</span>
                    {props.currency}
                </motion.p>
            </div>
        </div>
    );
}

/** Reembolso: cada dígito gira como un marcador de aeropuerto y queda en verde */
function Flip(props: AmountProps) {
    const chars = [...text(props)];
    return (
        <p className={ROW}>
            <span className={`${AMOUNT} inline-flex`} style={{ perspective: 400 }}>
                {chars.map((c, i) => (
                    <motion.span
                        key={i}
                        className="inline-block"
                        style={{ transformOrigin: "50% 60%", backfaceVisibility: "hidden" }}
                        initial={{ rotateX: -90, opacity: 0, color: "#ffffff" }}
                        animate={{ rotateX: 0, opacity: 1, color: GREEN }}
                        transition={{
                            delay: 0.3 + i * 0.055,
                            rotateX: { delay: 0.3 + i * 0.055, type: "spring", stiffness: 300, damping: 16 },
                            color: { delay: 0.5 + chars.length * 0.055, duration: 0.4 },
                        }}
                    >
                        {c === " " ? "\u00a0" : c}
                    </motion.span>
                ))}
            </span>
            {props.currency}
        </p>
    );
}

/** Pago de tarjeta: aparece el monto y al lado se dibuja la palomita de "pagado" */
function Paid(props: AmountProps) {
    return (
        <p className={`${ROW} items-center`}>
            <motion.span className={AMOUNT} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.25, duration: 0.4 }}>
                {text(props)}
            </motion.span>
            {props.currency}
            <svg viewBox="0 0 32 32" className="ml-1 size-8 shrink-0 self-center" aria-label="Pagado">
                <motion.circle
                    cx="16"
                    cy="16"
                    r="13"
                    fill="none"
                    stroke={GREEN}
                    strokeWidth="2.5"
                    strokeLinecap="round"
                    style={{ rotate: -90, transformOrigin: "50% 50%" }}
                    initial={{ pathLength: 0, opacity: 0 }}
                    animate={{ pathLength: 1, opacity: 1 }}
                    transition={{ delay: 0.7, duration: 0.6, ease: "easeInOut", opacity: { delay: 0.7, duration: 0.1 } }}
                />
                <motion.path
                    d="M10 16.5l4 4 8-9"
                    fill="none"
                    stroke={GREEN}
                    strokeWidth="3"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    initial={{ pathLength: 0, opacity: 0 }}
                    animate={{ pathLength: 1, opacity: 1 }}
                    transition={{ delay: 1.25, duration: 0.35, ease: "easeOut" }}
                />
            </svg>
        </p>
    );
}

/** Rendimiento: el monto sube y debajo se dibuja una gráfica que crece */
function Growth(props: AmountProps) {
    return (
        <div className="mt-1.5">
            <motion.p
                className="flex items-baseline gap-2 leading-none"
                initial={{ y: 22, opacity: 0, color: "#ffffff" }}
                animate={{ y: 0, opacity: 1, color: GREEN }}
                transition={{ y: { delay: 0.3, type: "spring", stiffness: 200, damping: 20 }, opacity: { delay: 0.3, duration: 0.3 }, color: { delay: 1.3, duration: 0.5 } }}
            >
                <span className={AMOUNT}>{text(props)}</span>
                {props.currency}
            </motion.p>
            <svg aria-hidden viewBox="0 0 340 30" preserveAspectRatio="none" className="mt-2 h-[30px] w-full overflow-visible">
                <defs>
                    <linearGradient id="yield-fill" x1="0" x2="0" y1="0" y2="1">
                        <stop offset="0%" stopColor={GREEN} stopOpacity="0.3" />
                        <stop offset="100%" stopColor={GREEN} stopOpacity="0" />
                    </linearGradient>
                </defs>
                <motion.path
                    d="M0 27 L47.6 24 L91.8 25.5 L139.4 18 L187 20 L238 11 L285.6 9 L340 2 L340 30 L0 30 Z"
                    fill="url(#yield-fill)"
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    transition={{ delay: 1.2, duration: 0.5 }}
                />
                <motion.path
                    d="M0 27 L47.6 24 L91.8 25.5 L139.4 18 L187 20 L238 11 L285.6 9 L340 2"
                    fill="none"
                    stroke={GREEN}
                    strokeWidth="2.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    initial={{ pathLength: 0, opacity: 0 }}
                    animate={{ pathLength: 1, opacity: 1 }}
                    transition={{ delay: 0.45, duration: 1.1, ease: "easeInOut", opacity: { delay: 0.45, duration: 0.1 } }}
                />
            </svg>
        </div>
    );
}

// ─── El icono de con quién fue ──────────────────────────────────────────────────────────────────

/** Envuelve el icono del comercio o la persona con el gesto de su tipo */
export function IconMotion({ kind, children }: { kind: MovementKind; children: ReactNode }) {
    const base = "relative flex size-10 shrink-0 items-center justify-center rounded-full bg-white/18";
    switch (kind) {
        case "purchase":
            // Ondas de pago sin contacto
            return (
                <span className={base}>
                    {[0, 0.35].map((delay) => (
                        <motion.span
                            key={delay}
                            aria-hidden
                            className="absolute inset-0 rounded-full ring-2 ring-white/70"
                            initial={{ scale: 1, opacity: 0 }}
                            animate={{ scale: 1.9, opacity: [0, 0.8, 0] }}
                            transition={{ delay: 0.5 + delay, duration: 1, ease: "easeOut", repeat: 1, repeatDelay: 0.6 }}
                        />
                    ))}
                    {children}
                </span>
            );
        case "charge":
            // Suena como campana
            return (
                <motion.span
                    className={base}
                    style={{ transformOrigin: "50% 15%" }}
                    animate={{ rotate: [0, -20, 17, -13, 9, -5, 0] }}
                    transition={{ delay: 0.5, duration: 0.8, ease: "easeInOut", repeat: 2, repeatDelay: 0.8 }}
                >
                    {children}
                </motion.span>
            );
        case "sent":
        case "received": {
            // La flecha sale por un lado y vuelve por el otro
            const out = kind === "sent" ? 16 : -16;
            return (
                <span className={`${base} overflow-hidden`}>
                    <motion.span
                        className="flex"
                        animate={{ x: [0, out, -out, 0], y: [0, -out, out, 0], opacity: [1, 0, 0, 1] }}
                        transition={{ delay: 0.5, duration: 0.7, times: [0, 0.45, 0.46, 1], ease: "easeInOut" }}
                    >
                        {children}
                    </motion.span>
                </span>
            );
        }
        case "refund":
            return (
                <motion.span className={base} animate={{ rotate: [0, -360] }} transition={{ delay: 0.4, duration: 0.9, ease: [0.65, 0, 0.35, 1] }}>
                    {children}
                </motion.span>
            );
        case "verify":
            return (
                <motion.span
                    className={base}
                    animate={{ rotate: [0, -12, 12, -8, 8, 0], scale: [1, 1.1, 1.1, 1.05, 1.05, 1] }}
                    transition={{ delay: 0.5, duration: 0.7, repeat: 2, repeatDelay: 1 }}
                >
                    {children}
                </motion.span>
            );
        default:
            return <span className={base}>{children}</span>;
    }
}

// ─── Alrededor de la tarjeta ────────────────────────────────────────────────────────────────────

/** Un aro que sale de la tarjeta, como sonar (cargos y compras por confirmar) */
export function Halo({ kind }: { kind: MovementKind }) {
    const rgb = kind === "charge" ? ROSE : kind === "verify" ? AMBER : null;
    if (!rgb) return null;
    return (
        <>
            {[0, 0.45].map((offset) => (
                <motion.div
                    key={offset}
                    aria-hidden
                    className="pointer-events-none absolute inset-0 rounded-[30px]"
                    style={{ boxShadow: `0 0 0 2px rgba(${rgb},0.9), 0 0 24px rgba(${rgb},0.45)` }}
                    initial={{ scale: 1, opacity: 0 }}
                    animate={{ scale: [1, 1.09], opacity: [0.9, 0] }}
                    transition={{ delay: 0.4 + offset, duration: 1.1, ease: "easeOut", repeat: 2, repeatDelay: 0.6 }}
                />
            ))}
        </>
    );
}
