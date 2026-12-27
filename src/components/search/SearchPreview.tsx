import { useEffect, useState, type CSSProperties } from "react";
import * as motion from "motion/react-client";
import { Card, Kbd } from "@heroui/react";
import { cn } from "cn";
import SpotlightCard from "@/components/react-bits/SpotlightCard";
import { KEYS_TEXT, type ResultAction, type SearchResult } from "@/lib/search/results";
import { PreviewArt } from "./ResultIcon";

// Dónde está el programa de cada app instalada (lo resuelve Rust; se pregunta una vez por app)
const programs = new Map<string, string | null>();

function useAppProgram(result: SearchResult) {
    const id = result.desktop ? result.appId : undefined;
    const [, setVersion] = useState(0);
    useEffect(() => {
        if (!id || programs.has(id)) return;
        let alive = true;
        void window.dockApi?.search
            ?.appInfo(id)
            .then((info) => {
                programs.set(id, info?.program ?? null);
                if (alive) setVersion((v) => v + 1);
            })
            .catch(() => {});
        return () => {
            alive = false;
        };
    }, [id]);
    return id ? programs.get(id) ?? null : null;
}

export function Keys({ keys, className }: { keys: string[]; className?: string }) {
    return (
        <Kbd className={cn("h-4.5 shrink-0 gap-1 rounded-md border border-pill-fg/16 bg-transparent px-1.5 text-[11px] text-pill-fg/60 shadow-none", className)}>
            {keys.map((k) => (
                <span key={k}>{k}</span>
            ))}
        </Kbd>
    );
}

/**
 * Vista previa del resultado elegido: icono o cuenta en grande, datos y lo que se puede hacer con
 * él (cada acción con su tecla). El foco se queda en el campo de búsqueda.
 */
export function SearchPreview({ result, confirming, light, onAction }: {
    result: SearchResult;
    /** La acción que espera su segunda pulsación (apagar, reiniciar) */
    confirming: string | null;
    light: boolean;
    onAction: (action: ResultAction) => void;
}) {
    const program = useAppProgram(result);
    const meta = program ? [{ k: "Ubicación", v: program }, ...result.meta] : result.meta;
    const actions = result.actions();

    return (
        <SpotlightCard
            className="flex min-w-0 flex-1 flex-col"
            spotlightColor="var(--pill-fg)"
            intensity={0.05}
            spotlightSize={260}
            borderGlow={0}
            theme={light ? "light" : "dark"}
            style={{ "--spotlight-card-surface": "transparent", "--spotlight-card-border": "transparent", "--spotlight-card-shadow": "none" } as CSSProperties}
        >
            <motion.div
                key={result.id}
                initial={{ opacity: 0.35, y: 3 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.14, ease: "easeOut" }}
                className="flex min-h-0 flex-1 flex-col"
            >
                <Card variant="transparent" className="min-h-0 flex-1 gap-3.5 rounded-none px-4.5 pb-3.5 pt-4.5">
                    <div
                        className="flex h-29 shrink-0 items-center justify-center rounded-[14px] border border-pill-fg/8"
                        style={{
                            background:
                                "radial-gradient(circle at 30% 0%, color-mix(in srgb, var(--pill-fg) 7%, transparent), color-mix(in srgb, var(--pill-fg) 2%, transparent) 60%)",
                        }}
                    >
                        <PreviewArt result={result} />
                    </div>

                    <Card.Header className="gap-1 p-0">
                        <Card.Title className="text-base font-semibold text-pill-fg [overflow-wrap:anywhere]">
                            {result.big ? result.title.replace(/^=\s*/, "") : result.title}
                        </Card.Title>
                        {result.subtitle && <Card.Description className="text-xs text-pill-fg/60 [overflow-wrap:anywhere]">{result.subtitle}</Card.Description>}
                    </Card.Header>

                    {meta.length > 0 && (
                        <Card.Content className="gap-1.5 p-0">
                            {meta.map((m) => (
                                <div key={m.k} className="flex justify-between gap-2.5 text-xs">
                                    <span className="shrink-0 text-pill-fg/55">{m.k}</span>
                                    <span title={m.v} className="min-w-0 truncate text-right text-pill-fg/85">
                                        {m.v}
                                    </span>
                                </div>
                            ))}
                        </Card.Content>
                    )}

                    <Card.Footer className="mt-auto flex-col items-stretch gap-0.5 border-t border-pill-fg/7 p-0 pt-2.5">
                        {actions.map((action, i) => {
                            const waiting = confirming === `${result.id}:${action.id}`;
                            return (
                                <button
                                    key={action.id}
                                    type="button"
                                    // El foco se queda en el campo: las flechas y Enter siguen funcionando
                                    onMouseDown={(e) => e.preventDefault()}
                                    onClick={() => onAction(action)}
                                    className={cn(
                                        "flex h-8 items-center justify-between gap-2 rounded-[9px] px-2.5 text-left text-[13px] transition-colors duration-150",
                                        waiting
                                            ? "bg-danger/15 text-danger"
                                            : i === 0
                                              ? "bg-pill-accent/18 text-[color-mix(in_srgb,var(--pill-accent)_25%,var(--pill-fg))] hover:bg-pill-accent/24"
                                              : "text-pill-fg/85 hover:bg-pill-fg/6"
                                    )}
                                >
                                    <span className="min-w-0 truncate">{waiting ? action.confirm : action.label}</span>
                                    <Keys keys={KEYS_TEXT[action.keys]} />
                                </button>
                            );
                        })}
                    </Card.Footer>
                </Card>
            </motion.div>
        </SpotlightCard>
    );
}
