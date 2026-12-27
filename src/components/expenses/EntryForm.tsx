import { useState, type FormEvent } from "react";
import { Check, X } from "lucide-react";
import { Button } from "@heroui/react";
import { Segmented } from "@/components/sections/SettingsControls";
import { checkBudget } from "@/hooks/useExpenses";
import { ACCOUNTS, categoryOf, guessCategory, ruleFor, type AccountId, type CategoryId, type Flow } from "@/lib/expenses";
import { isoDate } from "@/lib/subscriptions";
import { useExpensesStore } from "@/stores/expenses.store";
import { CategoryPicker } from "./CategoryPicker";
import { FIELD, clockTime, parseAmount } from "./fields";

/** Apuntar uno a mano (lo de efectivo, o uno que no avisó el banco): la categoría se adivina por lo que escribes */
export function EntryForm({ onDone }: { onDone: () => void }) {
    const rules = useExpensesStore((s) => s.rules);
    const add = useExpensesStore((s) => s.add);
    const [flow, setFlow] = useState<Flow>("out");
    const [amount, setAmount] = useState("");
    const [note, setNote] = useState("");
    const [picked, setPicked] = useState<CategoryId | null>(null);
    const [account, setAccount] = useState<AccountId>("cash");
    const [date, setDate] = useState(() => isoDate(new Date()));
    const [time, setTime] = useState(() => clockTime(new Date()));

    const text = note.trim() || null;
    const value = parseAmount(amount);
    // Hasta que eliges una, la que le toca por lo que escribiste («gasolina» es Transporte)
    const category = picked && categoryOf(picked).flow === flow ? picked : (ruleFor(rules, text) ?? guessCategory(null, flow, text));
    const at = new Date(`${date}T${time || "12:00"}`).getTime();
    const valid = value !== null && Number.isFinite(at);

    const submit = (e: FormEvent) => {
        e.preventDefault();
        if (value === null || !Number.isFinite(at)) return;
        const entry = add({
            at,
            amount: value,
            currency: "MXN",
            flow,
            kind: null,
            account,
            merchant: null,
            note: text,
            category,
            fixed: picked !== null,
            skip: null,
            detail: null,
            text: null,
            source: null,
        });
        checkBudget(entry);
        onDone();
    };

    return (
        <form onSubmit={submit} className="flex flex-col gap-2.5 p-3">
            <div className="flex flex-wrap items-center gap-2">
                <Segmented<Flow>
                    label="Gasto o ingreso"
                    value={flow}
                    onChange={setFlow}
                    options={[
                        { value: "out", label: "Gasto" },
                        { value: "in", label: "Ingreso" },
                    ]}
                />
                <input data-autofocus value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="decimal" placeholder="$0.00" aria-label="Monto" className={`${FIELD} w-28 tabular-nums`} />
                <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Qué fue: tacos, gasolina, renta…" aria-label="Qué fue" className={`${FIELD} min-w-40 flex-1`} />
            </div>
            <CategoryPicker flow={flow} value={category} onChange={setPicked} />
            <div className="flex flex-wrap items-center gap-2">
                <Segmented<AccountId> label="Con qué pagaste" value={account} onChange={setAccount} options={ACCOUNTS.map((a) => ({ value: a.id, label: a.name }))} />
                <input type="date" value={date} onChange={(e) => setDate(e.target.value)} aria-label="Día" className={`${FIELD} scheme-dark`} />
                <input type="time" value={time} onChange={(e) => setTime(e.target.value)} aria-label="Hora" className={`${FIELD} scheme-dark`} />
                <span className="flex-1" />
                <Button type="button" size="sm" variant="ghost" onPress={onDone} className="h-7 gap-1 px-3 text-xs text-pill-fg/60">
                    <X className="size-3.5" />
                    Cancelar
                </Button>
                <Button type="submit" size="sm" isDisabled={!valid} className="h-7 gap-1.5 rounded-lg bg-pill-accent px-3 text-xs text-pill-on-accent">
                    <Check className="size-3.5" />
                    Apuntar
                </Button>
            </div>
        </form>
    );
}
