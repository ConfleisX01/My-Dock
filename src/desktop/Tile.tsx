import { createElement } from "react";
import { toneGradient, type Tile as TileData } from "@/lib/desktop-widgets";
import { TILE_ICONS } from "./icons";

/** Un cuadro de 168 × 168 (el «Compacto» del artefacto). Al pulsarlo se abre o se cierra su detalle */
export function Tile({ tile, open, controls, onToggle }: { tile: TileData; open: boolean; controls: string; onToggle: () => void }) {
    return (
        <button
            type="button"
            data-interactive
            className="dw-glass dw-tile"
            aria-label={tile.aria}
            aria-expanded={open}
            aria-controls={controls}
            onClick={onToggle}
        >
            <span className="dw-tile-top">
                <span className="dw-icon" style={{ background: toneGradient(tile.tone) }}>
                    {createElement(TILE_ICONS[tile.icon], { size: 17, strokeWidth: 2.1, color: "#ffffff", "aria-hidden": true })}
                </span>
                <span className="dw-corner">{tile.corner}</span>
            </span>
            <span className="dw-tile-mid">
                <span className="dw-big" style={{ fontSize: tile.bigSize }}>{tile.big}</span>
                <span className="dw-label" style={{ color: tile.labelColor }}>{tile.label}</span>
            </span>
            <span className="dw-tile-bottom">
                <span className="dw-product">{tile.product}</span>
                {tile.bar ? (
                    <span className="dw-bar" aria-hidden>
                        <span style={{ width: `${tile.bar.pct}%`, background: tile.bar.color }} />
                    </span>
                ) : (
                    <span className="dw-segs" aria-hidden>
                        {tile.segments.map((color, i) => (
                            <span key={i} style={{ background: color }} />
                        ))}
                    </span>
                )}
            </span>
        </button>
    );
}
