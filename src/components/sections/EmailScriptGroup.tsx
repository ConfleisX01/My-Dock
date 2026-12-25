import { useState, type ReactNode } from "react";
import { Check, Copy, Mail, MailSearch, type LucideIcon } from "lucide-react";
import { Button } from "@heroui/react";
import emailScript from "../../../scripts/apps-script/correo.gs?raw";
import { sendFunctionUrl } from "@/lib/cloud";
import { useCloudStore } from "@/stores/cloud.store";
import { SettingsGroup } from "./SettingsControls";

export const emailField = "min-w-0 rounded-lg bg-pill-fg/5 px-2.5 py-1.5 text-xs outline-none placeholder:text-pill-fg/30 focus:bg-pill-fg/10";

/**
 * «Desde el correo (Gmail)», igual en Tarjetas del centro y en Paquetes: un mismo script
 * (scripts/apps-script/correo.gs) lee los correos de tus suscripciones y los de tus compras. Cómo
 * instalarlo y, debajo, la prueba de cada página (`children`, con EmailTest).
 */
export function EmailScriptGroup({ children }: { children: ReactNode }) {
    const projectUrl = useCloudStore((s) => s.projectUrl);
    const [copied, setCopied] = useState<"script" | "url" | null>(null);

    const copy = (what: "script" | "url", text: string) => {
        navigator.clipboard.writeText(text).then(
            () => {
                setCopied(what);
                setTimeout(() => setCopied(null), 1500);
            },
            (err) => console.error("[correo] no se pudo copiar", err),
        );
    };

    return (
        <SettingsGroup title="Desde el correo (Gmail)">
            <div className="flex flex-col gap-2 px-3 py-2.5 text-[11px] leading-relaxed text-pill-fg/55">
                <p className="flex items-center gap-1.5 font-medium text-pill-fg/75">
                    <Mail className="size-3.5" /> Un script de Google revisa tu Gmail cada hora
                </p>
                <p>
                    Busca los recibos, renovaciones, cambios de precio y fines de prueba de tus suscripciones, y los correos de tus compras en Mercado Libre
                    y Amazon (pedido, envío, entrega), y los manda al dock por tu proyecto de Supabase (como los avisos del teléfono). Corre en tu cuenta de
                    Google, aunque la PC esté apagada; de cada correo solo manda el remitente, la fecha, el asunto y las frases con montos, fechas o datos del
                    envío. Los pasos están en el README («Suscripciones desde el correo»):
                </p>
                <ol className="list-decimal pl-4">
                    <li>En script.google.com crea un proyecto y pega el script.</li>
                    <li>En <b className="text-pill-fg/75">Configuración del proyecto › Propiedades del script</b> añade DOCK_URL (la de abajo) y DOCK_TOKEN (tu DOCK_SEND_TOKEN).</li>
                    <li>Ejecuta <code>probarConexion</code>, luego <code>instalar</code> y, si quieres, <code>importarHistorial</code> (últimos 60 días).</li>
                </ol>
                <p>
                    ¿Ya lo tenías instalado (antes solo leía suscripciones)? Copia el script de nuevo, pégalo encima del anterior y guarda: el disparador de
                    cada hora sigue igual.
                </p>
                <p>
                    ¿Tienes otra cuenta, como Outlook? Crea en ella una regla que reenvíe o redirija esos correos a este Gmail: el script lee el remitente y la
                    fecha del correo original.
                </p>
                <div className="flex flex-wrap gap-1.5">
                    <Button size="sm" variant="secondary" onPress={() => copy("script", emailScript)} className="h-7 gap-1.5 px-3 text-xs">
                        {copied === "script" ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
                        Copiar el script
                    </Button>
                    {projectUrl && (
                        <Button size="sm" variant="secondary" onPress={() => copy("url", sendFunctionUrl(projectUrl))} className="h-7 gap-1.5 px-3 text-xs">
                            {copied === "url" ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
                            Copiar DOCK_URL
                        </Button>
                    )}
                </div>
                {!projectUrl && <p className="text-amber-500">Primero conecta Supabase en Configuración › Nube y cuenta.</p>}
            </div>
            {children}
        </SettingsGroup>
    );
}

/**
 * Pega un correo y mira qué entendería el dock: la primera línea es el asunto; el resto, el cuerpo
 * (`describe` recibe también el texto entero, para un mensaje). Devuelve el resumen, o null si el
 * dock lo ignoraría.
 */
export function EmailTest({ placeholder, aside, describe, ignored, title = "Prueba con un correo", icon: Icon = MailSearch, label = "Texto de un correo de prueba" }: {
    placeholder: string;
    /** Junto a la caja: el dominio del remitente, la tienda… */
    aside?: ReactNode;
    describe: (subject: string, text: string, whole: string) => string | null;
    /** Lo que se dice si no se entiende */
    ignored: string;
    title?: string;
    icon?: LucideIcon;
    /** El nombre de la caja para los lectores de pantalla */
    label?: string;
}) {
    const [sample, setSample] = useState("");
    const [subject, ...rest] = sample.trim().split("\n");
    const result = sample.trim() ? describe(subject ?? "", rest.join("\n"), sample.trim()) : null;

    return (
        <div className="flex flex-col gap-1.5 px-3 py-2.5">
            <p className="flex items-center gap-1.5 text-[11px] font-medium text-pill-fg/75">
                <Icon className="size-3.5" /> {title}
            </p>
            <div className="flex gap-2">
                <textarea
                    value={sample}
                    onChange={(e) => setSample(e.target.value)}
                    rows={3}
                    placeholder={placeholder}
                    aria-label={label}
                    className={`${emailField} flex-1 resize-none`}
                />
                {aside}
            </div>
            {sample.trim() && <p className={`whitespace-pre-line text-[11px] ${result ? "text-pill-fg/80" : "text-pill-fg/40"}`}>{result ?? ignored}</p>}
        </div>
    );
}
