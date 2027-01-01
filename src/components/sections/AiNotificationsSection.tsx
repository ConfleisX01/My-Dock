import { createElement, useState } from "react";
import { BellRing, Braces, Clock, Filter, Gauge, History, Moon, Play, Send, ShieldCheck, Sparkles, Timer, Volume2 } from "lucide-react";
import { Button } from "@heroui/react";
import { AI_LOOK } from "@/lib/ai-look";
import { AI_EXAMPLES, CATEGORY_LABEL, PLACE_LABEL, PRIORITY_LABEL, type AiDraft, type AiResult } from "@/lib/ai-notifications";
import { dock } from "@/lib/settings-link";
import { DEFAULT_AI_NOTIFICATIONS, useSettingsStore } from "@/stores/settings.store";
import { AI_CATEGORIES, AI_PLACES, type AiCategory, type AiPlace, type AiPriority } from "@/types/ai";
import { CopyButton } from "./PhoneConnection";
import { GoTo, PageActions, ResetButton, Segmented, SettingsGroup, SettingsRow, SettingsSlider, SettingsSwitch } from "./SettingsControls";

const field = "min-w-0 rounded-lg bg-pill-fg/5 px-2.5 py-1.5 text-xs outline-none placeholder:text-pill-fg/30 focus:bg-pill-fg/10";

const FORMAT = `POST http://127.0.0.1:47210/api/notify
Authorization: Bearer TU_TOKEN
Content-Type: application/json

{
  "title": "Vas rápido con la comida este mes",
  "message": "Llevas $2,450 y quedan 9 días.",
  "category": "finanzas",
  "priority": "normal",
  "model": "qwen3.5:9b",
  "confidence": 0.82,
  "ttlMinutes": 30,
  "action": { "label": "Ver mis gastos", "open": "expenses" }
}`;

const RESPONSE = `{ "ok": true, "id": "ai-…", "shown": true }
{ "ok": true, "id": "ai-…", "shown": false, "reason": "Horas de silencio (23:00–08:00; solo pasan los de prioridad alta)" }`;

const PRIORITIES: { value: AiPriority; label: string }[] = [
    { value: "baja", label: "Baja" },
    { value: "normal", label: "Normal" },
    { value: "alta", label: "Alta" },
];

/** La categoría con su color y su icono */
function CategoryTile({ category }: { category: AiCategory }) {
    const look = AI_LOOK[category];
    return (
        <span className="flex size-7 shrink-0 items-center justify-center rounded-lg" style={{ background: `rgba(${look.rgb},.16)`, color: `rgb(${look.rgb})` }}>
            {createElement(look.icon, { className: "size-3.5" })}
        </span>
    );
}

function ResultLine({ result }: { result: AiResult | "error" | null }) {
    if (!result) return null;
    if (result === "error") return <p className="px-3 pb-3 text-[11px] text-amber-500">No se pudo pedir al dock (¿está abierto?).</p>;
    return (
        <p className={`px-3 pb-3 text-[11px] ${result.shown ? "text-emerald-500" : "text-amber-500"}`}>
            {result.shown ? "Salió en el monitor del dock." : `No salió: ${result.reason ?? "sin motivo"}.`}
        </p>
    );
}

/**
 * Configuración › Avisos de IA: una categoría nueva de tarjetas del monitor del dock (como las del
 * banco y los paquetes) que manda la IA local con POST /api/notify. Cuáles salen, probarlas con
 * ejemplos o con uno tuyo, y el formato para la IA (src/lib/ai-notifications.ts)
 */
export function AiNotificationsSection() {
    const s = useSettingsStore((st) => st.aiNotifications);
    const set = useSettingsStore((st) => st.setAiNotifications);
    const [filters, setFilters] = useState(true);
    const [result, setResult] = useState<AiResult | "error" | null>(null);
    const [draft, setDraft] = useState<{ title: string; message: string; category: AiCategory; priority: AiPriority; open: AiPlace | "" }>({
        title: "",
        message: "",
        category: "otro",
        priority: "normal",
        open: "",
    });
    const off = !s.enabled;
    const hasCards = Boolean(window.dockApi?.alert);

    const send = (example: AiDraft) => {
        setResult(null);
        dock.showTestAiNotification(example, !filters).then(setResult, () => setResult("error"));
    };
    const sendDraft = () => {
        const title = draft.title.trim();
        const message = draft.message.trim();
        if (!title || !message) return;
        send({
            title,
            message,
            category: draft.category,
            priority: draft.priority,
            model: "prueba",
            action: draft.open ? { label: PLACE_LABEL[draft.open], open: draft.open } : undefined,
        });
    };
    const toggleCategory = (category: AiCategory, on: boolean) =>
        set({ muted: on ? s.muted.filter((c) => c !== category) : [...new Set([...s.muted, category])] });

    return (
        <div className="flex flex-col gap-4 pb-1">
            <PageActions>
                <ResetButton onPress={() => set(DEFAULT_AI_NOTIFICATIONS)} />
            </PageActions>

            <p className="px-1 text-xs leading-relaxed text-pill-fg/60">
                Sugerencias de tu IA local en una tarjeta del monitor del dock, como las del banco y los paquetes: un gasto que se dispara, un paquete que
                llega hoy, la luz que sigue fría de noche… La IA las manda con <code className="font-mono text-[11px]">POST /api/notify</code> (con la API de
                IA local encendida) y aquí decides cuáles salen. La IA recibe la respuesta: si salió y, si no, por qué.
            </p>
            {!hasCards && <p className="px-1 text-xs text-amber-500">Solo en la app de escritorio: aquí se guardan los ajustes, pero no hay tarjetas que mostrar.</p>}

            <SettingsGroup title="Avisos" action={<GoTo section="ai-api">IA local</GoTo>}>
                <SettingsRow label="Avisos de la IA" hint="Si se apagan, la IA recibe «no salió» y por qué" icon={BellRing}>
                    <SettingsSwitch label="Mostrar los avisos de la IA" isSelected={s.enabled} onChange={(enabled) => set({ enabled })} />
                </SettingsRow>
                <SettingsRow label="Cuánto se ven" icon={Timer} isDisabled={off}>
                    <SettingsSlider label="Segundos en pantalla" value={Math.round(s.durationMs / 1000)} minValue={5} maxValue={40} isDisabled={off} format={(v) => `${v} s`} onChange={(v) => set({ durationMs: v * 1000 })} />
                </SettingsRow>
                <SettingsRow label="Prioridad mínima" hint="Los de menos prioridad no salen" icon={Filter} isDisabled={off}>
                    <Segmented<AiPriority> label="Prioridad mínima de los avisos" value={s.minPriority} isDisabled={off} onChange={(minPriority) => set({ minPriority })} options={PRIORITIES} />
                </SettingsRow>
                <SettingsRow label="Confianza mínima" hint="Lo seguro que dice estar el modelo (los que no lo dicen, pasan)" icon={Gauge} isDisabled={off}>
                    <SettingsSlider label="Confianza mínima" value={Math.round(s.minConfidence * 100)} minValue={0} maxValue={95} step={5} isDisabled={off} format={(v) => `${v} %`} onChange={(v) => set({ minConfidence: v / 100 })} />
                </SettingsRow>
                <SettingsRow label="Como mucho por hora" hint="Para que no se vuelva pesada (también cuentan los de prioridad alta)" icon={ShieldCheck} isDisabled={off}>
                    <SettingsSlider label="Avisos por hora como máximo" value={s.maxPerHour} minValue={1} maxValue={20} isDisabled={off} onChange={(maxPerHour) => set({ maxPerHour })} />
                </SettingsRow>
                <SettingsRow label="Sonido" hint="El de tus notificaciones" icon={Volume2} isDisabled={off}>
                    <SettingsSwitch label="Sonido con los avisos de la IA" isSelected={s.sound} isDisabled={off} onChange={(sound) => set({ sound })} />
                </SettingsRow>
                <SettingsRow label="Guardarlos en tus notificaciones" hint="Como «IA local»; también los que se callaron por No molestar o las horas de silencio" icon={History} isDisabled={off}>
                    <SettingsSwitch label="Guardar los avisos de la IA en las notificaciones" isSelected={s.history} isDisabled={off} onChange={(history) => set({ history })} />
                </SettingsRow>
            </SettingsGroup>

            <SettingsGroup title="Silencio">
                <SettingsRow label="Respetar No molestar" hint="Con No molestar (o el Modo juego), solo los de prioridad alta" icon={Moon} isDisabled={off}>
                    <SettingsSwitch label="Los avisos de la IA respetan No molestar" isSelected={s.respectDnd} isDisabled={off} onChange={(respectDnd) => set({ respectDnd })} />
                </SettingsRow>
                <SettingsRow label="Horas de silencio" hint="Entre esas horas, solo los de prioridad alta" icon={Clock} isDisabled={off}>
                    <input type="time" value={s.quietFrom} disabled={off || !s.quietHours} onChange={(e) => e.target.value && set({ quietFrom: e.target.value })} aria-label="Desde" className={`${field} w-30 scheme-dark`} />
                    <span className="text-pill-fg/40">a</span>
                    <input type="time" value={s.quietTo} disabled={off || !s.quietHours} onChange={(e) => e.target.value && set({ quietTo: e.target.value })} aria-label="Hasta" className={`${field} w-30 scheme-dark`} />
                    <SettingsSwitch label="Horas de silencio para los avisos de la IA" isSelected={s.quietHours} isDisabled={off} onChange={(quietHours) => set({ quietHours })} />
                </SettingsRow>
            </SettingsGroup>

            <SettingsGroup title="Categorías">
                {AI_CATEGORIES.map((category) => (
                    <div key={category} className={`flex min-h-12 items-center justify-between gap-3 px-3 py-2 text-xs transition-opacity ${off ? "opacity-40" : ""}`}>
                        <div className="flex min-w-0 items-center gap-2.5">
                            <CategoryTile category={category} />
                            <div className="min-w-0">
                                <p className="truncate text-pill-fg/85">{CATEGORY_LABEL[category]}</p>
                                <p className="truncate font-mono text-[10px] text-pill-fg/40">"category": "{category}"</p>
                            </div>
                        </div>
                        <SettingsSwitch label={`Avisos de ${CATEGORY_LABEL[category].toLowerCase()}`} isSelected={!s.muted.includes(category)} isDisabled={off} onChange={(on) => toggleCategory(category, on)} />
                    </div>
                ))}
            </SettingsGroup>

            <SettingsGroup
                title="Probar"
                action={
                    <label className="flex items-center gap-2 text-[11px] text-pill-fg/55">
                        Con los filtros
                        <SettingsSwitch label="Probar con los filtros de arriba" isSelected={filters} onChange={setFilters} />
                    </label>
                }
            >
                <div className="flex flex-wrap gap-1.5 p-3">
                    {AI_EXAMPLES.map((example) => (
                        <Button key={example.category} variant="secondary" size="sm" isDisabled={!hasCards} onPress={() => send(example)} className="h-7 gap-1.5 px-3 text-xs">
                            {createElement(AI_LOOK[example.category].icon, { className: "size-3.5", style: { color: `rgb(${AI_LOOK[example.category].rgb})` } })}
                            {CATEGORY_LABEL[example.category]}
                            {example.priority === "alta" && <span className="text-[10px] text-pill-fg/45">· alta</span>}
                        </Button>
                    ))}
                </div>
                <ResultLine result={result} />
                <div className="flex flex-col gap-2 border-t border-pill-fg/5 p-3">
                    <p className="flex items-center gap-1.5 text-[11px] font-medium text-pill-fg/70">
                        <Sparkles className="size-3.5" /> Uno tuyo
                    </p>
                    <input value={draft.title} maxLength={90} onChange={(e) => setDraft((d) => ({ ...d, title: e.target.value }))} placeholder="Título («Lluvia por la tarde»)" aria-label="Título del aviso" className={field} />
                    <textarea
                        value={draft.message}
                        maxLength={320}
                        rows={2}
                        onChange={(e) => setDraft((d) => ({ ...d, message: e.target.value }))}
                        placeholder="Lo que dice («Hay 80 % de probabilidad a partir de las 5:00 p. m.»)"
                        aria-label="Texto del aviso"
                        className={`${field} min-h-14 resize-y py-2`}
                    />
                    <div className="flex flex-wrap items-center gap-2">
                        <select value={draft.category} onChange={(e) => setDraft((d) => ({ ...d, category: e.target.value as AiCategory }))} aria-label="Categoría" className={`${field} scheme-dark`}>
                            {AI_CATEGORIES.map((c) => (
                                <option key={c} value={c}>
                                    {CATEGORY_LABEL[c]}
                                </option>
                            ))}
                        </select>
                        <Segmented<AiPriority> label="Prioridad del aviso" value={draft.priority} onChange={(priority) => setDraft((d) => ({ ...d, priority }))} options={PRIORITIES.map((p) => ({ value: p.value, label: PRIORITY_LABEL[p.value] }))} />
                        <select value={draft.open} onChange={(e) => setDraft((d) => ({ ...d, open: e.target.value as AiPlace | "" }))} aria-label="Lo que abre su botón" className={`${field} scheme-dark`}>
                            <option value="">Sin botón</option>
                            {AI_PLACES.map((p) => (
                                <option key={p} value={p}>
                                    Botón: {PLACE_LABEL[p]}
                                </option>
                            ))}
                        </select>
                        <Button size="sm" variant="primary" isDisabled={!hasCards || !draft.title.trim() || !draft.message.trim()} onPress={sendDraft} className="ml-auto h-7 gap-1.5 px-3 text-xs">
                            <Send className="size-3.5" /> Enviar
                        </Button>
                    </div>
                </div>
            </SettingsGroup>

            <SettingsGroup title="Formato (para tu IA)">
                <div className="flex flex-col gap-2 p-3">
                    <p className="text-[11px] leading-relaxed text-pill-fg/55">
                        <b className="text-pill-fg/80">title</b> (hasta 90 letras) y <b className="text-pill-fg/80">message</b> (hasta 320) son obligatorios.{" "}
                        <b className="text-pill-fg/80">category</b>: {AI_CATEGORIES.join(", ")}. <b className="text-pill-fg/80">priority</b>: baja, normal o alta.
                        Opcionales: <b className="text-pill-fg/80">model</b>, <b className="text-pill-fg/80">confidence</b> (0–1),{" "}
                        <b className="text-pill-fg/80">ttlMinutes</b> y <b className="text-pill-fg/80">action</b> con <b className="text-pill-fg/80">open</b>: {AI_PLACES.join(", ")}.
                    </p>
                    <div className="relative">
                        <pre className="overflow-auto rounded-lg bg-pill-fg/5 p-2.5 pr-10 font-mono text-[10.5px] leading-relaxed text-pill-fg/70">{FORMAT}</pre>
                        <span className="absolute right-1.5 top-1.5">
                            <CopyButton text={FORMAT} label="Copiar el formato" />
                        </span>
                    </div>
                    <p className="flex items-center gap-1.5 text-[10px] font-medium text-pill-fg/50">
                        <Braces className="size-3" /> La respuesta
                    </p>
                    <pre className="whitespace-pre-wrap break-words rounded-lg bg-pill-fg/5 p-2.5 font-mono text-[10.5px] leading-relaxed text-pill-fg/70">{RESPONSE}</pre>
                    <p className="flex items-center gap-1.5 text-[10px] text-pill-fg/40">
                        <Play className="size-3" /> Como mucho 20 avisos por minuto a la API; lo demás lo deciden los ajustes de arriba.
                    </p>
                </div>
            </SettingsGroup>
        </div>
    );
}
