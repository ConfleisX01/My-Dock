import { useMemo, useState } from "react";
import { Clock3, Landmark, Moon, Play } from "lucide-react";
import { Button } from "@heroui/react";
import { dock } from "@/lib/settings-link";
import { BANKS, MOVEMENT_KINDS, SAMPLES, bankOf, formatAmount, parseMovementText, type BankId } from "@/lib/bank-movements";
import { categoryOf, entryFromMovement } from "@/lib/expenses";
import { playNotificationSound } from "@/lib/sound";
import { useNotificationStore } from "@/stores/notification.store";
import { useExpensesStore } from "@/stores/expenses.store";
import { useSettingsStore } from "@/stores/settings.store";
import { Segmented, SettingsGroup, SettingsRow, SettingsSwitch } from "./SettingsControls";

const DURATIONS = [6000, 10000, 15000, 30000];

/**
 * Movimientos del banco (Nu y Klar): la tarjeta del centro de la pantalla y su prueba, con avisos
 * de ejemplo o con el texto de uno de verdad, sin tocar la cuenta, la lista de avisos ni tus gastos.
 */
export function BankAlertSettings() {
    const settings = useSettingsStore((s) => s.notifications);
    const setNotifications = useSettingsStore((s) => s.setNotifications);
    const apps = useNotificationStore((s) => s.apps);
    const rules = useExpensesStore((s) => s.rules);
    const [text, setText] = useState("");
    const [error, setError] = useState<string | null>(null);
    const [bank, setBank] = useState<BankId>("nu");

    // Con qué nombre llega cada banco (en Android, Nu es «Nubank») y si su regla deja pasar los avisos
    const arrived = useMemo(
        () =>
            Object.values(BANKS).map((profile) => {
                const found = Object.entries(apps).find(([, app]) => bankOf({ source: app.name })?.id === profile.id);
                return { profile, app: found?.[1], rule: found ? settings.rules[found[0]] : undefined };
            }),
        [apps, settings.rules],
    );
    const pasted = useMemo(() => (text.trim() ? parseMovementText(bank, "", text) : null), [bank, text]);
    // En qué categoría de tus gastos caería (la prueba no lo apunta)
    const pastedEntry = useMemo(() => (pasted ? entryFromMovement(pasted, rules, null) : null), [pasted, rules]);

    const show = (title: string, message: string) => {
        const movement = parseMovementText(bank, title, message);
        if (!movement) return setError("Ese texto no parece un movimiento");
        setError(null);
        if (settings.soundEnabled) void playNotificationSound(settings);
        void dock.showBankAlert(movement, true).then((shown) => !shown && setError("La tarjeta solo se ve en la app de escritorio"));
    };

    return (
        <SettingsGroup title="Movimientos del banco" from="Notificaciones">
            <SettingsRow label="Tarjeta en el centro de la pantalla" hint="Compras, transferencias y cargos de Nu y Klar, encima de todo (también de un juego)" icon={Landmark}>
                <SettingsSwitch label="Tarjeta de movimientos del banco" isSelected={settings.bankCard} onChange={(bankCard) => setNotifications({ bankCard })} />
            </SettingsRow>
            <SettingsRow label="Duración" hint="Segundos en pantalla; se va sola y no recibe clics" icon={Clock3} isDisabled={!settings.bankCard}>
                <Segmented<number>
                    label="Duración de la tarjeta"
                    value={settings.bankCardMs}
                    isDisabled={!settings.bankCard}
                    onChange={(bankCardMs) => setNotifications({ bankCardMs })}
                    options={DURATIONS.map((ms) => ({ value: ms, label: `${ms / 1000}` }))}
                />
            </SettingsRow>
            <SettingsRow label="También con No molestar" hint="El modo juego activa No molestar al jugar: así la ves igual" icon={Moon} isDisabled={!settings.bankCard}>
                <SettingsSwitch
                    label="Tarjeta también con No molestar"
                    isSelected={settings.bankCardInDnd}
                    isDisabled={!settings.bankCard}
                    onChange={(bankCardInDnd) => setNotifications({ bankCardInDnd })}
                />
            </SettingsRow>

            <div className="flex flex-col gap-2.5 p-3 text-xs">
                <div className="flex flex-col gap-1 text-[11px] leading-relaxed text-pill-fg/50">
                    {arrived.map(({ profile, app, rule }) => (
                        <p key={profile.id}>
                            {app ? (
                                <>
                                    {profile.name} llega como <b className="text-pill-fg/75">«{app.name}»</b> ({app.total} avisos hasta ahora).
                                    {rule === "quiet" || rule === "ignore" ? (
                                        <span className="text-amber-500"> Su regla es «{rule === "quiet" ? "Silencio" : "Ignorar"}»: así no sale la tarjeta.</span>
                                    ) : null}
                                </>
                            ) : (
                                `Aún no ha llegado ningún aviso de ${profile.name}: reenvía las notificaciones del teléfono (Configuración › Teléfono).`
                            )}
                        </p>
                    ))}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[11px] text-pill-fg/50">Para probar sin hacer movimientos, como si fuera de</span>
                    <Segmented<BankId> label="Banco de la prueba" value={bank} onChange={setBank} options={Object.values(BANKS).map((b) => ({ value: b.id, label: b.name }))} />
                </div>
                <div className="flex flex-wrap gap-1">
                    {SAMPLES.map((sample) => (
                        <Button
                            key={sample.id}
                            size="sm"
                            variant="ghost"
                            onPress={() => show(sample.title, sample.message)}
                            isDisabled={!settings.bankCard}
                            className="h-7 gap-1.5 rounded-full bg-pill-fg/5 px-3 text-[11px] font-normal text-pill-fg/80 hover:bg-pill-fg/10"
                        >
                            <Play className="size-3" /> {sample.label}
                        </Button>
                    ))}
                </div>
                <textarea
                    value={text}
                    onChange={(e) => setText(e.target.value)}
                    rows={2}
                    placeholder={`O pega el texto de un aviso de ${BANKS[bank].name} (cópialo del teléfono) para ver qué entiende el dock`}
                    aria-label={`Texto de un aviso de ${BANKS[bank].name}`}
                    className="min-h-14 resize-y rounded-lg bg-pill-fg/5 px-2.5 py-2 text-xs outline-none placeholder:text-pill-fg/30 focus:bg-pill-fg/10"
                />
                {text.trim() && (
                    <div className="flex items-center justify-between gap-3 rounded-lg bg-pill-fg/5 px-2.5 py-2">
                        {pasted ? (
                            <p className="min-w-0 text-[11px] text-pill-fg/75">
                                <b className="text-pill-fg">{MOVEMENT_KINDS[pasted.kind].label}</b>
                                {pasted.amount !== null && <> · {formatAmount(pasted.amount)} {pasted.currency}</>}
                                {pasted.counterpart && <> · {pasted.counterpart}</>}
                                {pasted.detail && <span className="text-pill-fg/45"> · {pasted.detail}</span>}
                                {pastedEntry && (
                                    <span className="text-pill-fg/45">
                                        {" "}
                                        · en tus gastos: {pastedEntry.skip ? "no cuenta (entre tus cuentas o pago de tarjeta)" : categoryOf(pastedEntry.category).name}
                                    </span>
                                )}
                            </p>
                        ) : (
                            <p className="text-[11px] text-pill-fg/50">No parece un movimiento: llegaría como un aviso normal.</p>
                        )}
                        {pasted && (
                            <Button size="sm" variant="secondary" onPress={() => show("", text)} isDisabled={!settings.bankCard} className="h-7 shrink-0 px-3 text-xs">
                                Mostrar
                            </Button>
                        )}
                    </div>
                )}
                {error && <p className="text-[11px] text-amber-500">{error}</p>}
                <p className="text-[10px] leading-relaxed text-pill-fg/40">
                    Las pruebas no entran en la lista de avisos ni en tus gastos. Para probar el camino completo desde el teléfono, en su página (pestaña
                    Aviso) pon «Nubank» o «Klar» como origen y un mensaje como «Compraste $100.00 en OXXO» (ese sí se apunta: bórralo después en Gastos).
                </p>
            </div>
        </SettingsGroup>
    );
}
