import { createElement } from "react";
import { ExternalLink, Package, Settings2 } from "lucide-react";
import { Button } from "@heroui/react";
import { PillContainer } from "@/components/PillContainer";
import { useNow } from "@/hooks/useNow";
import { openPackageOrders } from "@/hooks/usePackageAlerts";
import { productIcon } from "@/lib/package-icons";
import { PACKAGE_TONES, dayChip, isActive, pillName, shortName, statusText, summaryList, toneOf, type PackageCardData } from "@/lib/packages";
import { isoDate } from "@/lib/subscriptions";
import { usePackagesStore } from "@/stores/packages.store";
import { useScreenPanelStore } from "@/stores/screen-panel.store";

/** «Audífonos · Jue 24», «Teclado · A 3 paradas» */
function oneLine(p: PackageCardData, today: string) {
    const when = p.status === "ordered" || p.status === "shipped" ? dayChip(p.eta, today) ?? statusText(p, today) : statusText(p, today);
    return `${pillName(p.product)} · ${when}`;
}

function Row({ pkg, today }: { pkg: PackageCardData; today: string }) {
    const tone = toneOf(pkg, today);
    const name = shortName(pkg.product, 34);
    return (
        <li>
            <button
                type="button"
                onClick={() => openPackageOrders(pkg.id)}
                aria-label={`${name}: ${statusText(pkg, today)}. Abrir tus compras en ${pkg.storeName}`}
                className="group flex w-full items-center gap-2.5 rounded-xl px-2 py-1.5 text-left outline-none transition-colors hover:bg-pill-fg/8 focus-visible:ring-2 focus-visible:ring-pill-accent/60"
            >
                <span className="flex size-8 shrink-0 items-center justify-center rounded-[10px] text-white" style={{ background: tone.color }}>
                    {createElement(productIcon(pkg.product), { className: "size-4", strokeWidth: 2.2 })}
                </span>
                <span className="min-w-0 flex-1 leading-tight">
                    <span className="block truncate text-xs font-semibold">{name}</span>
                    {/* La clave para recibirlo, a la mano mientras va en reparto */}
                    <span className="block truncate text-[11px] text-pill-fg/50">{pkg.deliveryKey ? `Clave ${pkg.deliveryKey} · ${pkg.carrier ?? pkg.storeName}` : pkg.carrier ?? pkg.storeName}</span>
                </span>
                {/* El color del estado, legible con cualquier tema (claro u oscuro) */}
                <span className="flex shrink-0 items-center gap-1.5 text-[11px] font-semibold" style={{ color: `color-mix(in srgb, ${tone.color} 72%, var(--pill-fg))` }}>
                    <span className="size-1.5 rounded-full" style={{ background: tone.color }} />
                    {statusText(pkg, today)}
                </span>
                <ExternalLink className="size-3 shrink-0 text-pill-fg/30 opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100" />
            </button>
        </li>
    );
}

/**
 * Tus paquetes: solo aparece mientras algo va en camino (desde el correo, src/lib/packages.ts).
 * Cerrada dice el más próximo o cuántos son; abierta, la lista (cada uno abre tus compras en la
 * tienda). Las tarjetas que se «guardan en el dock» al terminar vienen a parar aquí.
 */
export function PackagesWidget() {
    const packages = usePackagesStore((s) => s.packages);
    const now = useNow("minute");
    const today = isoDate(now);
    const list = summaryList(packages, now.getTime());
    const active = list.filter(isActive);
    if (active.length === 0) return null;

    const first = active[0];
    // Rojo si alguno tuvo un problema (no se pudo entregar, se retrasó)
    const tone = active.some((p) => p.status === "problem") ? PACKAGE_TONES.problem : toneOf(first, today);
    const arriving = active.filter((p) => p.status === "out" || p.eta === today).length;
    const summary = active.length === 1 ? oneLine(first, today) : arriving > 0 ? `${active.length} paquetes · ${arriving} hoy` : `${active.length} paquetes`;
    const icon = (className: string) => <Package className={className} style={{ color: tone.color }} strokeWidth={2.2} />;

    return (
        <PillContainer
            id="packages"
            settingsSection="packages"
            label={`Paquetes: ${summary}`}
            compact={icon("w-5")}
            collapsed={
                <span className="flex items-center gap-1.5">
                    {icon("w-4")}
                    <span className="max-w-40 truncate text-xs">{summary}</span>
                </span>
            }
            expanded={
                <div className="flex w-72 cursor-default flex-col gap-2" onClick={(e) => e.stopPropagation()}>
                    <div className="flex items-center gap-2 px-1">
                        <h3 className="flex-1 text-sm font-semibold">Tus paquetes</h3>
                        <span className="text-[11px] text-pill-fg/50">{arriving > 0 ? `${arriving} ${arriving === 1 ? "llega" : "llegan"} hoy` : `${active.length} en camino`}</span>
                        <Button
                            isIconOnly
                            variant="ghost"
                            size="sm"
                            aria-label="Configuración de los paquetes"
                            onPress={() => useScreenPanelStore.getState().open("packages")}
                            className="size-6 min-w-0 rounded-full text-pill-fg/40 hover:bg-pill-fg/10 hover:text-pill-fg"
                        >
                            <Settings2 className="size-3.5" />
                        </Button>
                    </div>
                    <ul className="flex max-h-72 flex-col gap-0.5 overflow-y-auto">
                        {list.map((p) => (
                            <Row key={p.id} pkg={p} today={today} />
                        ))}
                    </ul>
                    <p className="px-1 text-[10px] text-pill-fg/40">Desde tus correos de Mercado Libre y Amazon</p>
                </div>
            }
        />
    );
}
