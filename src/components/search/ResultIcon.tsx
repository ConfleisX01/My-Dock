import * as motion from "motion/react-client";
import { cn } from "cn";
import { useImageColors } from "@/components/notification/accent";
import { mixHex } from "@/lib/color";
import { useShellIcon } from "@/lib/search/icons";
import type { SearchResult } from "@/lib/search/results";

// Tonos de los iconos dibujados, del tema elegido: lo del dock con su acento tal cual y lo demás
// con el acento aclarado hacia el color del texto. Los comandos que tocan el equipo, en ámbar
// (light-dark() sigue al tema: pill-scope pone su color-scheme)
const TINTS = {
    default: "color-mix(in srgb, var(--pill-accent) 65%, var(--pill-fg))",
    warning: "light-dark(#b45309, #ffb547)",
    dock: "var(--pill-accent)",
} as const;

const tintOf = (result: SearchResult) => TINTS[result.tint ?? "default"];

/** El icono real (de la app, o el de Windows para archivos y programas), si lo hay */
function useRealIcon(result: SearchResult) {
    const shell = useShellIcon(result.image ? undefined : result.iconPath, result.label === "Carpeta");
    return result.image ?? shell;
}

const FADE = { initial: { opacity: 0 }, animate: { opacity: 1 }, transition: { duration: 0.12 } } as const;

/** Icono de 32 px de una fila */
export function ResultTile({ result, selected }: { result: SearchResult; selected: boolean }) {
    const src = useRealIcon(result);
    const Icon = result.icon;
    return (
        <span className="flex size-8 shrink-0 items-center justify-center rounded-[9px] bg-pill-fg/6">
            {src ? (
                <motion.img key={src} src={src} alt="" draggable={false} className="size-6 object-contain" {...FADE} />
            ) : (
                <Icon
                    aria-hidden
                    className={cn("size-4 transition-colors duration-150", selected ? "text-pill-accent" : "text-pill-fg/70")}
                    style={selected && result.tint ? { color: tintOf(result) } : undefined}
                />
            )}
        </span>
    );
}

// Placa de color tras el icono de una app: su color con algo de luz arriba y sombra abajo
const plate = (hex: string) => `linear-gradient(135deg, ${mixHex("#ffffff", hex, 0.25)}, ${mixHex("#000000", hex, 0.3)})`;

/** Lo de dentro del recuadro grande de la vista previa */
export function PreviewArt({ result }: { result: SearchResult }) {
    const src = useRealIcon(result);
    const withPlate = result.kind === "app" || result.kind === "window";
    const [color] = useImageColors([withPlate ? src ?? undefined : undefined]);
    const Icon = result.icon;

    if (result.big) {
        return (
            <span className="px-3.5 text-center text-[38px] font-bold leading-tight tracking-[-0.02em] tabular-nums [overflow-wrap:anywhere]">
                {result.big}
            </span>
        );
    }
    if (withPlate && src) {
        return (
            <motion.span
                {...FADE}
                className="flex size-17 items-center justify-center rounded-[18px] shadow-[inset_0_1px_0_rgb(255_255_255/0.35),0_12px_28px_rgb(0_0_0/0.45)]"
                style={{ background: plate(color ?? "#3a3a44") }}
            >
                <img src={src} alt="" draggable={false} className="size-11 object-contain drop-shadow-[0_2px_4px_rgb(0_0_0/0.35)]" />
            </motion.span>
        );
    }
    return (
        <span className="flex flex-col items-center gap-2">
            {src ? (
                <motion.img key={src} src={src} alt="" draggable={false} className="size-12 object-contain" {...FADE} />
            ) : (
                <Icon aria-hidden strokeWidth={1.6} className="size-10" style={{ color: tintOf(result) }} />
            )}
            <span className="text-[11px] font-semibold tracking-[0.06em] text-pill-fg/60">{result.tag}</span>
        </span>
    );
}
