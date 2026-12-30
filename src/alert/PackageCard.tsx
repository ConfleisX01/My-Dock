import { createElement, useCallback, useState, type CSSProperties, type ReactNode } from "react";
import { BellRing, Clock3, House, Info, KeyRound, MapPin, Package, ShoppingBag, TriangleAlert, Truck, X, type LucideIcon } from "lucide-react";
import { motion, useReducedMotion } from "motion/react";
import { productIcon } from "@/lib/package-icons";
import { arrivalText } from "@/lib/package-email";
import { PACKAGE_TONES, dayChip, isActive, pillName, shortName, statusText, toneOf, type PackageAlert, type PackageCardData } from "@/lib/packages";
import { formatTime, isoDate, shortDate } from "@/lib/subscriptions";
import { CameraView } from "./CameraView";
import { DeliveryMap } from "./DeliveryMap";

// Las tarjetas de tus paquetes, en la ventana del centro (AlertApp), con el cuerpo de las del banco
// y las suscripciones. El color va por el estado, no por la tienda (diseño: artefacto «Tarjetas de
// paquetería»):
//   transit   en camino (azul): en qué paso va y cuándo llega; la barra se llena al entrar
//   today     llega hoy (naranja): el horario en grande; cae de golpe con un halo
//   near      ya está cerca (morado): las paradas que faltan; el camión avanza (y «está en tu puerta»).
//             Con la cámara de la entrada (CameraView): debajo de la ruta y, en tu puerta, grande arriba.
//             Con el mapa del repartidor (DeliveryMap, de Mercado Libre): arriba, y la cámara en chico
//             junto al producto
//   delivered entregado (verde): quién lo recibió; la palomita se dibuja
//   problem   no se pudo entregar, retraso, cancelación (rojo): se sacude; con «Ver detalles»
//   summary   varios a la vez (oscura): una fila por paquete
// Las que tienen día de llegada se guardan en el dock al terminar: se recogen hacia arriba en una
// píldora con el producto y el día (PackagePill)

export type PackageCardAction = "details" | "snooze" | "dismiss";

const fade = { opacity: { duration: 0.2, ease: "easeOut" } } as const;
const time = (ms: number) => new Date(ms).toLocaleTimeString("es-MX", { hour: "numeric", minute: "2-digit" });
const joinDot = (...parts: (string | null | undefined | false)[]) => parts.filter(Boolean).join(" · ");
const capitalize = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
const guide = (pkg: PackageCardData) => (pkg.tracking ? `guía •${pkg.tracking}` : null);
const shipper = (pkg: PackageCardData) => pkg.carrier ?? `Envío de ${pkg.storeName}`;

type Tone = (typeof PACKAGE_TONES)[keyof typeof PACKAGE_TONES];

function surface(tone: Tone | null): CSSProperties {
    if (!tone) {
        return {
            background: "radial-gradient(120% 85% at 100% 0%, rgba(255,255,255,.10), transparent 55%), linear-gradient(150deg, #26262e 0%, #18181d 55%, #101014 100%)",
            boxShadow: "0 34px 90px -30px rgba(0,0,0,.9), inset 0 0 0 1px rgba(255,255,255,.12), inset 0 1px 0 rgba(255,255,255,.14)",
        };
    }
    return {
        background: [
            "radial-gradient(120% 85% at 100% 0%, rgba(255,255,255,.24), transparent 55%)",
            "radial-gradient(90% 70% at 0% 100%, rgba(0,0,0,.22), transparent 60%)",
            `linear-gradient(150deg, ${tone.light} 0%, ${tone.color} 48%, ${tone.dark} 100%)`,
        ].join(", "),
        boxShadow: `0 34px 90px -24px ${tone.color}d9, 0 14px 34px -14px rgba(0,0,0,.55), inset 0 0 0 1px rgba(255,255,255,.15), inset 0 1px 0 rgba(255,255,255,.25)`,
    };
}

export function PackageCard({ alert, tucked, onAction }: { alert: PackageAlert; tucked: boolean; onAction: (action: PackageCardAction) => void }) {
    const { variant } = alert;
    const today = isoDate(new Date(alert.at));
    const tone = variant === "summary" ? null : PACKAGE_TONES[variant];
    // «Llega hoy» cae de golpe; lo demás sube suave, como la tarjeta del banco
    const enter = variant === "today"
        ? { initial: { opacity: 0, scale: 1.14, y: 0 }, transition: { type: "spring", stiffness: 520, damping: 17, ...fade } as const }
        : { initial: { opacity: 0, scale: 0.92, y: 18 }, transition: { type: "spring", stiffness: 360, damping: 30, ...fade } as const };

    return (
        <motion.div
            initial={enter.initial}
            // Guardar en el dock (o «Recordar mañana»): se recoge hacia arriba, hacia la píldora
            animate={tucked ? { opacity: 0, scale: 0.2, y: -140 } : { opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: -10, transition: { duration: 0.25, ease: "easeIn" } }}
            transition={tucked ? { duration: 0.75, ease: [0.55, 0, 0.75, 0.2] } : enter.transition}
            className="relative"
            role="alert"
        >
            {variant === "today" && <Halo />}
            <motion.div
                className="relative w-[380px] overflow-hidden rounded-[30px] p-5 text-white select-none"
                style={surface(tone)}
                // El problema niega con la cabeza al llegar
                animate={variant === "problem" ? { x: [0, -8, 8, -5, 5, 0] } : undefined}
                transition={{ delay: 0.5, duration: 0.5, ease: "easeInOut" }}
            >
                {variant === "summary" && <Summary alert={alert} today={today} />}
                {variant === "transit" && <Transit alert={alert} today={today} tone={tone!} />}
                {variant === "today" && <Today alert={alert} tone={tone!} />}
                {variant === "near" && <Near alert={alert} tone={tone!} tucked={tucked} onAction={onAction} />}
                {variant === "delivered" && <Delivered alert={alert} tone={tone!} />}
                {variant === "problem" && <Problem alert={alert} today={today} tone={tone!} onAction={onAction} />}

                {/* Cuánto le queda en pantalla (la de «en tu puerta» se queda) */}
                {!alert.sticky && (
                    <div className="absolute inset-x-0 bottom-0 h-[3px] bg-white/12">
                        <motion.div
                            className="h-full origin-left bg-white/70"
                            initial={{ scaleX: 1 }}
                            animate={{ scaleX: 0 }}
                            transition={{ duration: alert.durationMs / 1000, ease: "linear" }}
                        />
                    </div>
                )}
            </motion.div>
        </motion.div>
    );
}

// --- Piezas comunes -------------------------------------------------------------------------------

function Tile({ icon, color, children }: { icon?: LucideIcon; color: string; children?: ReactNode }) {
    return (
        <span className="flex size-10 shrink-0 items-center justify-center rounded-[13px] bg-white" style={{ color }}>
            {children ?? (icon && createElement(icon, { className: "size-5", strokeWidth: 2.2 }))}
        </span>
    );
}

function Chip({ children, className = "bg-white/20" }: { children: ReactNode; className?: string }) {
    return <span className={`shrink-0 whitespace-nowrap rounded-full px-2.5 py-1 text-[11px] font-semibold ${className}`}>{children}</span>;
}

/** Cerrar la tarjeta (en la del mapa: la cámara va en chico y su botón no cabría; en la de «en tu puerta» sin cámara: no se va sola) */
function CloseButton({ onClose }: { onClose: () => void }) {
    return (
        <button
            type="button"
            data-interactive
            onClick={onClose}
            aria-label="Cerrar la tarjeta"
            className="flex size-8 shrink-0 items-center justify-center rounded-full bg-white/18 text-white ring-1 ring-white/20 transition-[background-color,transform] hover:bg-white/28 active:scale-95"
        >
            <X className="size-4" strokeWidth={2.4} />
        </button>
    );
}

function Header({ alert, title, subtitle, tile, chip }: { alert: PackageAlert; title: string; subtitle: string; tile: ReactNode; chip: ReactNode }) {
    return (
        <header className="flex items-center gap-3">
            {tile}
            <div className="min-w-0 flex-1 leading-tight">
                <p className="truncate text-[15px] font-semibold">{title}</p>
                <p className="truncate text-[12px] text-white/78">{alert.test ? "Prueba · no es real" : subtitle}</p>
            </div>
            {chip}
        </header>
    );
}

/** La fila de abajo: la paquetería, el producto o dónde quedó */
function Detail({ icon, title, subtitle, className = "mt-5" }: { icon: LucideIcon; title: string; subtitle?: string; className?: string }) {
    return (
        <div className={`${className} flex items-center gap-3 rounded-[18px] bg-white/12 p-3 ring-1 ring-white/10`}>
            <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-white/16">{createElement(icon, { className: "size-5", strokeWidth: 2.2 })}</span>
            <div className="min-w-0 leading-[1.3]">
                <p className="truncate text-[15px] font-semibold">{title}</p>
                {subtitle && <p className="mt-0.5 truncate text-[12px] text-white/78">{subtitle}</p>}
            </div>
        </div>
    );
}

function Lead({ label, children }: { label: string; children: ReactNode }) {
    return (
        <div className="mt-[22px]">
            <p className="text-[13px] font-medium text-white/82">{label}</p>
            {children}
        </div>
    );
}

function Product({ name }: { name: string | null }) {
    return <p className="mt-1.5 line-clamp-2 text-[28px] font-semibold leading-[1.08] tracking-[-0.02em]">{shortName(name, 44)}</p>;
}

/** La palabra clave para recibirlo (Mercado Libre la manda por WhatsApp): hay que dársela al repartidor */
function DeliveryKey({ word, tone }: { word: string; tone: Tone }) {
    return (
        <motion.div
            className="mt-3 flex items-center gap-3 rounded-[18px] bg-white px-3 py-2.5"
            style={{ color: tone.dark }}
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.6, duration: 0.3, ease: "easeOut" }}
        >
            <span className="flex size-9 shrink-0 items-center justify-center rounded-xl" style={{ background: `${tone.soft}59`, color: tone.color }}>
                <KeyRound className="size-5" strokeWidth={2.2} />
            </span>
            <div className="min-w-0 flex-1 leading-tight">
                <p className="text-[13px] font-semibold">Clave para recibirlo</p>
                <p className="mt-0.5 truncate text-[11px] opacity-70">Dásela al repartidor en persona</p>
            </div>
            <span className="shrink-0 text-[24px] font-bold tracking-[0.12em]">{word}</span>
        </motion.div>
    );
}

// --- A · En camino: la barra de cuatro pasos ----------------------------------------------------------

const STEPS = ["Preparado", "Enviado", "En reparto", "Entregado"];

function Transit({ alert, today, tone }: { alert: PackageAlert; today: string; tone: Tone }) {
    const { pkg } = alert;
    const step = pkg.status === "ordered" ? 0 : 1;
    const when = arrivalText(pkg.eta, pkg.etaFrom, today);
    return (
        <>
            <Header
                alert={alert}
                title={pkg.storeName}
                subtitle={`${step === 0 ? "Compra confirmada" : "Envío actualizado"} · ${time(pkg.updatedAt)}`}
                tile={<Tile icon={Package} color={tone.color} />}
                chip={dayChip(pkg.eta, today) && <Chip>{dayChip(pkg.eta, today)}</Chip>}
            />
            <Lead label={step === 0 ? "Ya están preparando tu compra" : "Tu paquete va en camino"}>
                <Product name={pkg.product} />
            </Lead>
            <div className="mt-[18px] flex flex-col gap-2">
                <div className="grid grid-cols-4 gap-1.5">
                    {STEPS.map((label, i) => (
                        <div key={label} className="h-1.5 overflow-hidden rounded-full bg-white/22">
                            {i <= step && (
                                <motion.div
                                    className="h-full origin-left rounded-full bg-white"
                                    // Ya quieta, se llena el paso en el que va
                                    initial={i === step ? { scaleX: 0 } : false}
                                    animate={{ scaleX: 1 }}
                                    transition={{ delay: 0.55, duration: 0.45, ease: "easeOut" }}
                                />
                            )}
                        </div>
                    ))}
                </div>
                <div className="grid grid-cols-4 gap-1.5">
                    {STEPS.map((label, i) => (
                        <span key={label} className={`text-[11px] ${i === step ? "font-semibold text-white" : i < step ? "font-medium text-white" : "font-medium text-white/70"}`}>
                            {label}
                        </span>
                    ))}
                </div>
            </div>
            <Detail icon={Truck} title={shipper(pkg)} subtitle={joinDot(when ? capitalize(when) : "Sin fecha de entrega todavía", guide(pkg))} className="mt-[18px]" />
        </>
    );
}

// --- B · Llega hoy: el horario en grande ---------------------------------------------------------------

/** Un halo naranja que late tres veces alrededor de la tarjeta */
function Halo() {
    return (
        <motion.span
            aria-hidden="true"
            className="pointer-events-none absolute -inset-1.5 rounded-[36px]"
            style={{ boxShadow: "0 0 0 3px #f97316" }}
            initial={{ opacity: 0, scale: 1 }}
            animate={{ opacity: [0.9, 0], scale: [1, 1.09] }}
            transition={{ duration: 1.1, delay: 0.3, repeat: 2, ease: "easeOut" }}
        />
    );
}

/** «2:00 p.m.» → «2:00» y «p.m.» */
function splitTime(iso: string) {
    const text = formatTime(iso);
    const m = text.match(/^(\d{1,2}:\d{2})\s*(.*)$/);
    return m ? { time: m[1], meridiem: m[2] } : { time: text, meridiem: "" };
}

function WindowTime({ from, to }: { from: string | null; to: string }) {
    const a = from ? splitTime(from) : null;
    const b = splitTime(to);
    const same = !a || a.meridiem === b.meridiem;
    return (
        <p className="mt-1.5 flex flex-wrap items-baseline gap-x-2 gap-y-1 leading-[1.05]">
            <span className={`${same ? "text-[44px]" : "text-[34px]"} font-semibold tracking-[-0.02em] tabular-nums`}>
                {a ? (same ? `${a.time} – ${b.time}` : `${a.time} ${a.meridiem} – ${b.time}`) : b.time}
            </span>
            {b.meridiem && <span className="text-[15px] font-medium text-white/75">{b.meridiem}</span>}
        </p>
    );
}

function Today({ alert, tone }: { alert: PackageAlert; tone: Tone }) {
    const { pkg } = alert;
    const items = pkg.items && pkg.items > 1 ? `${pkg.items} artículos` : "1 paquete";
    let lead: ReactNode;
    let detail: ReactNode;
    if (pkg.pickup) {
        lead = <Lead label="Ya puedes recogerlo"><Product name={pkg.product} /></Lead>;
        detail = <Detail icon={MapPin} title={pkg.pickup} subtitle={joinDot(shipper(pkg), guide(pkg))} />;
    } else if (pkg.window) {
        lead = <Lead label={pkg.window.from ? "Entrega estimada" : "Llega antes de las"}><WindowTime from={pkg.window.from} to={pkg.window.to} /></Lead>;
        detail = <Detail icon={productIcon(pkg.product)} title={shortName(pkg.product, 34)} subtitle={joinDot(items, pkg.carrier ?? pkg.storeName)} />;
    } else {
        lead = <Lead label="Llega hoy"><Product name={pkg.product} /></Lead>;
        detail = <Detail icon={Truck} title={shipper(pkg)} subtitle={joinDot(items, guide(pkg))} />;
    }
    return (
        <>
            <Header
                alert={alert}
                title={pkg.storeName}
                subtitle={`${pkg.pickup ? "Listo para recoger" : "Llega hoy"} · ${time(pkg.status === "out" ? pkg.updatedAt : alert.at)}`}
                tile={<Tile icon={Package} color={tone.color} />}
                chip={<Chip>Hoy</Chip>}
            />
            {lead}
            {detail}
            {pkg.deliveryKey && !pkg.pickup ? (
                <DeliveryKey word={pkg.deliveryKey} tone={tone} />
            ) : (
                pkg.attended && !pkg.pickup && (
                    <p className="mt-3.5 flex items-center gap-2 text-[13px] font-medium text-white/90">
                        <House className="size-4 shrink-0" strokeWidth={2.2} />
                        Alguien tiene que estar para recibirlo
                    </p>
                )
            )}
        </>
    );
}

// --- C · Ya está cerca: el camión sobre la ruta -----------------------------------------------------------

const DOTS = [20, 40, 60, 80];
/** Con 3 paradas, entre la primera y la segunda; con 2, a la mitad… */
const truckAt = (stops: number) => (stops <= 0 ? 90 : 90 - Math.min(stops, 4) * 20);
const DRIVE = { delay: 0.5, duration: 2.4, ease: [0.65, 0, 0.35, 1] } as const;

const big = "text-[46px] font-semibold tracking-[-0.02em] tabular-nums";

/** Si el aviso anterior decía otras paradas, el número viejo sube y el nuevo entra desde abajo */
function StopCount({ stops, previous }: { stops: number; previous?: number }) {
    if (previous === undefined || previous === stops) return <span className={big}>{stops}</span>;
    const roll = { duration: 1.4, delay: 0.3, times: [0, 0.55, 1], ease: "easeInOut" as const };
    return (
        <span className={`${big} relative inline-flex h-[50px] overflow-hidden leading-[50px]`}>
            <motion.span className="absolute left-0 top-0" initial={{ y: "0%", opacity: 1 }} animate={{ y: ["0%", "0%", "-100%"], opacity: [1, 1, 0] }} transition={roll}>
                {previous}
            </motion.span>
            <motion.span className="inline-block" initial={{ y: "100%", opacity: 0 }} animate={{ y: ["100%", "100%", "0%"], opacity: [0, 0, 1] }} transition={roll}>
                {stops}
            </motion.span>
        </span>
    );
}

function Route({ stops, color, arrived = false }: { stops: number; color: string; arrived?: boolean }) {
    const reduce = useReducedMotion();
    const at = arrived ? 93 : truckAt(stops);
    const from = reduce ? at : 4;
    let pending = 0;
    return (
        <div className="relative mt-5 h-10" aria-hidden="true">
            <div className="absolute left-0 right-3.5 top-1/2 -mt-0.5 h-1 rounded-full bg-white/22" />
            <motion.div className="absolute left-0 top-1/2 -mt-0.5 h-1 rounded-full bg-white" initial={{ width: `${from}%` }} animate={{ width: `${at}%` }} transition={DRIVE} />
            {DOTS.map((x) => {
                const passed = x < at;
                const order = passed ? 0 : pending++;
                return (
                    <motion.span
                        key={x}
                        className={`absolute top-1/2 -ml-[5px] -mt-[5px] box-border size-2.5 rounded-full ${passed ? "bg-white" : "border-2 border-white/75"}`}
                        style={{ left: `${x}%` }}
                        // Las paradas que faltan aparecen una por una
                        initial={passed ? false : { scale: 0.6, opacity: 0 }}
                        animate={{ scale: 1, opacity: 1 }}
                        transition={{ delay: 0.42 + order * 0.12, type: "spring", stiffness: 520, damping: 18, opacity: { delay: 0.42 + order * 0.12, duration: 0.15 } }}
                    />
                );
            })}
            <span className="absolute right-0 top-1/2 -mt-3.5 flex size-7 items-center justify-center rounded-full bg-white" style={{ color }}>
                <House className="size-[15px]" strokeWidth={2.2} />
            </span>
            {/* En tu puerta: al llegar el camión, la casa late */}
            {arrived && !reduce && (
                <motion.span
                    className="absolute right-0 top-1/2 -mt-3.5 size-7 rounded-full"
                    style={{ boxShadow: "0 0 0 2px #fff" }}
                    initial={{ opacity: 0, scale: 1 }}
                    animate={{ opacity: [0.95, 0], scale: [1, 1.9] }}
                    transition={{ delay: DRIVE.delay + DRIVE.duration - 0.2, duration: 1, repeat: 2, ease: "easeOut" }}
                />
            )}
            <motion.span
                className="absolute top-1/2 -ml-[17px] -mt-[17px] flex size-[34px] items-center justify-center rounded-[11px] bg-white shadow-[0_6px_16px_-6px_rgba(0,0,0,.5)]"
                style={{ color }}
                initial={{ left: `${from}%` }}
                animate={{ left: `${at}%` }}
                transition={DRIVE}
            >
                <Truck className="size-[18px]" strokeWidth={2.2} />
            </motion.span>
        </div>
    );
}

/** Sin paradas (un WhatsApp: «el repartidor está a 10 minutos», «está cerca»), el camión va por los minutos */
const routeStops = (minutes: number | null) => (minutes === null ? 1 : minutes <= 5 ? 0 : minutes <= 15 ? 1 : minutes <= 30 ? 2 : 3);

/** «Llega antes de las 9:10 p. m.» («Prepárate, estamos cerca», por WhatsApp) */
const windowLine = (w: NonNullable<PackageCardData["window"]>) =>
    w.from ? `Llega entre las ${formatTime(w.from)} y las ${formatTime(w.to)}` : `Llega antes de las ${formatTime(w.to)}`;

function Near({ alert, tone, tucked, onAction }: { alert: PackageAlert; tone: Tone; tucked: boolean; onAction: (action: PackageCardAction) => void }) {
    const { pkg } = alert;
    const door = pkg.door === true;
    const close = alert.interactive ? () => onAction("dismiss") : undefined;
    // Si el mapa no sale, la tarjeta sigue sin él (en las de prueba se queda, con el porqué)
    const [mapGone, setMapGone] = useState(false);
    const dropMap = useCallback(() => setMapGone(true), []);
    if (alert.camera === "door") return <Door alert={alert} tone={tone} onClose={close} />;
    const map = door || mapGone ? undefined : alert.map;
    const stops = pkg.stops === null ? null : Math.max(0, pkg.stops);
    const almost = stops === 0 || (stops === null && pkg.minutes === null);
    return (
        <>
            {map && <DeliveryMap map={map} test={!!alert.test} active={!tucked} color={tone.color} onGone={dropMap} className="-mx-5 -mt-5 mb-4" />}
            <Header
                alert={alert}
                title={shipper(pkg)}
                subtitle={`${door ? "En tu puerta" : "En reparto"} · ${time(pkg.updatedAt)}`}
                tile={<Tile icon={Truck} color={tone.color} />}
                chip={
                    <>
                        <Chip>{door ? "Llegó" : "Cerca"}</Chip>
                        {(map || (door && alert.camera !== "near")) && close && <CloseButton onClose={close} />}
                    </>
                }
            />
            <div className="mt-[22px]">
                <p className="text-[13px] font-medium text-white/82">{door ? "¡Ya llegó el repartidor!" : almost ? "Tu paquete ya casi llega" : "Tu paquete está a"}</p>
                <p className="mt-1.5 flex items-baseline gap-2 leading-[1.05]">
                    {door ? (
                        <span className="text-[26px] font-semibold">Está en tu puerta</span>
                    ) : stops === 0 ? (
                        <span className="text-[26px] font-semibold">Eres la siguiente parada</span>
                    ) : stops !== null ? (
                        <>
                            <StopCount stops={stops} previous={alert.previousStops} />
                            <span className="text-[26px] font-semibold">{stops === 1 ? "parada" : "paradas"}</span>
                        </>
                    ) : pkg.minutes !== null ? (
                        <>
                            <span className={big}>{pkg.minutes}</span>
                            <span className="text-[26px] font-semibold">{pkg.minutes === 1 ? "minuto" : "minutos"}</span>
                        </>
                    ) : (
                        <span className="text-[26px] font-semibold">Está muy cerca</span>
                    )}
                    {!door && stops !== null && pkg.minutes !== null && <span className="text-[15px] font-medium text-white/75">· unos {pkg.minutes} min</span>}
                </p>
                {!door && pkg.window && (
                    <p className="mt-2 flex items-center gap-1.5 text-[13px] font-medium text-white/85">
                        <Clock3 className="size-4 shrink-0" strokeWidth={2.2} />
                        {windowLine(pkg.window)}
                    </p>
                )}
            </div>
            <Route stops={door ? 0 : stops ?? routeStops(pkg.minutes)} color={tone.color} arrived={door} />
            {map && alert.camera === "near" ? (
                // Con el mapa arriba: la cámara en chico, al lado del producto
                <div className="mt-4 flex gap-3">
                    <CameraView view="near" compact className="w-[150px] shrink-0" />
                    <div className="flex min-w-0 flex-1 flex-col justify-center rounded-[18px] bg-white/12 px-3 py-2 ring-1 ring-white/10">
                        <p className="line-clamp-2 text-[14px] font-semibold leading-[1.2]">{shortName(pkg.product, 40)}</p>
                        <p className="mt-1 truncate text-[11px] text-white/75">{joinDot(pkg.storeName, guide(pkg))}</p>
                    </div>
                </div>
            ) : (
                <>
                    {alert.camera === "near" && <CameraView view="near" onClose={close} className="mt-4" />}
                    <Detail icon={productIcon(pkg.product)} title={shortName(pkg.product, 34)} subtitle={joinDot(`Comprado en ${pkg.storeName}`, guide(pkg))} className="mt-4" />
                </>
            )}
            {pkg.deliveryKey && <DeliveryKey word={pkg.deliveryKey} tone={tone} />}
        </>
    );
}

/** En tu puerta, con la cámara: lo primero es ver quién llegó (de lado a lado, arriba) */
function Door({ alert, tone, onClose }: { alert: PackageAlert; tone: Tone; onClose?: () => void }) {
    const { pkg } = alert;
    return (
        <>
            <CameraView view="door" onClose={onClose} className="-mx-5 -mt-5 mb-4" />
            <Header
                alert={alert}
                title={shipper(pkg)}
                subtitle={`En tu puerta · ${time(pkg.updatedAt)}`}
                tile={<Tile icon={House} color={tone.color} />}
                chip={<Chip>Llegó</Chip>}
            />
            <p className="mt-4 text-[26px] font-semibold leading-[1.1]">¡Ya llegó el repartidor!</p>
            <Detail icon={productIcon(pkg.product)} title={shortName(pkg.product, 34)} subtitle={joinDot(`Comprado en ${pkg.storeName}`, guide(pkg))} className="mt-3" />
            {pkg.deliveryKey && <DeliveryKey word={pkg.deliveryKey} tone={tone} />}
        </>
    );
}

// --- D · Entregado: la palomita se dibuja ------------------------------------------------------------

const PLACES = /^(puerta|buz[oó]n|cochera|porche|cuarto|locker|lugar|recepci[oó]n de paquetes|casillero)/i;

function DrawnCheck({ color }: { color: string }) {
    return (
        <motion.span
            className="flex size-10 shrink-0 items-center justify-center rounded-[13px] bg-white"
            style={{ color }}
            initial={{ scale: 0.4, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            transition={{ delay: 0.3, type: "spring", stiffness: 520, damping: 16, opacity: { delay: 0.3, duration: 0.15 } }}
        >
            <svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round">
                <motion.path d="M20 6 9 17l-5-5" initial={{ pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ delay: 0.55, duration: 0.5, ease: "easeOut" }} />
            </svg>
        </motion.span>
    );
}

function Delivered({ alert, tone }: { alert: PackageAlert; tone: Tone }) {
    const { pkg } = alert;
    const where = pkg.receivedBy
        ? PLACES.test(pkg.receivedBy) ? `Se dejó en: ${pkg.receivedBy.toLowerCase()}` : `Lo recibió: ${pkg.receivedBy.charAt(0).toLowerCase()}${pkg.receivedBy.slice(1)}`
        : pkg.pickup ? `Lo recogiste en ${pkg.pickup}` : "Ya se entregó";
    return (
        <>
            <Header alert={alert} title={pkg.storeName} subtitle={`Entregado · ${time(pkg.updatedAt)}`} tile={<DrawnCheck color={tone.color} />} chip={<Chip>Listo</Chip>} />
            <Lead label="Ya llegó">
                <Product name={pkg.product} />
            </Lead>
            <Detail icon={MapPin} title={where} subtitle={joinDot(shipper(pkg), guide(pkg))} />
        </>
    );
}

// --- E · Un problema: se sacude y pide algo de ti --------------------------------------------------------

/** « mañana», « hoy» o nada: para la frase de encima de la fecha */
function soon(iso: string | null, today: string) {
    const chip = iso ? dayChip(iso, today) : null;
    return chip === "Hoy" || chip === "Mañana" ? ` ${chip.toLowerCase()}` : "";
}

function problemCopy(pkg: PackageCardData, today: string) {
    const sameDay = isoDate(new Date(pkg.updatedAt)) === today;
    if (pkg.status === "canceled") return { label: "Se canceló tu compra", chip: "Cancelado", kind: "Cancelación", reason: "La compra ya no se enviará", date: null };
    switch (pkg.problem) {
        case "returned":
            return { label: "Tu paquete regresa a la tienda", chip: "Devuelto", kind: "Devolución", reason: "Va de regreso al vendedor", date: null };
        case "failed":
            return { label: pkg.eta ? `No se pudo entregar${sameDay ? " hoy" : ""} · nuevo intento${soon(pkg.eta, today)}` : `No se pudo entregar${sameDay ? " hoy" : ""}`, chip: "Retraso", kind: "Incidencia", reason: "Intentaron entregarlo", date: pkg.eta };
        case "delayed":
            return { label: pkg.eta ? `Tu paquete se retrasó · ahora llega${soon(pkg.eta, today)}` : "Tu paquete se retrasó", chip: "Retraso", kind: "Retraso", reason: "Cambió la fecha de entrega", date: pkg.eta };
        default:
            return { label: "Hubo un problema con tu envío", chip: "Problema", kind: "Incidencia", reason: "Revisa el envío en la tienda", date: null };
    }
}

function Problem({ alert, today, tone, onAction }: { alert: PackageAlert; today: string; tone: Tone; onAction: (action: PackageCardAction) => void }) {
    const { pkg } = alert;
    const copy = problemCopy(pkg, today);
    const final = pkg.status === "canceled" || pkg.problem === "returned";
    const button = "inline-flex min-h-11 flex-1 items-center justify-center gap-2 rounded-full px-2.5 text-[13px] font-semibold transition-[background-color,transform] active:scale-[0.97]";
    return (
        <>
            <Header
                alert={alert}
                title={pkg.carrier ?? pkg.storeName}
                subtitle={`${copy.kind} · ${time(pkg.updatedAt)}`}
                tile={<Tile icon={TriangleAlert} color={tone.color} />}
                chip={
                    // La etiqueta parpadea dos veces
                    <motion.span
                        className="shrink-0 rounded-full"
                        animate={{ filter: ["brightness(1)", "brightness(1.35)", "brightness(1)", "brightness(1.35)", "brightness(1)"], boxShadow: ["0 0 0 #fecaca00", "0 0 12px #fecaca", "0 0 0 #fecaca00", "0 0 12px #fecaca", "0 0 0 #fecaca00"] }}
                        transition={{ delay: 1.1, duration: 1, ease: "easeInOut" }}
                    >
                        <Chip>{copy.chip}</Chip>
                    </motion.span>
                }
            />
            <Lead label={copy.label}>
                {copy.date ? (
                    <p className="mt-1.5 text-[40px] font-semibold leading-[1.05] tracking-[-0.02em] tabular-nums">{shortDate(copy.date)}</p>
                ) : (
                    <Product name={pkg.product} />
                )}
            </Lead>
            <Detail icon={Info} title={pkg.reason ?? copy.reason} subtitle={joinDot(copy.date ? shortName(pkg.product, 28) : null, pkg.storeName)} className="mt-[18px]" />
            {alert.interactive && (
                <div className="mt-3.5 flex gap-2.5">
                    <button type="button" data-interactive onClick={() => onAction("details")} className={`${button} bg-white text-[#b91c1c] hover:bg-white/90`}>
                        Ver detalles
                    </button>
                    {final ? (
                        <button type="button" data-interactive onClick={() => onAction("dismiss")} className={`${button} bg-white/18 text-white ring-1 ring-white/20 hover:bg-white/26`}>
                            Está bien
                        </button>
                    ) : (
                        <button type="button" data-interactive onClick={() => onAction("snooze")} className={`${button} bg-white/18 text-white ring-1 ring-white/20 hover:bg-white/26`}>
                            <BellRing className="size-4" strokeWidth={2.2} />
                            Recordar mañana
                        </button>
                    )}
                </div>
            )}
        </>
    );
}

// --- F · Varios paquetes: el resumen ---------------------------------------------------------------------

const MAX_ROWS = 4;

function Summary({ alert, today }: { alert: PackageAlert; today: string }) {
    const list = alert.list?.length ? alert.list : [alert.pkg];
    const inList = list.filter((p) => isActive(p));
    // Los totales vienen aparte (la lista llega recortada)
    const active = alert.counts?.active ?? inList.length;
    const arriving = alert.counts?.today ?? inList.filter((p) => p.status === "out" || p.eta === today).length;
    const total = alert.counts?.total ?? list.length;
    const shown = list.slice(0, MAX_ROWS);
    return (
        <>
            <Header
                alert={alert}
                title="Tus paquetes"
                subtitle={`Hoy · ${time(alert.at)}`}
                tile={<Tile icon={ShoppingBag} color="#18181d" />}
                chip={<Chip className="bg-white/12">{active ? `${active} en camino` : "Entregados"}</Chip>}
            />
            <div className="mt-[22px]">
                <p className="text-[13px] font-medium text-[#c4c4cc]">{arriving === 1 ? "Llega hoy" : arriving ? "Llegan hoy" : "En camino"}</p>
                <motion.p
                    className="mt-1.5 inline-block origin-left text-[46px] font-semibold leading-[1.05] tracking-[-0.02em] tabular-nums"
                    // El conteo aparece al final, con un pequeño rebote
                    initial={{ scale: 0.85, opacity: 0 }}
                    animate={{ scale: 1, opacity: 1 }}
                    transition={{ delay: 0.85, type: "spring", stiffness: 420, damping: 18, opacity: { delay: 0.85, duration: 0.2 } }}
                >
                    {arriving ? `${arriving} de ${active}` : `${active} ${active === 1 ? "paquete" : "paquetes"}`}
                </motion.p>
            </div>
            <ul className="mt-4">
                {shown.map((p, i) => {
                    const tone = toneOf(p, today);
                    return (
                        <motion.li
                            key={p.id}
                            className="flex items-center gap-3 border-t border-white/8 py-2.5"
                            initial={{ opacity: 0, x: -16 }}
                            animate={{ opacity: 1, x: 0 }}
                            transition={{ delay: 0.35 + i * 0.14, duration: 0.45, ease: "easeOut" }}
                        >
                            <span className="flex size-8 shrink-0 items-center justify-center rounded-[10px] text-white" style={{ background: tone.color }}>
                                {createElement(productIcon(p.product), { className: "size-4", strokeWidth: 2.2 })}
                            </span>
                            <div className="min-w-0 flex-1 leading-[1.3]">
                                <p className="truncate text-[14px] font-semibold">{shortName(p.product, 30)}</p>
                                <p className="truncate text-[12px] text-[#a1a1aa]">{p.carrier ?? p.storeName}</p>
                            </div>
                            <span className="inline-flex shrink-0 items-center gap-1.5 text-[12px] font-semibold" style={{ color: tone.soft }}>
                                <span className="size-[7px] rounded-full" style={{ background: tone.soft }} />
                                {statusText(p, today)}
                            </span>
                        </motion.li>
                    );
                })}
            </ul>
            {total > MAX_ROWS && <p className="border-t border-white/8 pt-2.5 text-[12px] text-[#a1a1aa]">y {total - MAX_ROWS} más</p>}
        </>
    );
}

// --- Guardar en el dock / Recordar mañana -------------------------------------------------------------------

/** La píldora que queda arriba cuando la tarjeta se recoge: el producto y el día, o «te lo recuerdo» */
export function PackagePill({ alert, snoozed }: { alert: PackageAlert; snoozed: boolean }) {
    const today = isoDate(new Date(alert.at));
    // Del color de la tarjeta que se recogió
    const tone = alert.variant === "summary" ? toneOf(alert.pkg, today) : PACKAGE_TONES[alert.variant];
    return (
        <motion.div
            className={`absolute left-1/2 flex -translate-x-1/2 items-center gap-2.5 rounded-full text-[#fafafa] ring-1 ring-white/10 select-none ${snoozed ? "w-max max-w-[300px] py-2 pl-2 pr-4" : "w-[260px] px-3.5 py-2.5"}`}
            // Respecto al centro, donde termina la tarjeta al recogerse (la ventana de las de la cámara es más alta)
            style={{ top: "calc(50% - 236px)", background: "rgba(24,24,29,.92)", boxShadow: "0 10px 30px -10px rgba(0,0,0,.8)" }}
            initial={{ opacity: 0, scale: 0.6, y: -6 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.9, transition: { duration: 0.2 } }}
            transition={{ delay: 0.55, type: "spring", stiffness: 420, damping: 24, opacity: { delay: 0.55, duration: 0.2 } }}
        >
            {snoozed ? (
                <>
                    <span className="flex size-7 shrink-0 items-center justify-center rounded-full" style={{ background: tone.color }}>
                        <BellRing className="size-3.5" strokeWidth={2.4} />
                    </span>
                    <div className="min-w-0 leading-tight">
                        <p className="truncate text-[13px] font-semibold">Te lo recuerdo de nuevo</p>
                        <p className="truncate text-[11px] text-white/60">{joinDot(pillName(alert.pkg.product), alert.snoozeLabel ?? "Mañana")}</p>
                    </div>
                </>
            ) : (
                <>
                    <span className="flex size-6 shrink-0 items-center justify-center rounded-lg text-white" style={{ background: tone.color }}>
                        <Package className="size-3.5" strokeWidth={2.2} />
                    </span>
                    <span className="truncate text-[13px] font-semibold">{pillName(alert.pkg.product)}</span>
                    <span className="ml-auto shrink-0 text-[12px] text-[#a1a1aa]">{(dayChip(alert.pkg.eta, today) ?? "").toLowerCase()}</span>
                </>
            )}
        </motion.div>
    );
}
