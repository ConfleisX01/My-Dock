import { createElement, useState, type FormEvent } from "react";
import {
    AlarmClock, BellRing, CalendarDays, Check, Clock3, Copy, CreditCard, Gamepad2, Mail, MailSearch, Pause, Pen, Play, Plus, Power, Sparkles, Trash2, TrendingUp, X,
} from "lucide-react";
import emailScript from "../../../scripts/apps-script/suscripciones-correo.gs?raw";
import { Button } from "@heroui/react";
import { showSubscriptionAlert } from "@/hooks/useSubscriptionReminders";
import { SUBSCRIPTION_ICONS, iconOf } from "@/lib/subscription-icons";
import {
    COLORS, CYCLE_LABEL, ICONS, addDays, cardData, daysBetween, earlyVariant, formatMoney, isValidDate, isValidTime, isoDate, longDate, monthlyCost, relativeDay,
    type Currency, type Cycle, type Subscription, type SubscriptionCardData, type SubscriptionIcon, type SubscriptionVariant,
} from "@/lib/subscriptions";
import { describeEmailEvent, parseSubscriptionEmail, EMAIL_KIND_LABEL, type EmailSuggestion } from "@/lib/subscription-email";
import { sendFunctionUrl } from "@/lib/cloud";
import { useCloudStore } from "@/stores/cloud.store";
import { DEFAULT_REMINDERS, useSubscriptionsStore, type SubscriptionDraft } from "@/stores/subscriptions.store";
import { SectionHeader } from "./SectionHeader";
import { ResetButton, Segmented, SettingsGroup, SettingsRow, SettingsSlider, SettingsSwitch } from "./SettingsControls";

const field = "min-w-0 rounded-lg bg-pill-fg/5 px-2.5 py-1.5 text-xs outline-none placeholder:text-pill-fg/30 focus:bg-pill-fg/10";
const hourLabel = (hour: number) => new Date(2000, 0, 1, hour).toLocaleTimeString("es-MX", { hour: "numeric", minute: "2-digit" });

// --- Las pruebas: servicios de ejemplo, sin tocar tus suscripciones -----------------------------

const sample = (patch: Partial<SubscriptionCardData>): SubscriptionCardData => ({
    id: `test-${crypto.randomUUID()}`,
    name: "Streamly",
    amount: 219,
    currency: "MXN",
    cycle: "monthly",
    color: "#d6234f",
    icon: "tv",
    nextCharge: addDays(isoDate(new Date()), 1),
    plan: "Premium",
    card: "Tarjeta de crédito Nu •4821",
    ...patch,
});

function testTime(hoursAhead: number) {
    const d = new Date(Date.now() + hoursAhead * 3_600_000 + 20 * 60_000);
    // Si pasa de medianoche, a las 23:59 de hoy
    if (isoDate(d) !== isoDate(new Date())) return "23:59";
    return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

const TESTS: { label: string; run: () => void }[] = [
    { label: "Renovación", run: () => showSubscriptionAlert({ type: "subscription", variant: "renewal", sub: sample({}), interactive: true }, true) },
    {
        label: "Sube el precio",
        run: () => showSubscriptionAlert({ type: "subscription", variant: "price", sub: sample({ name: "Nubo", color: "#2563eb", icon: "cloud", amount: 219, previousAmount: 199, plan: "200 GB", nextCharge: addDays(isoDate(new Date()), 2) }), interactive: true }, true),
    },
    { label: "Hoy", run: () => showSubscriptionAlert({ type: "subscription", variant: "today", sub: sample({ name: "Sonora", color: "#14813f", icon: "music", amount: 129, plan: "Familiar", nextCharge: isoDate(new Date()) }), interactive: false }, true) },
    {
        label: "Hoy, con hora",
        run: () => showSubscriptionAlert({ type: "subscription", variant: "today", sub: sample({ name: "Arcadia Pass", color: "#7c3aed", icon: "gamepad", amount: 249, plan: "Ultimate", nextCharge: isoDate(new Date()), chargeTime: testTime(3) }), interactive: false }, true),
    },
    {
        label: "Prueba gratis",
        run: () => showSubscriptionAlert({ type: "subscription", variant: "trial", sub: sample({ name: "Lumen+", color: "#c2410c", icon: "sparkles", amount: 149, trialDays: 7, plan: "Estándar", nextCharge: addDays(isoDate(new Date()), 2) }), interactive: true }, true),
    },
    {
        label: "Resumen de la semana",
        run: () => {
            const today = isoDate(new Date());
            const items = [
                sample({ amount: 219, nextCharge: addDays(today, 1) }),
                sample({ name: "Nubo", color: "#2563eb", icon: "cloud", amount: 199, nextCharge: addDays(today, 3) }),
                sample({ name: "Sonora", color: "#14813f", icon: "music", amount: 149, nextCharge: addDays(today, 5) }),
            ];
            showSubscriptionAlert({ type: "subscription", variant: "summary", sub: items[0], items, interactive: false }, true);
        },
    },
];

// --- El editor -------------------------------------------------------------------------------------

const EMPTY = (): SubscriptionDraft => ({
    name: "",
    amount: 0,
    currency: "MXN",
    cycle: "monthly",
    nextCharge: addDays(isoDate(new Date()), 7),
    color: COLORS[0],
    icon: "tv",
    remindDays: 1,
    card: "",
    plan: "",
});

function Editor({ editing, initial, onDone }: { editing: Subscription | null; initial?: SubscriptionDraft; onDone: () => void }) {
    const add = useSubscriptionsStore((s) => s.add);
    const edit = useSubscriptionsStore((s) => s.edit);
    const start = editing ?? initial;
    const [draft, setDraft] = useState<SubscriptionDraft>(() => (start ? { ...start } : EMPTY()));
    const [amount, setAmount] = useState(start?.amount ? String(start.amount) : "");
    const [trial, setTrial] = useState(start?.trialDays ? String(start.trialDays) : "");
    const set = (patch: Partial<SubscriptionDraft>) => setDraft((d) => ({ ...d, ...patch }));

    const price = Number(amount.replace(",", "."));
    const trialDays = trial ? Math.round(Number(trial)) : undefined;
    const valid =
        draft.name.trim().length > 0 &&
        Number.isFinite(price) && price > 0 &&
        isValidDate(draft.nextCharge) &&
        (!draft.chargeTime || isValidTime(draft.chargeTime)) &&
        (trialDays === undefined || (trialDays >= 1 && trialDays <= 90));

    const submit = (e: FormEvent) => {
        e.preventDefault();
        if (!valid) return;
        const next: SubscriptionDraft = {
            ...draft,
            name: draft.name.trim(),
            amount: Math.round(price * 100) / 100,
            plan: draft.plan?.trim() || undefined,
            card: draft.card?.trim() || undefined,
            chargeTime: draft.chargeTime || undefined,
            trialDays,
        };
        if (editing) {
            // Si cambias el precio, el próximo aviso lo dice («Antes pagabas…»)
            if (next.amount !== editing.amount) next.previousAmount = editing.amount;
            edit(editing.id, next);
        } else {
            add(next);
        }
        onDone();
    };

    return (
        <form onSubmit={submit} className="flex flex-col gap-2.5 p-3">
            <div className="flex gap-2">
                <input data-autofocus value={draft.name} onChange={(e) => set({ name: e.target.value })} placeholder="Nombre (como sale en el banco)" aria-label="Nombre" className={`${field} flex-1`} />
                <input value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="decimal" placeholder="Precio" aria-label="Precio" className={`${field} w-24 tabular-nums`} />
                <Segmented<Currency> label="Moneda" value={draft.currency} onChange={(currency) => set({ currency })} options={[{ value: "MXN", label: "MXN" }, { value: "USD", label: "USD" }]} />
            </div>
            <div className="flex flex-wrap items-center gap-2">
                <Segmented<Cycle> label="Cada cuánto" value={draft.cycle} onChange={(cycle) => set({ cycle })} options={(["weekly", "monthly", "yearly"] as const).map((c) => ({ value: c, label: CYCLE_LABEL[c] }))} />
                <label className="flex items-center gap-1.5 text-[11px] text-pill-fg/55">
                    Próximo cobro
                    <input type="date" value={draft.nextCharge} onChange={(e) => set({ nextCharge: e.target.value })} aria-label="Fecha del próximo cobro" className={`${field} scheme-dark`} />
                </label>
                <label className="flex items-center gap-1.5 text-[11px] text-pill-fg/55" title="Opcional: la tarjeta del día lleva una cuenta atrás">
                    a las
                    <input type="time" value={draft.chargeTime ?? ""} onChange={(e) => set({ chargeTime: e.target.value })} aria-label="Hora del cobro (opcional)" className={`${field} scheme-dark`} />
                </label>
            </div>
            <div className="flex gap-2">
                <input value={draft.plan ?? ""} onChange={(e) => set({ plan: e.target.value })} placeholder="Plan (opcional)" aria-label="Plan" className={`${field} w-36`} />
                <input value={draft.card ?? ""} onChange={(e) => set({ card: e.target.value })} placeholder="Con qué pagas: Tarjeta de crédito Nu •4821" aria-label="Método de pago" className={`${field} flex-1`} />
            </div>
            <div className="flex flex-wrap items-center gap-2">
                <span className="text-[11px] text-pill-fg/55">Avisar</span>
                <Segmented<number> label="Días de antelación" value={draft.remindDays} onChange={(remindDays) => set({ remindDays })} options={[1, 2, 3, 7].map((d) => ({ value: d, label: d === 1 ? "1 día antes" : `${d} días` }))} />
                <label className="flex items-center gap-1.5 text-[11px] text-pill-fg/55" title="Si es una prueba gratis: cuántos días dura (termina el día del primer cobro)">
                    Prueba gratis de
                    <input value={trial} onChange={(e) => setTrial(e.target.value.replace(/\D/g, ""))} inputMode="numeric" placeholder="—" aria-label="Días de prueba gratis" className={`${field} w-12 text-center tabular-nums`} />
                    días
                </label>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
                {COLORS.map((c) => (
                    <button
                        key={c}
                        type="button"
                        aria-label={`Color ${c}`}
                        aria-pressed={draft.color === c}
                        onClick={() => set({ color: c })}
                        className="flex size-5 items-center justify-center rounded-full ring-offset-2 ring-offset-(--panel-bg) aria-pressed:ring-2 aria-pressed:ring-pill-fg/60"
                        style={{ background: c }}
                    >
                        {draft.color === c && <Check className="size-3 text-white" strokeWidth={3} />}
                    </button>
                ))}
                <span className="mx-1 h-4 w-px bg-pill-fg/10" />
                {ICONS.map((icon) => (
                    <button
                        key={icon}
                        type="button"
                        title={SUBSCRIPTION_ICONS[icon].label}
                        aria-label={`Icono: ${SUBSCRIPTION_ICONS[icon].label}`}
                        aria-pressed={draft.icon === icon}
                        onClick={() => set({ icon: icon as SubscriptionIcon })}
                        className="flex size-6 items-center justify-center rounded-md text-pill-fg/50 hover:bg-pill-fg/10 hover:text-pill-fg aria-pressed:text-white"
                        style={draft.icon === icon ? { background: draft.color } : undefined}
                    >
                        {createElement(SUBSCRIPTION_ICONS[icon].icon, { className: "size-3.5" })}
                    </button>
                ))}
            </div>
            <div className="flex items-center justify-end gap-2">
                <Button type="button" size="sm" variant="ghost" onPress={onDone} className="h-7 gap-1 px-3 text-xs text-pill-fg/60">
                    <X className="size-3.5" />
                    Cancelar
                </Button>
                <Button type="submit" size="sm" isDisabled={!valid} className="h-7 gap-1.5 rounded-lg bg-pill-accent px-3 text-xs text-pill-on-accent">
                    <Check className="size-3.5" />
                    {editing ? "Guardar" : "Añadir"}
                </Button>
            </div>
        </form>
    );
}

// --- La lista ------------------------------------------------------------------------------------

function SubscriptionRow({ sub, onEdit }: { sub: Subscription; onEdit: () => void }) {
    const remove = useSubscriptionsStore((s) => s.remove);
    const setPaused = useSubscriptionsStore((s) => s.setPaused);
    const days = daysBetween(isoDate(new Date()), sub.nextCharge);
    const variant = earlyVariant(sub);

    // La tarjeta que te llegaría, ahora (de prueba: sus botones no cambian nada)
    const preview = () => {
        const v: SubscriptionVariant = days === 0 ? "today" : variant;
        showSubscriptionAlert({ type: "subscription", variant: v, sub: { ...cardData(sub), id: `test-${sub.id}` }, interactive: v !== "today" }, true);
    };

    return (
        <div className={`group flex items-center gap-3 px-3 py-2.5 text-xs ${sub.paused ? "opacity-50" : ""}`}>
            <span className="flex size-8 shrink-0 items-center justify-center rounded-[10px] text-white" style={{ background: sub.color }}>
                {createElement(iconOf(sub.icon), { className: "size-4", strokeWidth: 2.2 })}
            </span>
            <div className="min-w-0 flex-1 leading-tight">
                <p className="flex items-center gap-1.5 truncate text-pill-fg/85">
                    <span className="truncate font-medium">{sub.name}</span>
                    {sub.trialDays && <span className="rounded-full bg-rose-400/15 px-1.5 text-[9px] font-semibold text-rose-400">PRUEBA</span>}
                    {variant === "price" && (
                        <span className="flex items-center gap-0.5 rounded-full bg-amber-400/15 px-1.5 text-[9px] font-semibold text-amber-500">
                            <TrendingUp className="size-2.5" /> PRECIO NUEVO
                        </span>
                    )}
                </p>
                <p className="truncate text-[10px] tabular-nums text-pill-fg/45">
                    {sub.paused ? "En pausa · " : ""}
                    {longDate(sub.nextCharge)} ({relativeDay(days).toLowerCase()}) · {formatMoney(sub.amount, sub.currency)} · {CYCLE_LABEL[sub.cycle].toLowerCase()}
                </p>
            </div>
            <div className="flex shrink-0 items-center gap-0.5 opacity-60 transition-opacity focus-within:opacity-100 group-hover:opacity-100">
                <Button isIconOnly variant="ghost" size="sm" aria-label={`Ver el aviso de ${sub.name}`} onPress={preview} className="size-7 min-w-0 text-pill-fg/50 hover:text-pill-fg">
                    <BellRing className="size-3.5" />
                </Button>
                <Button isIconOnly variant="ghost" size="sm" aria-label={sub.paused ? `Reanudar ${sub.name}` : `Pausar ${sub.name}`} onPress={() => setPaused(sub.id, !sub.paused)} className="size-7 min-w-0 text-pill-fg/50 hover:text-pill-fg">
                    {sub.paused ? <Play className="size-3.5" /> : <Pause className="size-3.5" />}
                </Button>
                <Button isIconOnly variant="ghost" size="sm" aria-label={`Editar ${sub.name}`} onPress={onEdit} className="size-7 min-w-0 text-pill-fg/50 hover:text-pill-fg">
                    <Pen className="size-3.5" />
                </Button>
                <Button isIconOnly variant="ghost" size="sm" aria-label={`Quitar ${sub.name}`} onPress={() => remove(sub.id)} className="size-7 min-w-0 text-pill-fg/40 hover:text-red-400">
                    <Trash2 className="size-3.5" />
                </Button>
            </div>
        </div>
    );
}

export function SubscriptionsSection() {
    const subscriptions = useSubscriptionsStore((s) => s.subscriptions);
    const settings = useSubscriptionsStore((s) => s.settings);
    const setSettings = useSubscriptionsStore((s) => s.setSettings);
    // null: cerrado; "new": añadiendo; si no, el id de la que se edita
    const [editor, setEditor] = useState<string | null>(null);

    const sorted = [...subscriptions].sort((a, b) => Number(!!a.paused) - Number(!!b.paused) || a.nextCharge.localeCompare(b.nextCharge));
    const active = subscriptions.filter((s) => !s.paused);
    const perMonth = (currency: Currency) => active.filter((s) => s.currency === currency).reduce((sum, s) => sum + monthlyCost(s), 0);
    const mxn = perMonth("MXN"), usd = perMonth("USD");
    const suggestions = useSubscriptionsStore((s) => s.suggestions);
    const editing = editor && editor !== "new" ? subscriptions.find((s) => s.id === editor) ?? null : null;
    // Añadiendo una que salió en el correo: el editor sale relleno para que revises la fecha
    const fromEmail = editor?.startsWith("email:") ? suggestions.find((x) => `email:${x.id}` === editor) ?? null : null;

    return (
        <div className="flex flex-col gap-4">
            <SectionHeader
                title="Suscripciones"
                description="Te avisan antes de cada cobro con una tarjeta en el centro de la pantalla"
                action={<ResetButton onPress={() => setSettings(DEFAULT_REMINDERS)} />}
            />

            {active.length > 0 && (
                <div className="flex items-baseline gap-2 rounded-xl bg-pill-fg/5 px-3 py-2.5">
                    <span className="text-lg font-semibold tabular-nums">{formatMoney(mxn)}</span>
                    <span className="text-[11px] text-pill-fg/50">
                        MXN al mes{usd > 0 && ` · ${formatMoney(usd)} USD`} · {active.length} {active.length === 1 ? "activa" : "activas"}
                    </span>
                </div>
            )}

            <SettingsGroup
                title="Tus suscripciones"
                action={
                    editor === null && (
                        <button type="button" onClick={() => setEditor("new")} className="flex items-center gap-1 text-[10px] font-medium text-pill-accent hover:underline">
                            <Plus className="size-3" /> Añadir
                        </button>
                    )
                }
            >
                {sorted.map((sub) =>
                    editor === sub.id ? (
                        <Editor key={sub.id} editing={editing} onDone={() => setEditor(null)} />
                    ) : (
                        <SubscriptionRow key={sub.id} sub={sub} onEdit={() => setEditor(sub.id)} />
                    ),
                )}
                {editor === "new" && <Editor editing={null} onDone={() => setEditor(null)} />}
                {fromEmail && <Editor key={fromEmail.id} editing={null} initial={draftFrom(fromEmail)} onDone={() => setEditor(null)} />}
                {subscriptions.length === 0 && editor === null && (
                    <button type="button" onClick={() => setEditor("new")} className="flex flex-col items-center gap-1 px-3 py-5 text-center text-[11px] text-pill-fg/45 hover:text-pill-fg">
                        <CreditCard className="size-4" />
                        Añade tus suscripciones: Netflix, Spotify, Game Pass…
                    </button>
                )}
            </SettingsGroup>

            {suggestions.length > 0 && (
                <SettingsGroup title="Encontradas en tu correo">
                    {suggestions.map((x) => (
                        <SuggestionRow key={x.id} suggestion={x} onAdd={() => setEditor(`email:${x.id}`)} />
                    ))}
                </SettingsGroup>
            )}

            <p className="px-1 text-[10px] leading-relaxed text-pill-fg/40">
                Cuando Nu te avisa de un cobro con el mismo nombre (cerca de su fecha), la suscripción pasa sola a la siguiente fecha y, si cambió el precio, te lo dice en el próximo aviso.
                Lo mismo con los correos de tus suscripciones, si conectas Gmail (abajo).
            </p>

            <div className="grid grid-cols-2 gap-4">
                <SettingsGroup title="Avisos">
                    <SettingsRow label="Avisar de los cobros" hint="Con la tarjeta del centro" icon={Power}>
                        <SettingsSwitch label="Avisar de los cobros" isSelected={settings.enabled} onChange={(enabled) => setSettings({ enabled })} />
                    </SettingsRow>
                    <SettingsRow label="Hora del aviso" hint={hourLabel(settings.hour)} icon={AlarmClock} isDisabled={!settings.enabled}>
                        <SettingsSlider label="Hora del aviso" value={settings.hour} minValue={6} maxValue={22} onChange={(hour) => setSettings({ hour })} format={hourLabel} isDisabled={!settings.enabled} className="w-28" />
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
                </SettingsGroup>
                <SettingsGroup title="Más">
                    <SettingsRow label="Resumen del lunes" hint="Si hay 2 o más cobros en la semana" icon={CalendarDays} isDisabled={!settings.enabled}>
                        <SettingsSwitch label="Resumen del lunes" isSelected={settings.weeklySummary} onChange={(weeklySummary) => setSettings({ weeklySummary })} isDisabled={!settings.enabled} />
                    </SettingsRow>
                    <SettingsRow label="El día del cobro, también jugando" hint="Con No molestar; los demás esperan" icon={Gamepad2} isDisabled={!settings.enabled}>
                        <SettingsSwitch label="El día del cobro, también con No molestar" isSelected={settings.todayInDnd} onChange={(todayInDnd) => setSettings({ todayInDnd })} isDisabled={!settings.enabled} />
                    </SettingsRow>
                </SettingsGroup>
            </div>

            <EmailGroup />

            <SettingsGroup title="Probar las tarjetas">
                <div className="flex flex-wrap gap-1.5 p-3">
                    {TESTS.map((test) => (
                        <Button key={test.label} variant="secondary" size="sm" onPress={test.run} className="h-7 gap-1.5 px-3 text-xs">
                            <Sparkles className="size-3.5" />
                            {test.label}
                        </Button>
                    ))}
                </div>
            </SettingsGroup>
        </div>
    );
}

// --- Desde el correo -------------------------------------------------------------------------------

function draftFrom(x: EmailSuggestion): SubscriptionDraft {
    return {
        ...EMPTY(),
        name: x.name,
        amount: x.amount ?? 0,
        currency: x.currency,
        cycle: x.cycle ?? "monthly",
        nextCharge: x.nextCharge ?? EMPTY().nextCharge,
        color: x.color,
        icon: x.icon,
        trialDays: x.trialDays ?? undefined,
    };
}

function SuggestionRow({ suggestion: x, onAdd }: { suggestion: EmailSuggestion; onAdd: () => void }) {
    const drop = useSubscriptionsStore((s) => s.dropSuggestion);
    const detail = [
        EMAIL_KIND_LABEL[x.kind],
        x.amount !== null ? formatMoney(x.amount, x.currency) : null,
        x.cycle ? CYCLE_LABEL[x.cycle].toLowerCase() : null,
        x.nextCharge ? `próximo cobro ${longDate(x.nextCharge).toLowerCase()}` : "sin fecha",
    ].filter(Boolean).join(" · ");
    return (
        <div className="flex items-center gap-3 px-3 py-2.5 text-xs">
            <span className="flex size-8 shrink-0 items-center justify-center rounded-[10px] text-white" style={{ background: x.color }}>
                {createElement(iconOf(x.icon), { className: "size-4", strokeWidth: 2.2 })}
            </span>
            <div className="min-w-0 flex-1 leading-tight">
                <p className="truncate font-medium text-pill-fg/85">{x.name}</p>
                <p className="truncate text-[10px] tabular-nums text-pill-fg/45">{detail}</p>
            </div>
            <Button size="sm" onPress={onAdd} className="h-7 gap-1 rounded-lg bg-pill-accent px-2.5 text-xs text-pill-on-accent">
                <Plus className="size-3.5" />
                Añadir
            </Button>
            <Button size="sm" variant="ghost" onPress={() => drop(x.id, true)} className="h-7 px-2 text-xs text-pill-fg/50 hover:text-pill-fg">
                No es mía
            </Button>
        </div>
    );
}

function EmailGroup() {
    const projectUrl = useCloudStore((s) => s.projectUrl);
    const [copied, setCopied] = useState<"script" | "url" | null>(null);
    const [sample, setSample] = useState("");
    const [domain, setDomain] = useState("");

    const copy = (what: "script" | "url", text: string) => {
        navigator.clipboard.writeText(text).then(
            () => {
                setCopied(what);
                setTimeout(() => setCopied(null), 1500);
            },
            (err) => console.error("[suscripciones] no se pudo copiar", err),
        );
    };

    // La prueba: la primera línea es el asunto; el resto, el cuerpo
    const [subject, ...rest] = sample.trim().split("\n");
    const parsed = sample.trim()
        ? parseSubscriptionEmail({ subject: subject ?? "", text: rest.join(" "), domain: domain.trim().toLowerCase(), sender: "", date: isoDate(new Date()) })
        : null;

    return (
        <SettingsGroup title="Desde el correo (Gmail)">
            <div className="flex flex-col gap-2 px-3 py-2.5 text-[11px] leading-relaxed text-pill-fg/55">
                <p className="flex items-center gap-1.5 font-medium text-pill-fg/75">
                    <Mail className="size-3.5" /> Un script de Google revisa tu Gmail cada hora
                </p>
                <p>
                    Busca los recibos, renovaciones, cambios de precio y fines de prueba de tus suscripciones y los manda al dock por tu proyecto de Supabase
                    (como los avisos del teléfono). Corre en tu cuenta de Google, aunque la PC esté apagada; de cada correo solo manda el remitente, la fecha,
                    el asunto y las frases con montos o fechas. Los pasos están en el README («Suscripciones desde el correo»):
                </p>
                <ol className="list-decimal pl-4">
                    <li>En script.google.com crea un proyecto y pega el script.</li>
                    <li>En <b className="text-pill-fg/75">Configuración del proyecto › Propiedades del script</b> añade DOCK_URL (la de abajo) y DOCK_TOKEN (tu DOCK_SEND_TOKEN).</li>
                    <li>Ejecuta <code>probarConexion</code>, luego <code>instalar</code> y, si quieres, <code>importarHistorial</code> (últimos 60 días).</li>
                </ol>
                <p>
                    ¿Tienes otra cuenta, como Outlook? Crea en ella una regla que reenvíe o redirija esos correos a este Gmail: el script lee el remitente y la
                    fecha del correo original.
                </p>
                <div className="flex flex-wrap gap-1.5">
                    <Button size="sm" variant="secondary" onPress={() => copy("script", emailScript)} className="h-7 gap-1.5 px-3 text-xs">
                        {copied === "script" ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
                        Copiar el script
                    </Button>
                    {projectUrl && (
                        <Button size="sm" variant="secondary" onPress={() => copy("url", sendFunctionUrl(projectUrl))} className="h-7 gap-1.5 px-3 text-xs">
                            {copied === "url" ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
                            Copiar DOCK_URL
                        </Button>
                    )}
                </div>
                {!projectUrl && <p className="text-amber-500">Primero conecta Supabase en Configuración › Nube.</p>}
            </div>
            <div className="flex flex-col gap-1.5 px-3 py-2.5">
                <p className="flex items-center gap-1.5 text-[11px] font-medium text-pill-fg/75">
                    <MailSearch className="size-3.5" /> Prueba con un correo
                </p>
                <div className="flex gap-2">
                    <textarea
                        value={sample}
                        onChange={(e) => setSample(e.target.value)}
                        rows={3}
                        placeholder={"Pega el asunto en la primera línea y el texto debajo:\nTu recibo de Netflix\nTotal: $299.00 MXN. Tu próximo cobro será el 20 de enero."}
                        aria-label="Texto de un correo de prueba"
                        className={`${field} flex-1 resize-none`}
                    />
                    <input value={domain} onChange={(e) => setDomain(e.target.value)} placeholder="netflix.com" aria-label="Dominio del remitente" className={`${field} w-28 self-start`} />
                </div>
                {sample.trim() && (
                    <p className={`text-[11px] ${parsed ? "text-pill-fg/80" : "text-pill-fg/40"}`}>
                        {parsed ? describeEmailEvent(parsed) : "No parece un correo de suscripción (se ignoraría)."}
                    </p>
                )}
            </div>
        </SettingsGroup>
    );
}
