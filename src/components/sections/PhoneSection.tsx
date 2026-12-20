import { useShareState } from "@/hooks/useShareState";
import { PhoneConnection } from "./PhoneConnection";
import { DeckGroup } from "./PhoneDeck";
import { ShareLists, ShareSettingsGroup, ShareTextGroup } from "./PhoneShare";
import { SectionHeader } from "./SectionHeader";

/**
 * Todo lo del teléfono por la red local (un solo servidor y un solo token, src-tauri/src/remote.rs):
 * compartir archivos, textos y enlaces, los botones (como un Stream Deck), la conexión (QR, token,
 * firewall) y los archivos en cada sentido.
 */
export function PhoneSection() {
    const [share, setShare] = useShareState();

    if (!window.dockApi?.remote) {
        return (
            <div className="flex flex-col gap-4">
                <SectionHeader title="Teléfono" description="Archivos, textos y avisos entre el teléfono y la PC" />
                <p className="py-10 text-center text-xs text-pill-fg/40">Disponible en la versión con Tauri</p>
            </div>
        );
    }

    return (
        <div className="flex flex-col gap-4">
            <SectionHeader title="Teléfono" description="Pasa archivos, textos y enlaces entre el teléfono y la PC, contrólala con botones y envía avisos al dock, por la red local" />
            <ShareSettingsGroup state={share} setState={setShare} />
            <ShareTextGroup state={share} setState={setShare} />
            <DeckGroup />
            <PhoneConnection shareEnabled={share?.settings.enabled ?? false} />
            <ShareLists state={share} setState={setShare} />
        </div>
    );
}
