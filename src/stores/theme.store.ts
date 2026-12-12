import { create } from "zustand";
import { persist } from "zustand/middleware";
import { dockStorage } from "@/lib/storage";
import { DEFAULT_PRESET, PRESETS, SYSTEM_PRESET_ID, systemTheme, type PillTheme } from "@/lib/themes";

interface ThemeState {
    pill: PillTheme;
    presetId: string | null; // null cuando el usuario editó colores a mano
    systemAccent: string | null; // acento de Windows ("#rrggbb"); null fuera de Electron
    setPill: (patch: Partial<PillTheme>) => void;
    // Lo llama useSystemAccent al arrancar y cada vez que cambia en Windows
    setSystemAccent: (color: string | null) => void;
    applyPreset: (id: string) => void;
    reset: () => void;
}

export const useThemeStore = create<ThemeState>()(
    persist(
        (set) => ({
            pill: DEFAULT_PRESET.pill,
            presetId: DEFAULT_PRESET.id,
            systemAccent: null,
            setPill: (patch) => set((s) => ({ pill: { ...s.pill, ...patch }, presetId: null })),
            setSystemAccent: (color) =>
                set((s) => {
                    if (color === s.systemAccent) return s;
                    // Con el tema "Windows" activo, el dock cambia de color junto con el sistema
                    const follow = color && s.presetId === SYSTEM_PRESET_ID;
                    return follow ? { systemAccent: color, pill: systemTheme(color) } : { systemAccent: color };
                }),
            applyPreset: (id) =>
                set((s) => {
                    if (id === SYSTEM_PRESET_ID) {
                        return s.systemAccent ? { pill: systemTheme(s.systemAccent), presetId: id } : s;
                    }
                    const preset = PRESETS.find((p) => p.id === id);
                    return preset ? { pill: preset.pill, presetId: preset.id } : s;
                }),
            reset: () => set({ pill: DEFAULT_PRESET.pill, presetId: DEFAULT_PRESET.id }),
        }),
        {
            name: "my-dock:theme",
            storage: dockStorage,
            // Temas guardados antes de existir un campo (p. ej. `accent`): se completa con el
            // valor de su preset, o con el del tema por defecto si era personalizado
            merge: (persisted, current) => {
                const p = (persisted ?? {}) as Partial<ThemeState>;
                const base = PRESETS.find((preset) => preset.id === p.presetId)?.pill ?? DEFAULT_PRESET.pill;
                return { ...current, ...p, pill: { ...base, ...p.pill } };
            },
        }
    )
);
