import { create } from "zustand";
import type { PrivacyState } from "@/types/media";

/** Apps que usan ahora el micrófono o la cámara (lo informa el helper en vivo; no se guarda). */
interface PrivacyStore extends PrivacyState {
    set: (state: PrivacyState | null) => void;
}

export const usePrivacyStore = create<PrivacyStore>((set) => ({
    microphone: [],
    camera: [],
    set: (state) => set({ microphone: state?.microphone ?? [], camera: state?.camera ?? [] }),
}));
