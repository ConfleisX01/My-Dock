import { useEffect, useMemo, useState } from "react";
import * as motion from "motion/react-client";
import { Gamepad2Icon, Play, Search } from "lucide-react";
import { PillContainer } from "@/components/PillContainer";
import { fold } from "@/lib/text";
import { useWidgetsStore } from "@/stores/widgets.store";
import { STORE_LABEL, type Game, type GameStore } from "@/types/games";

type Sort = "recent" | "name";

const relative = new Intl.RelativeTimeFormat("es-MX", { numeric: "auto" });

function lastPlayedLabel(ms: number) {
    if (!ms) return null;
    const days = Math.round((ms - Date.now()) / 86_400_000);
    if (days > -1) return "hoy";
    if (days > -30) return relative.format(days, "day");
    if (days > -365) return relative.format(Math.round(days / 30), "month");
    return relative.format(Math.round(days / 365), "year");
}

const hours = (min: number | null) => (min ? (min < 60 ? `${min} min` : `${Math.round(min / 60).toLocaleString("es-MX")} h`) : null);

// Iniciales para los juegos sin portada ni icono
const initials = (name: string) =>
    name.replace(/[^\p{L}\p{N} ]/gu, "").split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join("").toUpperCase() || "?";

function GameTile({ game, onLaunch }: { game: Game; onLaunch: (g: Game) => void }) {
    const [broken, setBroken] = useState(false);
    const cover = game.coverUrl && !broken ? game.coverUrl : null;
    const played = hours(game.playtimeMin);
    const last = lastPlayedLabel(game.lastPlayed);
    const detail = [STORE_LABEL[game.store], played && `${played} jugadas`, last && `última vez ${last}`].filter(Boolean).join(" · ");

    return (
        <motion.button
            type="button"
            title={`${game.name}\n${detail}`}
            aria-label={`Jugar a ${game.name} (${detail})`}
            whileTap={{ scale: 0.93 }}
            transition={{ type: "spring", duration: 0.25, bounce: 0.3 }}
            onClick={(e) => {
                e.stopPropagation();
                onLaunch(game);
            }}
            className="group flex w-full min-w-0 flex-col items-center gap-1 outline-none"
        >
            <span className="relative block aspect-[2/3] w-full overflow-hidden rounded-lg ring-1 ring-pill-fg/10 transition-transform duration-200 group-hover:scale-[1.04] group-focus-visible:ring-2 group-focus-visible:ring-pill-accent">
                {cover ? (
                    <img src={cover} alt="" draggable={false} onError={() => setBroken(true)} className="size-full object-cover" />
                ) : (
                    // Sin portada (Epic, GOG o Steam sin caché): icono del juego sobre un fondo propio
                    <span className="flex size-full flex-col items-center justify-center gap-1 bg-linear-to-b from-pill-fg/15 to-pill-fg/5">
                        {game.iconUrl ? (
                            <img src={game.iconUrl} alt="" draggable={false} className="size-8 object-contain drop-shadow" />
                        ) : (
                            <span className="text-base font-semibold text-pill-fg/70">{initials(game.name)}</span>
                        )}
                    </span>
                )}

                {game.store !== "steam" && (
                    <span className="absolute left-1 top-1 rounded bg-black/60 px-1 text-[8px] font-semibold uppercase tracking-wide text-white/90">
                        {game.store === "epic" ? "Epic" : "GOG"}
                    </span>
                )}

                {/* Al pasar el puntero: jugar y horas */}
                <span className="absolute inset-0 flex flex-col items-center justify-end gap-0.5 bg-linear-to-t from-black/80 via-black/20 to-transparent pb-1.5 opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100">
                    <span className="flex size-7 items-center justify-center rounded-full bg-pill-accent text-pill-on-accent shadow-md">
                        <Play className="size-3.5 translate-x-px" fill="currentColor" />
                    </span>
                    {played && <span className="text-[9px] font-medium tabular-nums text-white/90">{played}</span>}
                </span>
            </span>
            <span className="w-full truncate text-center text-[10px] text-pill-fg/60 group-hover:text-pill-fg">{game.name}</span>
        </motion.button>
    );
}

function GamesPanel() {
    const [games, setGames] = useState<Game[] | null>(null);
    const [query, setQuery] = useState("");
    const [store, setStore] = useState<GameStore | "all">("all");
    const [sort, setSort] = useState<Sort>("recent");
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

    const stores = useMemo(() => {
        const counts = new Map<GameStore, number>();
        for (const g of games ?? []) counts.set(g.store, (counts.get(g.store) ?? 0) + 1);
        return [...counts.entries()];
    }, [games]);

    const shown = useMemo(() => {
        const q = fold(query.trim());
        const list = (games ?? []).filter((g) => (store === "all" || g.store === store) && (!q || fold(g.name).includes(q)));
        // "Recientes" ya viene así del backend; los nunca jugados quedan al final, por nombre
        return sort === "name" ? [...list].sort((a, b) => a.name.localeCompare(b.name, "es")) : list;
    }, [games, query, store, sort]);

    const handleLaunch = async (game: Game) => {
        try {
            await window.dockApi?.launchGame(game.id);
            close("launcher");
        } catch (err) {
            console.error("No se pudo abrir", game.name, err);
        }
    };

    const chip = (active: boolean) =>
        `rounded-full px-2 py-0.5 text-[10px] transition-colors ${active ? "bg-pill-accent/20 text-pill-fg" : "bg-pill-fg/5 text-pill-fg/55 hover:bg-pill-fg/10 hover:text-pill-fg"}`;

    return (
        <div className="flex w-80 cursor-default flex-col gap-2.5" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between px-1">
                <h3 className="text-sm font-semibold">
                    Juegos {games && <span className="text-xs font-normal tabular-nums text-pill-fg/40">{games.length}</span>}
                </h3>
                {games && games.length > 1 && (
                    <div className="flex gap-1" role="radiogroup" aria-label="Ordenar">
                        {(["recent", "name"] as const).map((s) => (
                            <button key={s} type="button" role="radio" aria-checked={sort === s} onClick={() => setSort(s)} className={chip(sort === s)}>
                                {s === "recent" ? "Recientes" : "A-Z"}
                            </button>
                        ))}
                    </div>
                )}
            </div>

            {games && games.length > 8 && (
                <label className="flex items-center gap-2 rounded-xl bg-pill-fg/5 px-2.5 py-1.5 focus-within:bg-pill-fg/10">
                    <Search className="size-3.5 shrink-0 text-pill-fg/45" />
                    <input
                        data-autofocus
                        value={query}
                        onChange={(e) => setQuery(e.target.value)}
                        placeholder="Buscar juego…"
                        aria-label="Buscar juego"
                        className="min-w-0 flex-1 bg-transparent text-xs outline-none placeholder:text-pill-fg/35"
                    />
                </label>
            )}

            {stores.length > 1 && (
                <div className="flex flex-wrap gap-1" role="radiogroup" aria-label="Tienda">
                    <button type="button" role="radio" aria-checked={store === "all"} onClick={() => setStore("all")} className={chip(store === "all")}>
                        Todos
                    </button>
                    {stores.map(([s, n]) => (
                        <button key={s} type="button" role="radio" aria-checked={store === s} onClick={() => setStore(s)} className={chip(store === s)}>
                            {STORE_LABEL[s]} <span className="tabular-nums opacity-60">{n}</span>
                        </button>
                    ))}
                </div>
            )}

            {games === null ? (
                <p className="py-6 text-center text-xs text-pill-fg/40">Cargando…</p>
            ) : games.length === 0 ? (
                <p className="py-6 text-center text-xs text-pill-fg/40">No se encontraron juegos de Steam, Epic Games ni GOG</p>
            ) : shown.length === 0 ? (
                <p className="py-6 text-center text-xs text-pill-fg/40">Nada coincide con “{query.trim()}”</p>
            ) : (
                <div className="grid max-h-[22rem] grid-cols-4 gap-x-2.5 gap-y-2.5 overflow-y-auto p-1 [scrollbar-width:thin] [scrollbar-color:color-mix(in_srgb,var(--pill-fg)_20%,transparent)_transparent]">
                    {shown.map((g) => (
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
            label="Juegos"
            circular
            collapsed={<Gamepad2Icon className="w-5" />}
            compact={<Gamepad2Icon className="w-5" />}
            expanded={<GamesPanel />}
        />
    );
}
