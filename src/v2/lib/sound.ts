let ctx: AudioContext | null = null;

// Tono corto de dos notas generado al vuelo, para no depender de un archivo
function playDefaultChime(volume: number) {
    ctx ??= new AudioContext();
    const start = ctx.currentTime;

    [880, 1320].forEach((freq, i) => {
        const osc = ctx!.createOscillator();
        const gain = ctx!.createGain();
        const t = start + i * 0.12;

        osc.type = "sine";
        osc.frequency.value = freq;
        gain.gain.setValueAtTime(0, t);
        gain.gain.linearRampToValueAtTime(0.25 * volume, t + 0.01);
        gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.35);

        osc.connect(gain).connect(ctx!.destination);
        osc.start(t);
        osc.stop(t + 0.4);
    });
}

export async function playNotificationSound({ sound, volume }: { sound: string | null; volume: number }) {
    if (!sound) return playDefaultChime(volume);

    try {
        const audio = new Audio(sound);
        audio.volume = volume;
        await audio.play();
    } catch (err) {
        console.error("No se pudo reproducir el sonido personalizado", err);
        playDefaultChime(volume);
    }
}
