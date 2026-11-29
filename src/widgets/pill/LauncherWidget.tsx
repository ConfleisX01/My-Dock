import { PillContainer } from "@/components/PillContainer";
import * as motion from "motion/react-client";
import { Gamepad2Icon } from "lucide-react";
import type { SteamGame } from "@/types/steam";
import { useEffect, useState } from "react";
import { useWidgetsStore } from "@/stores/widgets.store";

const MAX_TILES = 8;

function GameTile({ game, onLaunch }: { game: SteamGame; onLaunch: (g: SteamGame) => void }) {
    const [broken, setBroken] = useState(false);
    const showCover = game.coverUrl && !broken;

    return (
        <motion.button
            type="button"
            title={game.name}
            whileHover={{ scale: 1.06 }}
            whileTap={{ scale: 0.93 }}
            transition={{ type: "spring", duration: 0.25, bounce: 0.3 }}
            onClick={(e) => {
                e.stopPropagation();
                onLaunch(game);
            }}
            className="group flex w-14 flex-col items-center gap-1 outline-none"
        >
            {showCover ? (
                <img
                    src={game.coverUrl!}
                    alt=""
                    draggable={false}
                    onError={() => setBroken(true)}
                    className="h-[84px] w-14 rounded-lg object-cover ring-1 ring-pill-fg/10 group-focus-visible:ring-pill-fg/60"
                />
            ) : (
                <div className="flex h-[84px] w-14 items-center justify-center rounded-lg bg-pill-fg/10 text-lg font-semibold text-pill-fg/70 ring-1 ring-pill-fg/10 group-hover:bg-pill-fg/15">
                    {game.name.charAt(0)}
                </div>
            )}
            <span className="w-full truncate text-center text-[10px] text-pill-fg/60 group-hover:text-pill-fg">
                {game.name}
            </span>
        </motion.button>
    );
}

function GamesGrid() {
    const [games, setGames] = useState<SteamGame[] | null>(null);
    const close = useWidgetsStore((s) => s.close);

    useEffect(() => {
        let alive = true;
        window.dockApi
            ?.getGames()
            .then((g) => alive && setGames(g))
            .catch(() => alive && setGames([]));
        return () => {
            alive = false;
        };
    }, []);

    const handleLaunch = async (game: SteamGame) => {
        try {
            await window.dockApi?.launchGame(game.id);
            close("launcher");
        } catch (err) {
            console.error("No se pudo abrir", game.name, err);
        }
    };

    return (
        <div className="flex w-64 cursor-default flex-col gap-3" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between px-1">
                <h3 className="text-sm font-semibold">Juegos</h3>
                {games && <span className="text-xs tabular-nums text-pill-fg/40">{games.length}</span>}
            </div>

            {games === null ? (
                <p className="py-6 text-center text-xs text-pill-fg/40">Cargando…</p>
            ) : games.length === 0 ? (
                <p className="py-6 text-center text-xs text-pill-fg/40">No se encontraron juegos de Steam</p>
            ) : (
                <div className="grid grid-cols-4 justify-items-center gap-x-3 gap-y-3">
                    {games.slice(0, MAX_TILES).map((g) => (
                        <GameTile key={g.id} game={g} onLaunch={handleLaunch} />
                    ))}
                </div>
            )}
        </div>
    );
}

export function LauncherWidget() {
    return (
        <PillContainer
            id="launcher"
            label="Juegos de Steam"
            circular
            collapsed={<Gamepad2Icon className="w-5" />}
            compact={<Gamepad2Icon className="w-5" />}
            expanded={<GamesGrid />}
        />
    );
}