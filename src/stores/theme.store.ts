import { create } from "zustand";
import { persist } from "zustand/middleware";
import { dockStorage } from "@/lib/storage";
import { DEFAULT_PRESET, PRESETS, type PillTheme } from "@/lib/themes";

interface ThemeState {
    pill: PillTheme;
    presetId: string | null; // null cuando el usuario editó colores a mano
    setPill: (patch: Partial<PillTheme>) => void;
    applyPreset: (id: string) => void;
    reset: () => void;
}

export const useThemeStore = create<ThemeState>()(
    persist(
        (set) => ({
            pill: DEFAULT_PRESET.pill,
            presetId: DEFAULT_PRESET.id,
            setPill: (patch) => set((s) => ({ pill: { ...s.pill, ...patch }, presetId: null })),
            applyPreset: (id) => {
                const preset = PRESETS.find((p) => p.id === id);
                if (preset) set({ pill: preset.pill, presetId: preset.id });
            },
            reset: () => set({ pill: DEFAULT_PRESET.pill, presetId: DEFAULT_PRESET.id }),
        }),
        { name: "my-dock:theme", storage: dockStorage }
    )
);
