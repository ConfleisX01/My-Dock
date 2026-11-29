import { useEffect, useMemo, useState } from "react";
import { ChevronLeft, ChevronRight, Eye, FilePlus2, LoaderCircle, PanelBottom, Pin, RefreshCcw, Ruler, Search, X, ZoomIn } from "lucide-react";
import { Button, Chip } from "@heroui/react";
import { pinFromFile, pinInstalledApp } from "@/lib/apps";
import { useTrimmedIcon } from "@/lib/icon-trim";
import { isPinned, useAppsStore } from "@/stores/apps.store";
import type { AppBarMagnify, AppBarSize, InstalledApp } from "@/types/apps";
import { SectionHeader } from "./SectionHeader";
import { Segmented, SettingsGroup, SettingsRow, SettingsSwitch } from "./SettingsControls";

function AppTileIcon({ icon: raw, name, size }: { icon: string | null; name: string; size: number }) {
    const icon = useTrimmedIcon(raw);
    return icon ? (
        <img src={icon} alt="" draggable={false} className="shrink-0 object-contain" style={{ width: size, height: size }} />
    ) : (
        <span
            className="flex shrink-0 items-center justify-center rounded-lg bg-pill-fg/10 text-xs font-semibold"
            style={{ width: size, height: size }}
        >
            {name.slice(0, 1).toUpperCase()}
        </span>
    );
}

// Apps fijadas, en el orden de la barra
function PinnedList() {
    const pinned = useAppsStore((s) => s.pinned);
    const move = useAppsStore((s) => s.move);
    const unpin = useAppsStore((s) => s.unpin);

    if (pinned.length === 0) {
        return (
            <p className="px-3 py-6 text-center text-[11px] text-pill-fg/35">
                Aún no hay apps en la barra: fíjalas desde la lista de abajo o añade un ejecutable
            </p>
        );
    }

    return (
        <div className="grid grid-cols-4 gap-2 p-2">
            {pinned.map((app, i) => (
                <div key={app.id} className="group relative flex flex-col items-center gap-1.5 rounded-xl bg-pill-fg/[0.03] px-2 pb-2 pt-3">
                    <AppTileIcon icon={app.icon} name={app.name} size={36} />
                    <span className="w-full truncate text-center text-[11px] text-pill-fg/75">{app.name}</span>
                    <div className="flex items-center gap-0.5">
                        <Button variant="ghost" size="sm" isIconOnly aria-label={`Mover ${app.name} a la izquierda`} isDisabled={i === 0} onPress={() => move(app.id, -1)} className="size-6 min-w-0">
                            <ChevronLeft className="size-3.5" />
                        </Button>
                        <Button variant="ghost" size="sm" isIconOnly aria-label={`Quitar ${app.name}`} onPress={() => unpin(app.id)} className="size-6 min-w-0 text-pill-fg/40 hover:text-red-400">
                            <X className="size-3.5" />
                        </Button>
                        <Button variant="ghost" size="sm" isIconOnly aria-label={`Mover ${app.name} a la derecha`} isDisabled={i === pinned.length - 1} onPress={() => move(app.id, 1)} className="size-6 min-w-0">
                            <ChevronRight className="size-3.5" />
                        </Button>
                    </div>
                </div>
            ))}
        </div>
    );
}

// Lista de apps instaladas con buscador
function InstalledApps() {
    const pinned = useAppsStore((s) => s.pinned);
    const [apps, setApps] = useState<InstalledApp[] | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [query, setQuery] = useState("");
    const [loading, setLoading] = useState(false);

    const api = window.dockApi;

    const fetchApps = (refresh: boolean) =>
        api
            ? api.listApps(refresh).catch((err: Error) => ({ ok: false, apps: [] as InstalledApp[], message: err.message }))
            : Promise.resolve({ ok: false, apps: [] as InstalledApp[], message: "Disponible solo en la app de escritorio" });

    const apply = (result: Awaited<ReturnType<typeof fetchApps>>) => {
        if (result.ok) {
            setApps(result.apps);
            setError(null);
        } else {
            setError(result.message ?? "No se pudo leer la lista de apps");
        }
    };

    const load = async (refresh = false) => {
        setLoading(true);
        apply(await fetchApps(refresh));
        setLoading(false);
    };

    // Primera carga al abrir la sección (el proceso principal la guarda unos minutos)
    useEffect(() => {
        let alive = true;
        void fetchApps(false).then((result) => alive && apply(result));
        return () => {
            alive = false;
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps -- solo al montar
    }, []);

    const filtered = useMemo(() => {
        const q = query.trim().toLowerCase();
        return (apps ?? []).filter((a) => !q || a.name.toLowerCase().includes(q));
    }, [apps, query]);

    return (
        <SettingsGroup
            title="Aplicaciones instaladas"
            action={
                <Button variant="ghost" size="sm" onPress={() => load(true)} isDisabled={loading} className="h-6 gap-1 px-2 text-[11px] text-pill-fg/50 hover:text-pill-fg">
                    <RefreshCcw className={`size-3 ${loading ? "animate-spin" : ""}`} />
                    Actualizar
                </Button>
            }
        >
            <label className="m-2 flex items-center gap-2 rounded-xl bg-pill-fg/5 px-2.5 py-2 focus-within:bg-pill-fg/10">
                <Search className="size-3.5 shrink-0 text-pill-fg/50" />
                <input
                    type="text"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder={apps ? `Buscar entre ${apps.length} apps…` : "Buscar…"}
                    className="min-w-0 flex-1 bg-transparent text-xs outline-none placeholder:text-pill-fg/30"
                />
            </label>

            <div className="max-h-72 overflow-y-auto [scrollbar-color:rgba(255,255,255,0.2)_transparent] [scrollbar-width:thin]">
                {!apps && !error && (
                    <p className="flex items-center justify-center gap-2 py-8 text-[11px] text-pill-fg/40">
                        <LoaderCircle className="size-3.5 animate-spin" /> Leyendo las apps instaladas…
                    </p>
                )}
                {error && <p className="py-8 text-center text-[11px] text-red-400">{error}</p>}
                {apps && filtered.length === 0 && <p className="py-8 text-center text-[11px] text-pill-fg/35">Sin resultados para “{query.trim()}”</p>}

                {filtered.map((app) => {
                    const done = isPinned(pinned, "app", app.id);
                    return (
                        <div key={app.id} className="flex items-center gap-2.5 px-3 py-1.5 text-xs hover:bg-pill-fg/[0.03]">
                            <AppTileIcon icon={app.icon} name={app.name} size={26} />
                            <span className="min-w-0 flex-1 truncate text-pill-fg/80">{app.name}</span>
                            <Button
                                variant={done ? "ghost" : "secondary"}
                                size="sm"
                                isDisabled={done}
                                onPress={() => void pinInstalledApp(app)}
                                className="h-6 gap-1 px-2.5 text-[11px]"
                            >
                                {done ? "Fijada" : <><Pin className="size-3" /> Fijar</>}
                            </Button>
                        </div>
                    );
                })}
            </div>
        </SettingsGroup>
    );
}

export function AppsSection() {
    const settings = useAppsStore((s) => s.settings);
    const setSettings = useAppsStore((s) => s.setSettings);
    const count = useAppsStore((s) => s.pinned.length);

    return (
        <div className="flex flex-col gap-4">
            <SectionHeader
                title="Barra de apps"
                description="Acceso directo a tus aplicaciones desde la parte inferior del monitor del dock"
                action={
                    <Button variant="secondary" size="sm" onPress={() => void pinFromFile()} isDisabled={!window.dockApi} className="h-7 gap-1.5 px-3 text-xs">
                        <FilePlus2 className="size-3.5" />
                        Añadir archivo…
                    </Button>
                }
            />

            <SettingsGroup title="En la barra" action={<Chip size="sm" variant="soft">{count}</Chip>}>
                <PinnedList />
            </SettingsGroup>

            <SettingsGroup title="Barra">
                <SettingsRow label="Mostrar la barra" icon={PanelBottom}>
                    <SettingsSwitch label="Mostrar la barra de apps" isSelected={settings.visible} onChange={(visible) => setSettings({ visible })} />
                </SettingsRow>
                <SettingsRow label="Tamaño de los iconos" icon={Ruler} isDisabled={!settings.visible}>
                    <Segmented<AppBarSize>
                        label="Tamaño de los iconos"
                        value={settings.size}
                        isDisabled={!settings.visible}
                        onChange={(size) => setSettings({ size })}
                        options={[
                            { value: "sm", label: "Pequeño" },
                            { value: "md", label: "Mediano" },
                            { value: "lg", label: "Grande" },
                        ]}
                    />
                </SettingsRow>
                <SettingsRow
                    label="Lupa"
                    hint="Los iconos cercanos al puntero crecen y los demás se apartan"
                    icon={ZoomIn}
                    isDisabled={!settings.visible}
                >
                    <Segmented<AppBarMagnify>
                        label="Lupa"
                        value={settings.magnify}
                        isDisabled={!settings.visible}
                        onChange={(magnify) => setSettings({ magnify })}
                        options={[
                            { value: "off", label: "Sin lupa" },
                            { value: "soft", label: "Suave" },
                            { value: "strong", label: "Intensa" },
                        ]}
                    />
                </SettingsRow>
                <SettingsRow
                    label="Ocultar automáticamente"
                    hint="Queda una pestaña fina; pasa el puntero por ella para mostrarla"
                    icon={Eye}
                    isDisabled={!settings.visible}
                >
                    <SettingsSwitch
                        label="Ocultar la barra automáticamente"
                        isSelected={settings.autoHide}
                        isDisabled={!settings.visible}
                        onChange={(autoHide) => setSettings({ autoHide })}
                    />
                </SettingsRow>
            </SettingsGroup>

            <InstalledApps />

            <p className="text-center text-[10px] text-pill-fg/30">Clic derecho sobre un icono de la barra para volver aquí</p>
        </div>
    );
}
