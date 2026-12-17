import { create } from "zustand";
import { persist } from "zustand/middleware";
import { dockStorage } from "@/lib/storage";
import { DEFAULT_PRESET, PRESETS, SYSTEM_PRESET_ID, systemTheme, type PillTheme } from "@/lib/themes";

interface ThemeState {
    pill: PillTheme;
    presetId: string | null; // null cuando el usuario editó colores a mano
    systemAccent: string | null; // acento de Windows ("#rrggbb"); null fuera del dock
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
            // Un preset sin tocar se toma tal como está definido ahora: si se mejora (p. ej. el
            // cristal), quien lo usa lo recibe. Un tema personalizado (o el de Windows) conserva sus
            // colores; los campos que no existían al guardarlo (p. ej. `material`) salen del tema
            // por defecto
            merge: (persisted, current) => {
                const p = (persisted ?? {}) as Partial<ThemeState>;
                const preset = PRESETS.find((candidate) => candidate.id === p.presetId);
                return { ...current, ...p, pill: preset ? preset.pill : { ...DEFAULT_PRESET.pill, ...p.pill } };
            },
        }
    )
);
