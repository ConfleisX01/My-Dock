// Para buscar sin distinguir mayúsculas ni tildes ("cancion" encuentra "Canción")
export const fold = (text: string) => text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
