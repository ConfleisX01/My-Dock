export interface SteamGame {
    id: string;
    name: string;
    lastPlayed: number; // unix, 0 si nunca se jugó
    coverUrl: string | null;
}