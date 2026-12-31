import { useEffect, useMemo, useRef, useState, type CSSProperties, type RefObject } from "react";
import { useNow } from "@/hooks/useNow";
import { financeView, packageTile, widgetPackages } from "@/lib/desktop-widgets";
import { useExpensesStore } from "@/stores/expenses.store";
import { usePackagesStore } from "@/stores/packages.store";
import { useSettingsStore } from "@/stores/settings.store";
import { useSubscriptionsStore } from "@/stores/subscriptions.store";
import type { DeskRect } from "@/types/desk";
import { FinancesDetail } from "./FinancesDetail";
import { PackagesDetail } from "./PackagesDetail";
import { Tile } from "./Tile";
import "./desktop.css";

type Open = "packages" | "finances" | null;

const clampGlass = (value: number) => Math.min(0.85, Math.max(0.2, Number.isFinite(value) ? value : 0.6));

const overlaps = (a: DeskRect, b: DeskRect) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

const sameRects = (a: DeskRect[], b: DeskRect[]) =>
    a.length === b.length && a.every((r, i) => r.x === b[i].x && r.y === b[i].y && r.width === b[i].width && r.height === b[i].height);

/**
 * Lo que se ve de los widgets (cada cuadro y el detalle abierto), en píxeles de la ventana. Se mide
 * otra vez al cambiar de tamaño (un detalle que se abre o crece), al acabar su animación y cuando
 * cambia `deps` (otro detalle, otros cuadros, otro sitio)
 */
function useVisibleRects(ref: RefObject<HTMLElement | null>, deps: readonly unknown[]) {
    const [rects, setRects] = useState<DeskRect[]>([]);
    useEffect(() => {
        const main = ref.current;
        if (!main) return;
        const measure = () => {
            const next = Array.from(main.querySelectorAll(".dw-tile, .dw-panel"), (el) => el.getBoundingClientRect())
                .filter((r) => r.width > 0 && r.height > 0)
                .map((r) => ({ x: r.x, y: r.y, width: r.width, height: r.height }));
            setRects((prev) => (sameRects(prev, next) ? prev : next));
        };
        // Avisa también nada más empezar a observar
        const observer = new ResizeObserver(measure);
        observer.observe(main);
        main.addEventListener("animationend", measure);
        return () => {
            observer.disconnect();
            main.removeEventListener("animationend", measure);
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, deps);
    return rects;
}

/**
 * Los widgets del escritorio (src-tauri/src/desktop_widgets.rs): los cuadros de paquetes y de
 * finanzas en una esquina del monitor principal y, debajo, el detalle del que pulses. Complementan a
 * las tarjetas del centro y a los avisos: solo informan.
 *
 * Van en la ventana del escritorio (src/desk/DeskApp.tsx), que está siempre encima: «Mostrar
 * escritorio» ya no se los lleva. Para que sigan siendo del escritorio, mientras una ventana pisa lo
 * que enseñan (`windows`: las que se ven en su monitor) se desvanecen y dejan pasar el ratón; al
 * apartarla vuelven. `at`: su sitio en la ventana
 */
export function DesktopWidgets({ windows, at }: { windows: readonly DeskRect[]; at: DeskRect }) {
    const widgets = useSettingsStore((s) => s.desktopWidgets);
    const packages = usePackagesStore((s) => s.packages);
    const entries = useExpensesStore((s) => s.entries);
    const budgets = useExpensesStore((s) => s.budgets);
    const startDay = useExpensesStore((s) => s.settings.startDay);
    const usdRate = useExpensesStore((s) => s.settings.usdRate);
    const subscriptions = useSubscriptionsStore((s) => s.subscriptions);
    const now = useNow("minute").getTime();
    const [open, setOpen] = useState<Open>(null);
    // Rust avisa cuando el ratón sale de lo interactivo (con el click-through puesto la página puede no enterarse)
    const [outside, setOutside] = useState(true);
    const main = useRef<HTMLElement>(null);

    useEffect(() => window.dockApi?.taskbar?.onPointer?.((inside) => setOutside(!inside)), []);

    const shown = useMemo(() => widgetPackages(packages, now), [packages, now]);
    const packagesTile = useMemo(() => packageTile(shown, now), [shown, now]);
    const finance = useMemo(() => financeView({ entries, budgets, startDay, usdRate, subscriptions, now }), [entries, budgets, startDay, usdRate, subscriptions, now]);

    // Si apagas uno con su detalle abierto, el detalle se va con él
    const current: Open = (open === "packages" && widgets.packages) || (open === "finances" && widgets.finances) ? open : null;
    const toggle = (which: Exclude<Open, null>) => setOpen((o) => (o === which ? null : which));

    const visible = useVisibleRects(main, [widgets.enabled, widgets.packages, widgets.finances, current, at.x, at.y, at.width, at.height]);
    // Tapados se quedan en su sitio (solo transparentes): así lo medido no cambia y no parpadean
    const covered = visible.some((r) => windows.some((w) => overlaps(r, w)));

    // Apagados: enseguida dejan de tener sitio en la ventana (desktop_widgets.rs)
    if (!widgets.enabled) return null;

    const classes = ["dw", widgets.corner === "left" ? "" : "dw-right", outside ? "dw-outside" : ""].filter(Boolean).join(" ");
    return (
        <main
            ref={main}
            className={classes}
            data-covered={covered || undefined}
            inert={covered}
            style={{ "--dw-glass": String(clampGlass(widgets.glass)), "--dw-h": `${at.height}px` } as CSSProperties}
        >
            <div className="dw-tiles">
                {widgets.packages && <Tile tile={packagesTile} open={current === "packages"} controls="dw-packages" onToggle={() => toggle("packages")} />}
                {widgets.finances && <Tile tile={finance.tile} open={current === "finances"} controls="dw-finances" onToggle={() => toggle("finances")} />}
            </div>
            {current === "packages" && <PackagesDetail key="packages" id="dw-packages" shown={shown} now={now} />}
            {current === "finances" && <FinancesDetail key="finances" id="dw-finances" view={finance} />}
        </main>
    );
}
