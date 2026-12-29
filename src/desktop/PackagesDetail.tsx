import { createElement } from "react";
import { Check, Key, Package, Truck } from "lucide-react";
import {
    STEPS, ago, packageRowDetail, packageSource, packageUrl, packageView, packagesChip, toneBorder, toneWash, type PackageView,
} from "@/lib/desktop-widgets";
import { productIcon } from "@/lib/package-icons";
import { shortName, statusText, type TrackedPackage } from "@/lib/packages";
import { isoDate } from "@/lib/subscriptions";
import { TILE_ICONS, openInDock } from "./icons";

/** Filas debajo del destacado; los demás, en el dock */
const MAX_ROWS = 4;

const openPurchase = (p: TrackedPackage) => void window.dockApi?.openLink?.(packageUrl(p));

/** Lo grande del destacado: «3» a 40 px, «Mañana» a 28 */
const featuredSize = (text: string) => ([...text].length <= 3 ? 40 : [...text].length <= 6 ? 28 : 20);

/** El seguimiento: Comprado › Enviado › En reparto › Entregado, con el icono en el paso de ahora */
function Track({ view }: { view: PackageView }) {
    const { step, tone, problem } = view;
    const at = (step - 1) / 3;
    const moving = !problem && (step === 2 || step === 3);
    // Un problema lleva su icono (el aviso, la vuelta a la tienda); si no, la caja, el camión o la palomita
    const icon = problem ? TILE_ICONS[view.icon] : step === 4 ? Check : step === 1 ? Package : Truck;
    return (
        <span className="dw-track" role="img" aria-label={`Paso ${step} de 4: ${STEPS[step - 1].toLowerCase()}`}>
            <span className="dw-track-line">
                <span className="dw-track-rail" />
                <span className="dw-track-fill" style={{ width: `calc((100% - 12px) * ${at})`, background: tone.soft }} />
                <span className="dw-track-dots">
                    {[1, 2, 3, 4].map((n) => (
                        <span key={n} className={n < step ? "on" : undefined} style={n < step ? { background: tone.soft } : undefined} />
                    ))}
                </span>
                <span
                    className={moving ? "dw-track-badge dw-truck" : "dw-track-badge"}
                    style={{ left: `calc(6px + (100% - 12px) * ${at} - 12px)`, boxShadow: `0 4px 14px color-mix(in srgb, ${tone.dark} 60%, transparent)` }}
                >
                    {createElement(icon, { size: 14, strokeWidth: 2.2, color: tone.dark, "aria-hidden": true })}
                </span>
            </span>
            <span className="dw-track-labels" aria-hidden>
                {STEPS.map((label, i) => (
                    <span key={label} className={i === step - 1 ? "now" : undefined}>
                        {label}
                    </span>
                ))}
            </span>
        </span>
    );
}

/** El más urgente, grande: su estado, de dónde viene, el seguimiento y la clave para recibirlo */
function Featured({ p, today, now }: { p: TrackedPackage; today: string; now: number }) {
    const view = packageView(p, today);
    const { tone } = view;
    const name = shortName(p.product, 40);
    const source = p.status === "problem" ? packageRowDetail(p, today) : packageSource(p);
    const key = p.status !== "delivered" ? p.deliveryKey : null;
    return (
        <button
            type="button"
            className="dw-featured"
            onClick={() => openPurchase(p)}
            aria-label={`${name}: ${view.state.toLowerCase()}${key ? `, clave ${key}` : ""}. Abrir su compra en ${p.storeName}`}
            style={{ background: toneWash(tone), borderColor: toneBorder(tone) }}
        >
            <span className="dw-f-top" style={{ color: `color-mix(in srgb, ${tone.soft} 55%, #ffffff)` }}>
                {/* Una clave por estado: al cambiar (de «3 paradas» a «en tu puerta») vuelve a latir */}
                <span key={`${p.id}:${view.state}`} className={view.live ? "dw-dot dw-live" : "dw-dot"} style={{ background: tone.soft }} />
                <span>{view.state}</span>
                <span className="dw-f-ago">{ago(p.updatedAt, now)}</span>
            </span>
            <span className="dw-f-mid">
                <span className="dw-f-text">
                    <span className="dw-f-product">{name}</span>
                    <span className="dw-f-source">{source}</span>
                </span>
                <span className="dw-f-big">
                    <span style={{ fontSize: featuredSize(view.big) }}>{view.big}</span>
                    {view.label !== view.state && <span className="dw-f-sub">{view.label}</span>}
                </span>
            </span>
            <Track view={view} />
            {key && (
                <span className="dw-key">
                    <Key size={15} strokeWidth={2} color={`color-mix(in srgb, ${tone.soft} 55%, #ffffff)`} aria-hidden />
                    <span>Clave para recibirlo</span>
                    <span className="dw-key-word">{key}</span>
                </span>
            )}
        </button>
    );
}

function Row({ p, today }: { p: TrackedPackage; today: string }) {
    const { tone } = packageView(p, today);
    const name = shortName(p.product, 34);
    const status = statusText(p, today);
    return (
        <li>
            <button type="button" className="dw-row" onClick={() => openPurchase(p)} aria-label={`${name}: ${status}. Abrir su compra en ${p.storeName}`}>
                <span className="dw-row-icon" style={{ background: tone.color }}>
                    {createElement(productIcon(p.product), { size: 17, strokeWidth: 2, color: "#ffffff", "aria-hidden": true })}
                </span>
                <span className="dw-row-text">
                    <span>{name}</span>
                    <span>{packageRowDetail(p, today)}</span>
                </span>
                <span className="dw-row-status" style={{ color: tone.soft }}>
                    <span style={{ background: tone.soft }} />
                    {status}
                </span>
            </button>
        </li>
    );
}

/** El detalle de paquetes (el «DetallePaquetes» del artefacto) */
export function PackagesDetail({ id, shown, now }: { id: string; shown: TrackedPackage[]; now: number }) {
    const today = isoDate(new Date(now));
    const [featured, ...rest] = shown;
    const rows = rest.slice(0, MAX_ROWS);
    const more = rest.length - rows.length;
    const latest = shown.length > 0 ? Math.max(...shown.map((p) => p.updatedAt)) : null;

    return (
        <section id={id} data-interactive className="dw-glass dw-panel dw-pop" aria-label="Paquetes pendientes">
            <header className="dw-head">
                <span className="dw-head-icon">
                    <Package size={17} strokeWidth={2} aria-hidden />
                </span>
                <h2>Paquetes</h2>
                <span className="dw-chip">{packagesChip(shown, today)}</span>
            </header>

            {featured ? (
                <Featured p={featured} today={today} now={now} />
            ) : (
                <p className="dw-empty">No hay compras en camino. Cuando llegue el correo o el aviso de una compra, sale aquí.</p>
            )}

            {rows.length > 0 && (
                <ul className="dw-rows">
                    {rows.map((p) => (
                        <Row key={p.id} p={p} today={today} />
                    ))}
                </ul>
            )}
            {more > 0 && (
                <button type="button" className="dw-more" onClick={() => openInDock("packages")}>
                    Y {more} más en el dock
                </button>
            )}

            <footer className="dw-foot">
                <span className="dw-dot dw-live" />
                {/* El del artefacto («Del correo y de Mercado Libre») no cabía junto a «Actualizado hace 12 min» */}
                <span>Del correo y Mercado Libre</span>
                {latest !== null && <span>Actualizado {ago(latest, now)}</span>}
            </footer>
        </section>
    );
}
