import type { CSSProperties } from "react";
import * as motion from "motion/react-client";
import type { TrayClick, TrayIconInfo } from "@/types/taskbar";

type OnTrayClick = (key: string, click: TrayClick) => void;

/** Primera línea de lo que dice el icono (el resto, en el rótulo completo) */
const title = (icon: TrayIconInfo) => icon.tip.split("\n")[0].trim() || "Icono de la bandeja";

/**
 * Un icono de la bandeja. Clic, doble clic y clic derecho le llegan a su app como desde la barra
 * de Windows (src-tauri/src/tray_icons.rs). También en la barra superior, con su tamaño
 * (`className`: el del botón y su forma; `iconClassName`: el del icono)
 */
export function TrayButton({ icon, tip, onClick, className = "size-7 rounded-lg", iconClassName = "size-[18px]" }: {
    icon: TrayIconInfo;
    /** Dónde sale lo que dice el icono (clases de posición); null: el rótulo de Windows, como en la barra superior */
    tip: string | null;
    onClick: OnTrayClick;
    className?: string;
    iconClassName?: string;
}) {
    return (
        <div className="group relative flex">
            {/* w-max: sin él, el hueco del icono lo estrecha a una palabra por línea */}
            {tip !== null && (
                <span className={`pointer-events-none absolute z-20 ${tip} w-max max-w-64 whitespace-pre-line rounded-lg border border-(--pill-border) pill-surface px-2 py-0.5 text-[11px] text-(--pill-fg) opacity-0 backdrop-blur-xl transition-opacity duration-150 group-hover:opacity-100 group-hover:delay-200`}>
                    {icon.tip.trim() || title(icon)}
                </span>
            )}
            <button
                type="button"
                aria-label={title(icon)}
                title={tip === null ? icon.tip.trim() || title(icon) : undefined}
                // El segundo clic de un doble clic va como doble clic, igual que en Windows
                onClick={(e) => onClick(icon.key, e.detail === 2 ? "double" : "left")}
                onContextMenu={(e) => {
                    e.preventDefault();
                    onClick(icon.key, "right");
                }}
                className={`flex items-center justify-center transition-colors hover:bg-pill-fg/10 ${className}`}
            >
                {icon.icon ? (
                    <img src={icon.icon} alt="" draggable={false} className={`object-contain ${iconClassName}`} />
                ) : (
                    <span className="size-2 rounded-full bg-pill-fg/40" />
                )}
            </button>
        </div>
    );
}

/** Los iconos que Windows tiene a la vista, en la barra */
export function TrayInline({ icons, vertical, tip, onClick }: { icons: TrayIconInfo[]; vertical: boolean; tip: string; onClick: OnTrayClick }) {
    return (
        <div className={`flex shrink-0 items-center gap-0.5 ${vertical ? "flex-col" : "flex-row"}`}>
            {icons.map((icon) => (
                <TrayButton key={icon.key} icon={icon} tip={tip} onClick={onClick} />
            ))}
        </div>
    );
}

/** Los iconos ocultos (los de la flecha de Windows), en un menú hacia dentro de la pantalla */
export function TrayOverflow({ icons, position, style, onClick, onWindows }: {
    icons: TrayIconInfo[];
    /** Clases de posición respecto a la flecha (y separación, que depende de la lupa) */
    position: string;
    style?: CSSProperties;
    onClick: OnTrayClick;
    /** Abrir la bandeja de Windows (por si falta algo) */
    onWindows: () => void;
}) {
    return (
        <div data-no-drag data-popover style={style} className={`absolute z-30 ${position}`}>
            <motion.div
                data-interactive
                initial={{ opacity: 0, scale: 0.95 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.95 }}
                transition={{ duration: 0.15 }}
                className="pill-scope relative flex w-max flex-col gap-1 rounded-2xl border border-(--pill-border) pill-surface p-1.5 text-(--pill-fg) shadow-2xl shadow-black/40 backdrop-blur-xl"
            >
                <p className="px-1.5 pt-0.5 text-[10px] font-medium uppercase tracking-wide opacity-50">Iconos ocultos</p>
                {icons.length > 0 ? (
                    <div className="grid grid-cols-5 gap-0.5">
                        {icons.map((icon) => (
                            <TrayButton key={icon.key} icon={icon} tip="bottom-full mb-1 left-1/2 -translate-x-1/2" onClick={onClick} />
                        ))}
                    </div>
                ) : (
                    <p className="px-1.5 text-[11px] opacity-60">Ninguno</p>
                )}
                <button
                    type="button"
                    onClick={onWindows}
                    className="rounded-lg px-1.5 py-1 text-left text-[11px] opacity-60 transition hover:bg-pill-fg/10 hover:opacity-100"
                >
                    Bandeja de Windows…
                </button>
            </motion.div>
        </div>
    );
}
