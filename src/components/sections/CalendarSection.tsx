import { useState, type FormEvent } from "react";
import { AlertCircle, BellRing, CalendarDays, Check, Link2, LoaderCircle, RefreshCw, Trash2 } from "lucide-react";
import { Button } from "@heroui/react";
import { formatAgo } from "@/components/notification/accent";
import { syncFeeds } from "@/hooks/useCalendar";
import { FEED_COLORS, useCalendarStore, type CalendarFeed } from "@/stores/calendar.store";
import { SectionHeader } from "./SectionHeader";
import { Segmented, SettingsGroup, SettingsRow, SettingsSwitch } from "./SettingsControls";

function FeedRow({ feed }: { feed: CalendarFeed }) {
    const updateFeed = useCalendarStore((s) => s.updateFeed);
    const removeFeed = useCalendarStore((s) => s.removeFeed);
    const count = useCalendarStore((s) => s.cache[feed.id]?.length ?? 0);
    const [syncing, setSyncing] = useState(false);

    const sync = async () => {
        setSyncing(true);
        await syncFeeds(feed.id);
        setSyncing(false);
    };

    return (
        <div className="flex items-center gap-3 px-3 py-2.5 text-xs">
            <span className="size-3 shrink-0 rounded-full" style={{ background: feed.color }} />
            <div className="min-w-0 flex-1">
                <p className="truncate text-pill-fg/85">{feed.name}</p>
                <p className={`flex items-center gap-1 truncate text-[10px] ${feed.error ? "text-amber-500" : "text-pill-fg/40"}`}>
                    {feed.error ? (
                        <>
                            <AlertCircle className="size-3 shrink-0" />
                            {feed.error}
                        </>
                    ) : feed.syncedAt ? (
                        `${count} eventos · actualizado ${formatAgo(feed.syncedAt)}`
                    ) : (
                        "Sin descargar todavía"
                    )}
                </p>
            </div>
            <Button isIconOnly variant="ghost" size="sm" aria-label={`Actualizar ${feed.name}`} onPress={() => void sync()} isDisabled={syncing} className="size-7 min-w-0 text-pill-fg/50 hover:text-pill-fg">
                {syncing ? <LoaderCircle className="size-3.5 animate-spin" /> : <RefreshCw className="size-3.5" />}
            </Button>
            <SettingsSwitch label={`Mostrar ${feed.name}`} isSelected={feed.enabled} onChange={(enabled) => updateFeed(feed.id, { enabled })} />
            <Button isIconOnly variant="ghost" size="sm" aria-label={`Quitar ${feed.name}`} onPress={() => removeFeed(feed.id)} className="size-7 min-w-0 text-pill-fg/40 hover:text-red-400">
                <Trash2 className="size-3.5" />
            </Button>
        </div>
    );
}

function AddFeed() {
    const feeds = useCalendarStore((s) => s.feeds);
    const addFeed = useCalendarStore((s) => s.addFeed);
    const [name, setName] = useState("");
    const [url, setUrl] = useState("");
    const [color, setColor] = useState(FEED_COLORS[feeds.length % FEED_COLORS.length]);
    const valid = /^(https?|webcals?):\/\/\S+$/i.test(url.trim());

    const submit = (e: FormEvent) => {
        e.preventDefault();
        if (!valid) return;
        addFeed({ name: name.trim() || "Calendario", url: url.trim(), color });
        setName("");
        setUrl("");
        setColor(FEED_COLORS[(feeds.length + 1) % FEED_COLORS.length]);
        // La sincronización empieza sola (useCalendar vigila la lista de calendarios)
    };

    const field = "min-w-0 rounded-lg bg-pill-fg/5 px-2.5 py-1.5 text-xs outline-none placeholder:text-pill-fg/30 focus:bg-pill-fg/10";

    return (
        <form onSubmit={submit} className="flex flex-col gap-2 p-3">
            <div className="flex gap-2">
                <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Nombre (Trabajo, Personal…)" aria-label="Nombre del calendario" className={`${field} w-44`} />
                <input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://… o webcal://… (.ics)" aria-label="Dirección iCal del calendario" className={`${field} flex-1`} />
            </div>
            <div className="flex items-center gap-2">
                {FEED_COLORS.map((c) => (
                    <button
                        key={c}
                        type="button"
                        aria-label={`Color ${c}`}
                        aria-pressed={color === c}
                        onClick={() => setColor(c)}
                        className="flex size-5 items-center justify-center rounded-full ring-offset-2 ring-offset-(--panel-bg) aria-pressed:ring-2 aria-pressed:ring-pill-fg/60"
                        style={{ background: c }}
                    >
                        {color === c && <Check className="size-3 text-black/70" strokeWidth={3} />}
                    </button>
                ))}
                <span className="flex-1" />
                <Button type="submit" size="sm" isDisabled={!valid} className="h-7 gap-1.5 rounded-lg bg-pill-accent px-3 text-xs text-pill-on-accent">
                    <Link2 className="size-3.5" />
                    Conectar
                </Button>
            </div>
        </form>
    );
}

export function CalendarSection() {
    const feeds = useCalendarStore((s) => s.feeds);
    const lead = useCalendarStore((s) => s.alertLeadMin);
    const setAlertLead = useCalendarStore((s) => s.setAlertLead);

    return (
        <div className="flex flex-col gap-4">
            <SectionHeader title="Calendario" description="Tus eventos en la píldora del calendario y avisos antes de que empiecen" />

            <SettingsGroup title="Calendarios conectados">
                {feeds.map((feed) => <FeedRow key={feed.id} feed={feed} />)}
                <AddFeed />
            </SettingsGroup>

            <div className="rounded-xl bg-pill-fg/5 px-3 py-2.5 text-[11px] leading-relaxed text-pill-fg/55">
                <p className="mb-1 flex items-center gap-1.5 font-medium text-pill-fg/75">
                    <CalendarDays className="size-3.5" /> Dónde está la dirección iCal
                </p>
                <p><b className="text-pill-fg/80">Google Calendar:</b> Configuración › tu calendario › Integrar el calendario › «Dirección secreta en formato iCal».</p>
                <p><b className="text-pill-fg/80">Outlook:</b> Configuración › Calendario › Calendarios compartidos › Publicar un calendario › enlace ICS.</p>
                <p className="mt-1 text-pill-fg/40">Es privada: quien la tenga puede ver tu calendario. Se guarda solo en este equipo; se actualiza cada 30 min.</p>
            </div>

            <SettingsGroup title="Avisos">
                <SettingsRow label="Avisar antes de cada evento" hint="En la isla, con sonido (los de todo el día no avisan)" icon={BellRing}>
                    <Segmented<number>
                        label="Minutos de antelación"
                        value={lead}
                        onChange={setAlertLead}
                        options={[
                            { value: 0, label: "No" },
                            ...[5, 10, 15, 30].map((m) => ({ value: m, label: `${m} min` })),
                        ]}
                    />
                </SettingsRow>
            </SettingsGroup>
        </div>
    );
}
