import { createElement, useState } from "react";
import { AlarmClock, BellRing, Cctv, Clock3, ExternalLink, Gamepad2, Layers, MapPinned, MessageCircle, MessageSquareText, Package, PackageCheck, Power, ShoppingBag, Smartphone, Sparkles, Trash2 } from "lucide-react";
import { Button } from "@heroui/react";
import { dock } from "@/lib/settings-link";
import { cameraReady } from "@/lib/camera";
import { mapReady } from "@/lib/delivery-map";
import { productIcon } from "@/lib/package-icons";
import { knownChat, parseChatMessage, type ChatEvent } from "@/lib/package-chat";
import { arrivalText, describePackageEvent, parsePackageEmail, windowText } from "@/lib/package-email";
import { parsePushMessage } from "@/lib/package-push";
import { applyChatEvent, cardData, isActive, shortName, statusText, toneOf, variantOf, type PackageAlert, type PackageCardData, type TrackedPackage } from "@/lib/packages";
import { addDays, isoDate } from "@/lib/subscriptions";
import { DEFAULT_PACKAGE_SETTINGS, usePackagesStore } from "@/stores/packages.store";
import { CameraSettings } from "./CameraSettings";
import { MercadoLibreSettings, PurchasesSync } from "./MercadoLibreSettings";
import { EmailScriptGroup, EmailTest, emailField } from "./EmailScriptGroup";
import { PageActions, ResetButton, Segmented, SettingsGroup, SettingsRow, SettingsSlider, SettingsSwitch } from "./SettingsControls";

const hourLabel = (hour: number) => new Date(2000, 0, 1, hour).toLocaleTimeString("es-MX", { hour: "numeric", minute: "2-digit" });

// --- Las pruebas: una tienda y paqueterías de ejemplo, sin tocar tus paquetes -----------------------

const sample = (patch: Partial<PackageCardData>): PackageCardData => ({
    id: `test-${crypto.randomUUID()}`,
    store: "mercadolibre",
    storeName: "Kiosko",
    domain: "",
    product: "Audífonos inalámbricos",
    items: 1,
    status: "shipped",
    problem: null,
    reason: null,
    eta: addDays(isoDate(new Date()), 2),
    etaFrom: null,
    window: null,
    carrier: "Envíos Colibrí",
    tracking: "7731",
    receivedBy: null,
    stops: null,
    minutes: null,
    attended: false,
    pickup: null,
    updatedAt: Date.now() - 25 * 60_000,
    ...patch,
});

type Card = Omit<PackageAlert, "at" | "durationMs">;
const card = (variant: PackageAlert["variant"], pkg: PackageCardData, extra: Partial<Card> = {}): Card => ({
    type: "package",
    variant,
    pkg,
    interactive: variant === "problem",
    tuck: variant === "transit" || variant === "today" || variant === "near",
    ...extra,
});

const nearTest = () =>
    card("near", sample({ product: "Teclado mecánico", status: "out", eta: isoDate(new Date()), stops: 3, minutes: 25, near: true, tracking: "5208" }), { previousStops: 4 });
const doorTest = () => card("near", sample({ product: "Mochila urbana", status: "out", eta: isoDate(new Date()), near: true, door: true, deliveryKey: "LIMA", attended: true, tracking: null }));

const TESTS: { label: string; card: () => Card }[] = [
    { label: "En camino", card: () => card("transit", sample({})) },
    {
        label: "Llega hoy",
        card: () => card("today", sample({ product: "Lámpara de escritorio", status: "out", eta: isoDate(new Date()), window: { from: "14:00", to: "18:00" }, carrier: "Ruta Veloz", attended: true })),
    },
    { label: "Para recoger", card: () => card("today", sample({ product: "Mochila urbana", status: "out", eta: isoDate(new Date()), pickup: "Tienda Kiosko Centro", tracking: "4410" }), { tuck: false }) },
    { label: "Ya está cerca", card: nearTest },
    {
        label: "A 10 minutos",
        card: () => card("near", sample({ product: "Lámpara de escritorio", status: "out", eta: isoDate(new Date()), minutes: 10, near: true, carrier: "Ruta Veloz", tracking: "4410" })),
    },
    { label: "En tu puerta", card: doorTest },
    { label: "Entregado", card: () => card("delivered", sample({ product: "Teclado mecánico", status: "delivered", eta: isoDate(new Date()), receivedBy: "Recepción", tracking: "5208" })) },
    {
        label: "No se pudo entregar",
        card: () => card("problem", sample({ status: "problem", problem: "failed", reason: "Domicilio cerrado", eta: addDays(isoDate(new Date()), 1), tracking: null })),
    },
    {
        label: "Varios paquetes",
        card: () => {
            const today = isoDate(new Date());
            const list = [
                sample({ product: "Teclado mecánico", status: "out", eta: today }),
                sample({ product: "Lámpara de escritorio", eta: today, carrier: "Ruta Veloz" }),
                sample({ product: "Mochila urbana", eta: addDays(today, 1), carrier: null }),
            ];
            return card("summary", list[0], { list, tuck: false });
        },
    },
];

/** Las de la cámara de la entrada: salen con ella aunque esté apagada en las tarjetas de verdad */
const CAMERA_TESTS: { label: string; card: () => Card }[] = [
    { label: "Cámara: ya está cerca", card: nearTest },
    { label: "Cámara: en tu puerta", card: doorTest },
];

/** La del mapa del repartidor (con la cámara, si tiene sus datos): la compra que pegaste en Mercado Libre o la que llega hoy */
const testMap = () => dock.showPackageAlert(nearTest(), true, { camera: true, map: true });

// --- La lista ------------------------------------------------------------------------------------------

/** Lo que te llegaría ahora de un paquete: «llega hoy» si es el día, si no lo de su estado */
function previewCard(p: TrackedPackage, today: string): Card {
    const variant = p.eta === today && (p.status === "shipped" || p.status === "ordered") ? "today" : variantOf(p);
    return card(variant, { ...cardData(p), id: `test-${p.id}` }, { tuck: (variant === "transit" || variant === "today" || variant === "near") && isActive(p) && !!p.eta });
}

function PackageRow({ pkg, today }: { pkg: TrackedPackage; today: string }) {
    const markDelivered = usePackagesStore((s) => s.markDelivered);
    const remove = usePackagesStore((s) => s.remove);
    const tone = toneOf(pkg, today);
    const name = pkg.product ?? "Tu compra";
    // «En camino · llega el lunes 28» (no «Lun 28 · llega el lunes 28»); si llega hoy, «Llega hoy» basta
    const pending = pkg.status === "ordered" || pkg.status === "shipped" || (pkg.status === "problem" && pkg.problem !== "returned");
    const when = pending && pkg.eta !== today ? arrivalText(pkg.eta, pkg.etaFrom, today) : null;
    const status = pkg.status === "shipped" && pkg.eta !== today ? "En camino" : statusText(pkg, today);
    const detail = [
        pkg.storeName,
        status,
        when,
        pkg.status === "out" && pkg.window ? windowText(pkg.window) : null,
        pkg.deliveryKey ? `clave ${pkg.deliveryKey}` : null,
        pkg.carrier && pkg.tracking ? `${pkg.carrier} •${pkg.tracking}` : pkg.carrier ?? (pkg.tracking ? `guía •${pkg.tracking}` : null),
    ].filter(Boolean).join(" · ");

    return (
        <div className={`group flex items-center gap-3 px-3 py-2.5 text-xs ${isActive(pkg) ? "" : "opacity-60"}`}>
            <span className="flex size-8 shrink-0 items-center justify-center rounded-[10px] text-white" style={{ background: tone.color }}>
                {createElement(productIcon(pkg.product), { className: "size-4", strokeWidth: 2.2 })}
            </span>
            <div className="min-w-0 flex-1 leading-tight">
                <p className="truncate font-medium text-pill-fg/85">{name}</p>
                <p className="truncate text-[10px] tabular-nums text-pill-fg/45">{detail}</p>
            </div>
            <div className="flex shrink-0 items-center gap-0.5 opacity-60 transition-opacity focus-within:opacity-100 group-hover:opacity-100">
                <Button isIconOnly variant="ghost" size="sm" aria-label={`Ver la tarjeta de ${name}`} onPress={() => dock.showPackageAlert(previewCard(pkg, today), true)} className="size-7 min-w-0 text-pill-fg/50 hover:text-pill-fg">
                    <BellRing className="size-3.5" />
                </Button>
                <Button isIconOnly variant="ghost" size="sm" aria-label={pkg.url ? `Abrir la compra en ${pkg.storeName}` : `Abrir tus compras en ${pkg.storeName}`} onPress={() => dock.openPackageOrders(pkg.id)} className="size-7 min-w-0 text-pill-fg/50 hover:text-pill-fg">
                    <ExternalLink className="size-3.5" />
                </Button>
                {isActive(pkg) && (
                    <Button isIconOnly variant="ghost" size="sm" aria-label={`${name}: ya llegó`} onPress={() => markDelivered(pkg.id)} className="size-7 min-w-0 text-pill-fg/50 hover:text-pill-fg">
                        <PackageCheck className="size-3.5" />
                    </Button>
                )}
                <Button isIconOnly variant="ghost" size="sm" aria-label={`Quitar ${name}`} onPress={() => remove(pkg.id)} className="size-7 min-w-0 text-pill-fg/40 hover:text-red-400">
                    <Trash2 className="size-3.5" />
                </Button>
            </div>
        </div>
    );
}

/** Qué haría el dock con un mensaje de un envío (un WhatsApp o un aviso de la app), sin cambiar tus paquetes */
function describeMessage(event: ChatEvent, packages: TrackedPackage[], today: string): string {
    const what = describePackageEvent({ ...event, store: event.store ?? "mercadolibre", storeName: event.chat, domain: "" }, today);
    const result = applyChatEvent(packages, event);
    const before = result && packages.find((p) => p.id === result.id);
    const after = result?.list.find((p) => p.id === result.id);
    if (!before || !after) return `${what}\n→ No sé de cuál de tus paquetes es: no cambiaría ninguno (los paquetes salen de tus correos).`;
    const [from, to] = [statusText(before, today), statusText(after, today)];
    return `${what}\n→ ${from === to ? `Es de «${shortName(before.product)}» (ya decía «${to}»)` : `Cambiaría «${shortName(before.product)}»: ${from} → ${to}`}`;
}

/** Pega un WhatsApp y mira qué haría el dock con él, sin cambiar tus paquetes */
function ChatTest({ packages, today }: { packages: TrackedPackage[]; today: string }) {
    const [chat, setChat] = useState("Mercado Libre");

    return (
        <EmailTest
            title="Prueba con un mensaje"
            icon={MessageSquareText}
            label="Texto de un mensaje de WhatsApp de prueba"
            placeholder={"Pega un mensaje del chat, por ejemplo:\n¡Prepárate, estamos cerca! Tu compra llega antes de las 21:10 hs.\n📦 Lámpara De Escritorio..."}
            aside={<input value={chat} onChange={(e) => setChat(e.target.value)} placeholder="Chat" aria-label="Nombre del chat" className={`${emailField} w-32 self-start`} />}
            describe={(_subject, _text, whole) => {
                const event = parseChatMessage({ chat, text: whole, at: Date.now() });
                return event ? describeMessage(event, packages, today) : null;
            }}
            ignored={knownChat(chat) ? "No parece un aviso de un envío (se ignoraría)." : "Ese chat no se lee: solo los de Mercado Libre, Amazon y las paqueterías."}
        />
    );
}

/** Pega un aviso de la app de Mercado Libre (el título y su texto) y mira qué haría el dock con él */
function PushTest({ packages, today }: { packages: TrackedPackage[]; today: string }) {
    return (
        <EmailTest
            title="Prueba con un aviso de la app"
            icon={BellRing}
            label="Título y texto de un aviso de prueba de la app de Mercado Libre"
            placeholder={"El título en la primera línea y el texto debajo, por ejemplo:\n¡En camino!\nLlega mañana. Lámpara De Escrit... y 1 más."}
            describe={(title, text) => {
                const event = parsePushMessage({ title, text, at: Date.now() });
                return event ? describeMessage(event, packages, today) : null;
            }}
            ignored="No parece un aviso de un envío (se ignoraría, como la publicidad de la app)."
        />
    );
}

/** Los que van en camino primero (el que llega antes arriba); luego los entregados y cancelados */
function sortPackages(list: TrackedPackage[], today: string) {
    const rank = (p: TrackedPackage) => (p.status === "problem" && isActive(p) ? 0 : p.status === "out" ? 1 : p.eta === today ? 2 : isActive(p) ? 3 : 4);
    return [...list].sort((a, b) => rank(a) - rank(b) || (rank(a) < 4 ? (a.eta ?? "9999").localeCompare(b.eta ?? "9999") : 0) || b.updatedAt - a.updatedAt);
}

/**
 * Paquetes: tus compras de Mercado Libre y Amazon, desde el correo (el mismo script de Gmail que las
 * suscripciones); los WhatsApp de la tienda o la paquetería, los avisos de la app de Mercado Libre y
 * tu lista de compras ponen al día los que ya están. Cada cambio del envío sale en la tarjeta del
 * centro (src/alert/PackageCard.tsx) y los que van en camino, en la píldora «Paquetes» del dock.
 */
export function PackagesSection() {
    const packages = usePackagesStore((s) => s.packages);
    const settings = usePackagesStore((s) => s.settings);
    const setSettings = usePackagesStore((s) => s.setSettings);
    const [store, setStore] = useState<"mercadolibre.com.mx" | "amazon.com.mx">("mercadolibre.com.mx");
    // Si la cámara de la entrada tiene sus datos (CameraSettings lo confirma al abrir la página)
    const [cameraOk, setCameraOk] = useState(cameraReady);
    // Si hay sesión de Mercado Libre para el mapa y tu lista (MercadoLibreSettings lo confirma al abrir la página)
    const [mapOk, setMapOk] = useState(mapReady);
    // Lo que trajo «Actualizar desde Mercado Libre»
    const [syncNote, setSyncNote] = useState<{ text: string; error: boolean } | null>(null);
    const today = isoDate(new Date());

    const visible = sortPackages(packages.filter((p) => !p.archived), today);
    const active = visible.filter(isActive);
    const arriving = active.filter((p) => p.status === "out" || p.eta === today);

    return (
        <div className="flex flex-col gap-5">
            <PageActions>
                <ResetButton onPress={() => setSettings(DEFAULT_PACKAGE_SETTINGS)} />
            </PageActions>

            {active.length > 0 && (
                <div className="flex items-baseline gap-2 rounded-xl bg-pill-fg/5 px-3 py-2.5">
                    <span className="text-lg font-semibold tabular-nums">{active.length}</span>
                    <span className="text-[11px] text-pill-fg/50">
                        {active.length === 1 ? "paquete en camino" : "paquetes en camino"}
                        {arriving.length > 0 && ` · ${arriving.length === 1 ? "1 llega hoy" : `${arriving.length} llegan hoy`}`}
                    </span>
                </div>
            )}

            <SettingsGroup title="Tus paquetes" action={mapOk && <PurchasesSync onResult={setSyncNote} />}>
                {visible.map((p) => (
                    <PackageRow key={p.id} pkg={p} today={today} />
                ))}
                {visible.length === 0 && (
                    <div className="flex flex-col items-center gap-1 px-3 py-5 text-center text-[11px] text-pill-fg/45">
                        <Package className="size-4" />
                        Tus compras de Mercado Libre y Amazon salen aquí cuando llega su correo (con el script de Gmail, abajo). Los WhatsApp de la tienda, los avisos de la app y tu lista de Mercado Libre ponen al día las que ya están.
                    </div>
                )}
            </SettingsGroup>
            {syncNote && <p className={`-mt-3 px-1 text-[10px] leading-relaxed ${syncNote.error ? "text-red-400" : "text-pill-fg/50"}`}>{syncNote.text}</p>}

            <SettingsGroup title="Avisos de paquetes">
                <SettingsRow label="Avisar de los envíos" hint="Con la tarjeta del centro" icon={Power}>
                    <SettingsSwitch label="Avisar de los envíos" isSelected={settings.enabled} onChange={(enabled) => setSettings({ enabled })} />
                </SettingsRow>
                <SettingsRow label="El día que llega" hint={`«Llega hoy» a las ${hourLabel(settings.hour)}`} icon={AlarmClock} isDisabled={!settings.enabled}>
                    <SettingsSlider label="Hora del aviso del día de la entrega" value={settings.hour} minValue={6} maxValue={14} onChange={(hour) => setSettings({ hour })} format={hourLabel} isDisabled={!settings.enabled} className="w-28" />
                </SettingsRow>
                <SettingsRow label="Duración" hint="Segundos en pantalla" icon={Clock3} isDisabled={!settings.enabled}>
                    <Segmented<number>
                        label="Duración de la tarjeta"
                        value={settings.durationMs}
                        isDisabled={!settings.enabled}
                        onChange={(durationMs) => setSettings({ durationMs })}
                        options={[6000, 9000, 12000].map((ms) => ({ value: ms, label: `${ms / 1000}` }))}
                    />
                </SettingsRow>
                <SettingsRow label="Varios a la vez, en una tarjeta" hint="Si llegan 2 o más avisos juntos" icon={Layers} isDisabled={!settings.enabled}>
                    <SettingsSwitch label="Varios a la vez, en una tarjeta" isSelected={settings.summary} onChange={(summary) => setSettings({ summary })} isDisabled={!settings.enabled} />
                </SettingsRow>
                <SettingsRow label="Llega hoy y ya está cerca, también jugando" hint="Con No molestar; los demás esperan" icon={Gamepad2} isDisabled={!settings.enabled}>
                    <SettingsSwitch label="Llega hoy y ya está cerca, también con No molestar" isSelected={settings.todayInDnd} onChange={(todayInDnd) => setSettings({ todayInDnd })} isDisabled={!settings.enabled} />
                </SettingsRow>
                <SettingsRow label="También al comprar" hint="Si no, desde que se envía" icon={ShoppingBag} isDisabled={!settings.enabled}>
                    <SettingsSwitch label="Avisar también al comprar" isSelected={settings.onOrder} onChange={(onOrder) => setSettings({ onOrder })} isDisabled={!settings.enabled} />
                </SettingsRow>
            </SettingsGroup>
            <p className="-mt-3 px-1 text-[10px] leading-relaxed text-pill-fg/40">
                Salen con los correos de las últimas 12 horas (al importar el historial solo se llena la lista). Cuando el correo dice el día, la tarjeta
                se guarda al terminar en la píldora «Paquetes» del dock, que se ve mientras haya algo en camino. La de «En tu puerta» no se va sola: se
                queda hasta que la cierres o el paquete se entregue.
            </p>

            <CameraSettings onReady={setCameraOk} />
            <MercadoLibreSettings onReady={setMapOk} onTest={testMap} />

            <SettingsGroup title="Probar las tarjetas">
                <div className="flex flex-wrap gap-1.5 p-3">
                    {TESTS.map((test) => (
                        <Button key={test.label} variant="secondary" size="sm" onPress={() => dock.showPackageAlert(test.card(), true)} className="h-7 gap-1.5 px-3 text-xs">
                            <Sparkles className="size-3.5" />
                            {test.label}
                        </Button>
                    ))}
                    {CAMERA_TESTS.map((test) => (
                        <Button
                            key={test.label}
                            variant="secondary"
                            size="sm"
                            isDisabled={!cameraOk}
                            onPress={() => dock.showPackageAlert(test.card(), true, { camera: true })}
                            className="h-7 gap-1.5 px-3 text-xs"
                        >
                            <Cctv className="size-3.5" />
                            {test.label}
                        </Button>
                    ))}
                    <Button variant="secondary" size="sm" isDisabled={!mapOk} onPress={testMap} className="h-7 gap-1.5 px-3 text-xs">
                        <MapPinned className="size-3.5" />
                        Mapa: ya está cerca
                    </Button>
                </div>
                {(!cameraOk || !mapOk) && (
                    <p className="-mt-1.5 px-3 pb-3 text-[10px] text-pill-fg/40">
                        {[
                            !cameraOk && "Las de la cámara se prueban cuando tiene sus datos (arriba, en Cámara de la entrada).",
                            !mapOk && "La del mapa, con tu sesión de Mercado Libre (arriba, en Mercado Libre).",
                        ]
                            .filter(Boolean)
                            .join(" ")}
                    </p>
                )}
            </SettingsGroup>

            <EmailScriptGroup>
                <EmailTest
                    placeholder={"Pega el asunto en la primera línea y el texto debajo:\nTu paquete va en camino\nTu compra de Audífonos inalámbricos llega el jueves 24 de diciembre."}
                    aside={
                        <div className="self-start">
                            <Segmented
                                label="Tienda del correo"
                                value={store}
                                onChange={setStore}
                                options={[
                                    { value: "mercadolibre.com.mx", label: "Mercado Libre" },
                                    { value: "amazon.com.mx", label: "Amazon" },
                                ]}
                            />
                        </div>
                    }
                    describe={(subject, text) => {
                        const event = parsePackageEmail({ subject, text, domain: store, at: Date.now() });
                        return event ? describePackageEvent(event) : null;
                    }}
                    ignored="No parece un correo de un envío (se ignoraría)."
                />
            </EmailScriptGroup>

            <SettingsGroup title="Desde WhatsApp">
                <SettingsRow label="Leer los mensajes de las tiendas" hint="Mercado Libre, Amazon y paqueterías" icon={MessageCircle}>
                    <SettingsSwitch label="Leer los mensajes de WhatsApp de las tiendas" isSelected={settings.whatsapp} onChange={(whatsapp) => setSettings({ whatsapp })} />
                </SettingsRow>
                <div className="flex flex-col gap-2 px-3 py-2.5 text-[11px] leading-relaxed text-pill-fg/55">
                    <p>
                        «¡Hoy llega tu compra!», «El repartidor está cerca», «Entregamos tu paquete»: cambian el estado del paquete al momento y sale su
                        tarjeta (en lugar del aviso de WhatsApp).
                    </p>
                    <p>
                        Llegan como las demás notificaciones: de la app del teléfono (con «Reenviar mis notificaciones») o de WhatsApp para Windows. Solo se
                        leen los chats de Mercado Libre, Mercado Envíos, Amazon y las paqueterías (Estafeta, DHL, FedEx, 99 Minutos…); los demás chats no
                        se leen. Si el envío no es de ninguno de tus paquetes, o puede ser de dos, no se cambia ninguno: los paquetes salen de tus
                        correos.
                    </p>
                </div>
                <ChatTest packages={packages} today={today} />
            </SettingsGroup>

            <SettingsGroup title="Desde la app de Mercado Libre">
                <SettingsRow label="Leer los avisos de la app" hint="Los que te llegan al teléfono" icon={Smartphone}>
                    <SettingsSwitch label="Leer los avisos de la app de Mercado Libre" isSelected={settings.push} onChange={(push) => setSettings({ push })} />
                </SettingsRow>
                <div className="flex flex-col gap-2 px-3 py-2.5 text-[11px] leading-relaxed text-pill-fg/55">
                    <p>
                        «¡En camino! Llega mañana», «¡Llega hoy!», «Entregamos tu paquete»: cambian el estado del paquete al momento y sale su tarjeta (en
                        lugar del aviso de la app).
                    </p>
                    <p>
                        Llegan de la app del teléfono (con «Reenviar mis notificaciones»). El producto viene cortado («Lámpara De Escrit... y 1 más»): se
                        junta con el del correo o el del WhatsApp por el principio del nombre. Si el envío no es de ninguno de tus paquetes, no cambia
                        nada: los paquetes salen de tus correos. La publicidad de la app no se lee.
                    </p>
                </div>
                <PushTest packages={packages} today={today} />
            </SettingsGroup>
        </div>
    );
}
