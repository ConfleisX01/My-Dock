import { useEffect, useState, type FormEvent } from "react";
import { Link2, LoaderCircle, LogIn, LogOut, MapPinned, RefreshCw } from "lucide-react";
import { Button } from "@heroui/react";
import type { PurchasesResult } from "@/hooks/useMercadoLibreLinks";
import { noteSession, refreshSession } from "@/lib/delivery-map";
import { dock, inSettingsWindow } from "@/lib/settings-link";
import { usePackagesStore } from "@/stores/packages.store";
import type { MlSession } from "@/types/mercadolibre";
import { emailField } from "./EmailScriptGroup";
import { SettingsGroup, SettingsRow, SettingsSwitch } from "./SettingsControls";

const primary = "h-7 gap-1.5 rounded-lg bg-pill-accent px-3 text-xs text-pill-on-accent";
const ghost = "h-7 gap-1.5 rounded-lg px-2.5 text-xs text-pill-fg/60 hover:bg-pill-fg/10 hover:text-pill-fg";

/** El enlace de la prueba mientras el dock está abierto (Rust también lo recuerda solo en memoria) */
let pastedUrl = "";

const failText = (err: unknown, fallback: string) => (typeof err === "string" ? err : fallback);
const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** Lo que trajo «Actualizar»: «5 compras en tu lista (2 en camino). Paquetes: 1 actualizado, 2 enlazados a su compra.» */
function syncText(r: PurchasesResult): string {
    if (r.total === 0) return `No encontré compras en tu lista de Mercado Libre${r.info ? ` (${r.info})` : ""}.`;
    const { updated, linked } = r.counts;
    const changes = [
        updated > 0 && count(updated, "actualizado", "actualizados"),
        linked > 0 && `${count(linked, "enlazado", "enlazados")} a su compra`,
    ].filter(Boolean);
    const list = `${count(r.total, "compra", "compras")} en tu lista (${r.going} en camino).`;
    return `${list} ${changes.length > 0 ? `Paquetes: ${changes.join(", ")}.` : "Tus paquetes ya estaban al día."}`;
}

/**
 * «Actualizar desde Mercado Libre», arriba de Tus paquetes: lee tu lista de compras y cada paquete
 * toma su compra y su estado. No agrega paquetes: esos salen de tus correos.
 */
export function PurchasesSync({ onResult }: { onResult: (note: { text: string; error: boolean }) => void }) {
    const [busy, setBusy] = useState(false);

    const sync = async () => {
        setBusy(true);
        try {
            onResult({ text: syncText(await dock.readPurchases(true)), error: false });
        } catch (err) {
            onResult({ text: failText(err, "No se pudo leer tu lista de Mercado Libre"), error: true });
        } finally {
            setBusy(false);
        }
    };

    return (
        <Button
            size="sm"
            variant="ghost"
            onPress={() => void sync()}
            isDisabled={busy}
            className="h-6 shrink-0 gap-1.5 rounded-full px-2 text-[10px] font-normal text-pill-fg/55 hover:bg-pill-fg/10 hover:text-pill-fg"
        >
            {busy ? <LoaderCircle className="size-3.5 animate-spin" /> : <RefreshCw className="size-3.5" />}
            {busy ? "Leyendo tu lista…" : "Actualizar desde Mercado Libre"}
        </Button>
    );
}

/**
 * Configuración › Paquetes › Mercado Libre: tu sesión (src-tauri/src/mercadolibre.rs), si cada aviso
 * busca su compra en tu lista, el mapa del repartidor en las tarjetas y su prueba con el enlace de
 * una compra. `onReady` le dice a la página si hay sesión; `onTest` muestra la tarjeta de prueba.
 */
export function MercadoLibreSettings({ onReady, onTest }: { onReady: (ready: boolean) => void; onTest: () => void }) {
    const enabled = usePackagesStore((s) => s.settings.map);
    const link = usePackagesStore((s) => s.settings.link);
    const setSettings = usePackagesStore((s) => s.setSettings);
    const [session, setSession] = useState<MlSession | null>(null);
    const [url, setUrl] = useState(pastedUrl);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const api = window.dockApi?.mercadolibre;

    const take = (s: MlSession) => {
        setSession(s);
        noteSession(s);
        // La usa el dock al sacar la tarjeta con el mapa
        if (inSettingsWindow()) void dock.noteSession(s);
        onReady(s.connected);
    };

    // Cómo está al abrir la página y cada vez que cambia (al entrar en la ventana de Mercado Libre)
    useEffect(() => {
        let alive = true;
        const update = (s: MlSession) => alive && take(s);
        void refreshSession().then((s) => s && update(s));
        const off = api?.onSession(update);
        return () => {
            alive = false;
            off?.();
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps -- solo al abrir la página
    }, []);

    const login = async () => {
        if (!api) return;
        setError(null);
        await api.login().catch((err) => setError(failText(err, "No se pudo abrir Mercado Libre")));
    };

    const logout = async () => {
        if (!api) return;
        setBusy(true);
        setError(null);
        try {
            take(await api.logout());
        } catch (err) {
            setError(failText(err, "No se pudo cerrar la sesión"));
        } finally {
            setBusy(false);
        }
    };

    const test = async (e: FormEvent) => {
        e.preventDefault();
        if (!api) return;
        setError(null);
        try {
            await api.remember("test", url.trim() || null);
            pastedUrl = url.trim();
            onTest();
        } catch (err) {
            setError(failText(err, "Ese enlace no sirve"));
        }
    };

    const connected = session?.connected === true;
    return (
        <SettingsGroup title="Mercado Libre">
            <div className="flex items-center gap-3 px-3 py-2.5">
                <p className={`min-w-0 flex-1 text-[11px] leading-snug ${connected ? "text-pill-fg/70" : "text-pill-fg/50"}`}>
                    {session === null
                        ? "Revisando tu sesión…"
                        : connected
                          ? "Con tu sesión de Mercado Libre en este dock"
                          : "Sin tu sesión de Mercado Libre: inicia sesión una vez para enlazar tus compras y ver el mapa"}
                </p>
                {connected ? (
                    <Button size="sm" variant="ghost" onPress={() => void logout()} isDisabled={busy || !api} className={`${ghost} hover:text-red-400`}>
                        {busy ? <LoaderCircle className="size-3.5 animate-spin" /> : <LogOut className="size-3.5" />}
                        Cerrar sesión
                    </Button>
                ) : (
                    <Button size="sm" onPress={() => void login()} isDisabled={!api || session === null} className={primary}>
                        <LogIn className="size-3.5" />
                        Iniciar sesión
                    </Button>
                )}
            </div>
            <SettingsRow label="Enlazar cada aviso con su compra" hint="La busca en tu lista de compras" icon={Link2}>
                <SettingsSwitch label="Enlazar cada aviso de Mercado Libre con su compra" isSelected={link} onChange={(link) => setSettings({ link })} />
            </SettingsRow>
            <SettingsRow label="Mostrar el mapa" hint="Con el repartidor cerca" icon={MapPinned}>
                <SettingsSwitch label="Mostrar el mapa del repartidor en las tarjetas" isSelected={enabled} onChange={(map) => setSettings({ map })} />
            </SettingsRow>
            <form onSubmit={(e) => void test(e)} className="flex flex-col gap-2 px-3 pb-2.5">
                <label className="flex min-w-0 flex-col gap-1 text-[10px] font-medium text-pill-fg/55">
                    Enlace de una compra para la prueba del mapa (opcional)
                    <input
                        value={url}
                        onChange={(e) => setUrl(e.target.value)}
                        placeholder="https://myaccount.mercadolibre.com.mx/…"
                        spellCheck={false}
                        autoComplete="off"
                        className={emailField}
                    />
                </label>
                <div className="flex justify-end">
                    <Button type="submit" size="sm" isDisabled={!api || !connected} className={primary}>
                        <MapPinned className="size-3.5" />
                        Probar el mapa
                    </Button>
                </div>
                {error && <p className="text-[11px] text-red-400">{error}</p>}
            </form>
            <div className="flex flex-col gap-2 px-3 pb-3 text-[11px] leading-relaxed text-pill-fg/55">
                <p>
                    Los paquetes salen de tus correos. Con tu sesión, cuando llega un aviso de un paquete de Mercado Libre que todavía no tiene su
                    compra, el dock la busca en tu lista (por el número de la compra que trae el correo o, si no lo trae, por el producto) y la
                    guarda con él: «Ver detalles», la píldora y el mapa van directo a ella. Lo hace un rato después del aviso y como mucho cada 10
                    minutos. «Actualizar desde Mercado Libre», arriba de Tus paquetes, trae además el estado de cada uno; las compras de tu lista
                    sin correo no se agregan.
                </p>
                <p>
                    Mientras el repartidor viene, Mercado Libre lo muestra en un mapa, en tu lista de compras y en la página de la compra. Con el
                    repartidor cerca, la tarjeta abre tu lista, busca esa compra y deja ver solo su mapa, arriba (si en la lista no está, abre la
                    página de la compra); la cámara de la entrada pasa a chico, junto al producto. En tu puerta sale solo la cámara, y la tarjeta se
                    queda hasta que la cierres o el paquete se entregue.
                </p>
                <p>
                    Tu sesión queda en este dock, en un perfil aparte del de tu navegador, y «Cerrar sesión» la borra. Las páginas de Mercado Libre
                    se abren en ventanas que no se ven; de ellas solo se guarda, con cada paquete y en esta PC, la página de su compra, el producto
                    y el estado.
                </p>
                <p>
                    Para probar el mapa, pega el enlace de una compra que vaya en camino (el de su foto en tu lista de compras o el de la página de
                    la compra). Sin enlace, la prueba usa la de tu lista que tiene el mapa (o la que llega hoy). Si el mapa no sale, la tarjeta de
                    prueba dice por qué.
                </p>
            </div>
        </SettingsGroup>
    );
}
