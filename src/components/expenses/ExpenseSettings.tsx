import { useState, type KeyboardEvent } from "react";
import { BellRing, CalendarRange, DollarSign, Eye, FileDown, FolderOpen, Landmark, Trash2, Wallet, WalletCards, X } from "lucide-react";
import { Button } from "@heroui/react";
import { SettingsGroup, SettingsRow, SettingsSlider, SettingsSwitch } from "@/components/sections/SettingsControls";
import { exportExpenses } from "@/hooks/useExpenses";
import { BANKS, bankOf } from "@/lib/bank-movements";
import { categoriesFor, categoryOf, money, type CategoryId, type Entry } from "@/lib/expenses";
import { useExpensesStore } from "@/stores/expenses.store";
import { useNotificationStore } from "@/stores/notification.store";
import { useSettingsStore } from "@/stores/settings.store";
import { CategoryIcon } from "./CategoryIcon";
import { FIELD, parseAmount } from "./fields";

const blurOnEnter = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") e.currentTarget.blur();
};

/** El monto de un presupuesto: se guarda al salir del campo (vacío: sin límite) */
function BudgetInput({ label, value, onChange }: { label: string; value: number | undefined; onChange: (value: number | null) => void }) {
    const [text, setText] = useState(value ? String(value) : "");
    const save = () => {
        const amount = text.trim() ? parseAmount(text) : null;
        onChange(amount);
        setText(amount ? String(amount) : "");
    };
    return (
        <label className="flex items-center gap-1 text-[11px] text-pill-fg/40">
            $
            <input
                value={text}
                onChange={(e) => setText(e.target.value)}
                onBlur={save}
                onKeyDown={blurOnEnter}
                inputMode="decimal"
                placeholder="Sin límite"
                aria-label={`Presupuesto: ${label}`}
                className={`${FIELD} w-24 text-right tabular-nums`}
            />
        </label>
    );
}

/** Cuánto quieres gastar en el mes, en total y por categoría (las que usas, o todas) */
export function BudgetsGroup({ spent }: { spent: Map<CategoryId, number> }) {
    const budgets = useExpensesStore((s) => s.budgets);
    const setBudget = useExpensesStore((s) => s.setBudget);
    const [all, setAll] = useState(false);
    const shown = categoriesFor("out").filter((c) => all || budgets[c.id] || (spent.get(c.id) ?? 0) > 0);

    return (
        <SettingsGroup
            title="Presupuestos del mes"
            action={
                <button type="button" onClick={() => setAll(!all)} className="text-[10px] font-medium text-pill-accent hover:underline">
                    {all ? "Solo las que usas" : "Todas las categorías"}
                </button>
            }
        >
            <SettingsRow label="Todo el mes" hint="Lo que quieres gastar en total (la línea de la gráfica)" icon={Wallet}>
                <BudgetInput key={`total:${budgets.total ?? ""}`} label="todo el mes" value={budgets.total} onChange={(v) => setBudget("total", v)} />
            </SettingsRow>
            {shown.map((c) => (
                <SettingsRow key={c.id} label={c.name} hint={spent.get(c.id) ? `Llevas ${money(spent.get(c.id)!)}` : "Sin gastos aún"} icon={c.icon}>
                    <BudgetInput key={`${c.id}:${budgets[c.id] ?? ""}`} label={c.name} value={budgets[c.id]} onChange={(v) => setBudget(c.id, v)} />
                </SettingsRow>
            ))}
        </SettingsGroup>
    );
}

/** Qué se apunta, cuándo empieza tu mes, el dólar y dónde se ve */
export function OptionsGroup() {
    const settings = useExpensesStore((s) => s.settings);
    const setSettings = useExpensesStore((s) => s.setSettings);
    const apps = useNotificationStore((s) => s.apps);
    const rules = useSettingsStore((s) => s.notifications.rules);
    const [rate, setRate] = useState(settings.usdRate.toFixed(2));
    // Con qué nombre llega cada banco (en Android, Nu es «Nubank»)
    const banks = Object.values(BANKS).map((bank) => {
        const found = Object.entries(apps).find(([, app]) => bankOf({ source: app.name })?.id === bank.id);
        return { bank, key: found?.[0], app: found?.[1] };
    });
    const saveRate = () => {
        const value = parseAmount(rate);
        if (value !== null && value >= 1 && value <= 100) setSettings({ usdRate: value });
        setRate((value !== null && value >= 1 && value <= 100 ? value : settings.usdRate).toFixed(2));
    };
    const day = settings.startDay;

    return (
        <SettingsGroup title="Cómo se apuntan">
            <SettingsRow label="Apuntar los avisos de Nu y Klar" hint="Compras, transferencias, cargos y retiros, al llegar" icon={Landmark}>
                <SettingsSwitch label="Apuntar los avisos de Nu y Klar" isSelected={settings.enabled} onChange={(enabled) => setSettings({ enabled })} />
            </SettingsRow>
            <SettingsRow label="Tu mes empieza el día" hint={day === 1 ? "Del 1 al último día del mes" : `Del ${day} al ${day - 1} del mes siguiente (si cobras ese día)`} icon={CalendarRange}>
                <SettingsSlider label="Día en que empieza tu mes" value={day} minValue={1} maxValue={28} onChange={(startDay) => setSettings({ startDay })} format={(d) => `Día ${d}`} className="w-40" />
            </SettingsRow>
            <SettingsRow label="Tipo de cambio del dólar" hint="Para sumar en pesos lo que pagas en dólares" icon={DollarSign}>
                <label className="flex items-center gap-1 text-[11px] text-pill-fg/40">
                    $
                    <input value={rate} onChange={(e) => setRate(e.target.value)} onBlur={saveRate} onKeyDown={blurOnEnter} inputMode="decimal" aria-label="Pesos por dólar" className={`${FIELD} w-16 text-right tabular-nums`} />
                    por dólar
                </label>
            </SettingsRow>
            <SettingsRow label="Cuánto llevas, en la tarjeta del banco" hint="Si su categoría (o el mes) tiene presupuesto" icon={WalletCards}>
                <SettingsSwitch label="Cuánto llevas, en la tarjeta del banco" isSelected={settings.cardBudget} onChange={(cardBudget) => setSettings({ cardBudget })} />
            </SettingsRow>
            <SettingsRow label="Avisar al 80% y al pasarte" hint="Del presupuesto de una categoría o del mes, en la isla" icon={BellRing}>
                <SettingsSwitch label="Avisar al 80% y al pasarte" isSelected={settings.alerts} onChange={(alerts) => setSettings({ alerts })} />
            </SettingsRow>
            <SettingsRow label="Lo gastado, en la barra" hint="En la píldora Gastos; si no, solo el icono" icon={Eye}>
                <SettingsSwitch label="Lo gastado, en la barra" isSelected={settings.pillAmount} onChange={(pillAmount) => setSettings({ pillAmount })} />
            </SettingsRow>
            <div className="flex flex-col gap-1.5 px-3 py-2.5 text-[11px] leading-relaxed text-pill-fg/55">
                {banks.map(({ bank, key, app }) => (
                    <p key={bank.id}>
                        {app ? (
                            <>
                                {bank.name} llega como <b className="text-pill-fg/75">«{app.name}»</b> ({app.total} {app.total === 1 ? "aviso" : "avisos"} hasta ahora)
                                {key && (rules[key] === "quiet" || rules[key] === "ignore") ? ", en silencio: se apuntan igual." : "."}
                            </>
                        ) : (
                            `Aún no ha llegado ningún aviso de ${bank.name}.`
                        )}
                    </p>
                ))}
                <p>
                    Llegan con las notificaciones del teléfono (en su app, «Reenviar mis notificaciones»). Lo de efectivo apúntalo aquí o desde el buscador
                    (tecla Windows): «gasto 120 tacos», «ingreso 500 venta».
                </p>
            </div>
        </SettingsGroup>
    );
}

/** Las categorías que aprendió de ti, por comercio */
export function RulesGroup() {
    const rules = useExpensesStore((s) => s.rules);
    const forget = useExpensesStore((s) => s.forgetRule);
    const list = Object.entries(rules).sort(([a], [b]) => a.localeCompare(b));
    if (list.length === 0) return null;
    return (
        <SettingsGroup title="Lo que aprendió">
            {list.map(([key, category]) => (
                <div key={key} className="flex items-center gap-3 px-3 py-2 text-xs">
                    <CategoryIcon id={category} size="sm" />
                    <p className="min-w-0 flex-1 truncate">
                        <span className="text-pill-fg/85">«{key}»</span>
                        <span className="text-pill-fg/45"> va a {categoryOf(category).name}</span>
                    </p>
                    <button
                        type="button"
                        onClick={() => forget(key)}
                        aria-label={`Olvidar la regla de ${key}`}
                        className="flex size-6 items-center justify-center rounded-full text-pill-fg/40 hover:bg-pill-fg/10 hover:text-pill-fg"
                    >
                        <X className="size-3.5" />
                    </button>
                </div>
            ))}
            <p className="px-3 py-2 text-[10px] leading-relaxed text-pill-fg/40">
                Salen al cambiar la categoría de un movimiento. Olvidar una no cambia los que ya tienes.
            </p>
        </SettingsGroup>
    );
}

/** Exportar a CSV (el mes o todo) y borrar */
export function DataGroup({ periodEntries, label }: { periodEntries: Entry[]; label: string }) {
    const entries = useExpensesStore((s) => s.entries);
    const clear = useExpensesStore((s) => s.clear);
    const [saved, setSaved] = useState<string | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [sure, setSure] = useState(false);

    const save = async (list: Entry[], name: string) => {
        setError(null);
        try {
            const path = await exportExpenses(list, name);
            if (path) setSaved(path);
        } catch (err) {
            setError(err instanceof Error ? err.message : String(err));
        }
    };

    return (
        <SettingsGroup title="Tus datos">
            <SettingsRow label="Exportar a Excel (CSV)" hint={`${label}: ${periodEntries.length === 1 ? "1 movimiento" : `${periodEntries.length} movimientos`} · ${entries.length} en total`} icon={FileDown}>
                <Button size="sm" variant="secondary" isDisabled={periodEntries.length === 0} onPress={() => save(periodEntries, `Gastos ${label}`)} className="h-7 px-3 text-xs">
                    {label}
                </Button>
                <Button size="sm" variant="secondary" isDisabled={entries.length === 0} onPress={() => save(entries, "Gastos (todo)")} className="h-7 px-3 text-xs">
                    Todo
                </Button>
            </SettingsRow>
            {saved && (
                <div className="flex items-center justify-between gap-2 px-3 py-2 text-[11px]">
                    <span className="min-w-0 truncate text-pill-fg/60">Guardado: {saved.split(/[\\/]/).pop()}</span>
                    <Button size="sm" variant="ghost" onPress={() => window.dockApi?.search?.open(saved, "reveal")} className="h-7 gap-1 px-2.5 text-xs text-pill-accent">
                        <FolderOpen className="size-3.5" />
                        Mostrar en la carpeta
                    </Button>
                </div>
            )}
            {error && <p className="px-3 py-2 text-[11px] text-amber-500">No se pudo guardar: {error}</p>}
            <SettingsRow label="Borrar todos los movimientos" hint="Los presupuestos, lo que aprendió y los ajustes se quedan" icon={Trash2}>
                <Button
                    size="sm"
                    variant="ghost"
                    isDisabled={entries.length === 0}
                    onPress={() => {
                        if (!sure) return setSure(true);
                        clear();
                        setSure(false);
                    }}
                    className="h-7 px-3 text-xs text-red-500 hover:bg-red-500/10"
                >
                    {sure ? "Pulsa otra vez para borrarlos" : "Borrar"}
                </Button>
            </SettingsRow>
            <p className="px-3 py-2 text-[10px] leading-relaxed text-pill-fg/40">Se guardan solo en este equipo: no van a la nube ni al respaldo de tus ajustes.</p>
        </SettingsGroup>
    );
}
