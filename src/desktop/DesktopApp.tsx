import { useEffect, useMemo, useState, type CSSProperties } from "react";
import { useNow } from "@/hooks/useNow";
import { useStoreSync } from "@/hooks/useStoreSync";
import { financeView, packageTile, widgetPackages } from "@/lib/desktop-widgets";
import { useExpensesStore } from "@/stores/expenses.store";
import { usePackagesStore } from "@/stores/packages.store";
import { useSettingsStore } from "@/stores/settings.store";
import { useSubscriptionsStore } from "@/stores/subscriptions.store";
import { FinancesDetail } from "./FinancesDetail";
import { PackagesDetail } from "./PackagesDetail";
import { Tile } from "./Tile";
import "./desktop.css";

// Lo que leen los widgets, tal como lo guarda el dock (esta ventana no escribe nada)
const SYNCED = [usePackagesStore, useExpensesStore, useSubscriptionsStore, useSettingsStore] as const;

type Open = "packages" | "finances" | null;

const clampGlass = (value: number) => Math.min(0.85, Math.max(0.2, Number.isFinite(value) ? value : 0.6));

/**
 * La ventana de los widgets del escritorio (src-tauri/src/desktop_widgets.rs): los cuadros de
 * paquetes y de finanzas en una esquina del monitor principal y, debajo, el detalle del que
 * pulses. Complementan a las tarjetas del centro y a los avisos: solo informan
 */
export function DesktopApp() {
    useStoreSync(SYNCED);
    const widgets = useSettingsStore((s) => s.desktopWidgets);
    const packages = usePackagesStore((s) => s.packages);
    const entries = useExpensesStore((s) => s.entries);
    const budgets = useExpensesStore((s) => s.budgets);
    const startDay = useExpensesStore((s) => s.settings.startDay);
    const usdRate = useExpensesStore((s) => s.settings.usdRate);
    const subscriptions = useSubscriptionsStore((s) => s.subscriptions);
    const now = useNow("minute").getTime();
    const [open, setOpen] = useState<Open>(null);
    // Rust avisa cuando el ratón sale de los cuadros (con el click-through puesto la página puede no enterarse)
    const [outside, setOutside] = useState(true);

    useEffect(() => window.dockApi?.taskbar?.onPointer?.((inside) => setOutside(!inside)), []);

    const shown = useMemo(() => widgetPackages(packages, now), [packages, now]);
    const packagesTile = useMemo(() => packageTile(shown, now), [shown, now]);
    const finance = useMemo(() => financeView({ entries, budgets, startDay, usdRate, subscriptions, now }), [entries, budgets, startDay, usdRate, subscriptions, now]);

    // Si apagas uno con su detalle abierto, el detalle se va con él
    const current: Open = (open === "packages" && widgets.packages) || (open === "finances" && widgets.finances) ? open : null;
    const toggle = (which: Exclude<Open, null>) => setOpen((o) => (o === which ? null : which));

    // Apagados: el dock cierra la ventana enseguida
    if (!widgets.enabled) return null;

    const classes = ["dw", widgets.corner === "left" ? "" : "dw-right", outside ? "dw-outside" : ""].filter(Boolean).join(" ");
    return (
        <main className={classes} style={{ "--dw-glass": String(clampGlass(widgets.glass)) } as CSSProperties}>
            <div className="dw-tiles">
                {widgets.packages && <Tile tile={packagesTile} open={current === "packages"} controls="dw-packages" onToggle={() => toggle("packages")} />}
                {widgets.finances && <Tile tile={finance.tile} open={current === "finances"} controls="dw-finances" onToggle={() => toggle("finances")} />}
            </div>
            {current === "packages" && <PackagesDetail key="packages" id="dw-packages" shown={shown} now={now} />}
            {current === "finances" && <FinancesDetail key="finances" id="dw-finances" view={finance} />}
        </main>
    );
}
