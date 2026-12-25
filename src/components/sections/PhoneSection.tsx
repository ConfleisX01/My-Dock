import { useShareState } from "@/hooks/useShareState";
import { PhoneConnection } from "./PhoneConnection";
import { DeckGroup } from "./PhoneDeck";
import { ShareLists, ShareSettingsGroup, ShareTextGroup } from "./PhoneShare";

/**
 * Todo lo del teléfono por la red local (un solo servidor y un solo token, src-tauri/src/remote.rs):
 * compartir archivos, textos y enlaces, los botones (como un Stream Deck), la conexión (QR, token,
 * firewall) y los archivos en cada sentido.
 */
export function PhoneSection() {
    const [share, setShare] = useShareState();

    if (!window.dockApi?.remote) {
        return <p className="py-10 text-center text-xs text-pill-fg/40">Disponible en la versión con Tauri</p>;
    }

    // Primero la conexión: sin ella no funciona nada de lo demás
    return (
        <div className="flex flex-col gap-5">
            <PhoneConnection shareEnabled={share?.settings.enabled ?? false} />
            <ShareSettingsGroup state={share} setState={setShare} />
            <ShareTextGroup state={share} setState={setShare} />
            <DeckGroup />
            <ShareLists state={share} setState={setShare} />
        </div>
    );
}
