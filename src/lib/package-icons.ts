import {
    Backpack, Baby, Book, Cable, Camera, Coffee, Dumbbell, Footprints, Gamepad2, Gem, Headphones, House, Keyboard, Lamp, Laptop, Monitor, Mouse, Package,
    PawPrint, Plug, Shirt, Smartphone, Sparkles, Speaker, ToyBrick, Tv, Watch, Wrench, type LucideIcon,
} from "lucide-react";
import { fold } from "@/lib/subscriptions";

// El icono de un paquete según lo que compraste (las tarjetas, la píldora y Configuración): la
// funda lleva un teléfono, el teclado un teclado… Lo demás, una caja

const BY_PRODUCT: [RegExp, LucideIcon][] = [
    [/\b(audifonos|auriculares|headphones?|earbuds|airpods|buds|diadema)\b/, Headphones],
    [/\b(bocina|altavoz|speaker|barra de sonido|soundbar)\b/, Speaker],
    [/\b(teclado|keyboard|keycaps?)\b/, Keyboard],
    [/\b(mouse|raton)\b/, Mouse],
    [/\b(cargador|charger|power ?bank|bateria externa)\b/, Plug],
    [/\b(cable|usb|hdmi|adaptador|hub)\b/, Cable],
    [/\b(funda|mica|protector de pantalla|celular|smartphone|telefono|iphone|galaxy|motorola|xiaomi|redmi)\b/, Smartphone],
    [/\b(laptop|notebook|portatil|macbook|chromebook)\b/, Laptop],
    [/\b(monitor|pantalla)\b/, Monitor],
    [/\b(television|televisor|smart tv|tv|roku|fire stick|chromecast)\b/, Tv],
    [/\b(control|mando|joystick|consola|playstation|ps[45]|xbox|nintendo|switch|videojuego|juego)\b/, Gamepad2],
    [/\b(camara|webcam|gopro|lente)\b/, Camera],
    [/\b(reloj|smartwatch|watch|smartband|banda)\b/, Watch],
    [/\b(libro|novela|book|kindle|comic|manga)\b/, Book],
    [/\b(playera|camisa|camiseta|sudadera|chamarra|pantalon|jeans|vestido|calcetines|ropa|shirt|hoodie)\b/, Shirt],
    [/\b(tenis|zapatos|zapatillas|botas|sandalias|sneakers|shoes)\b/, Footprints],
    [/\b(mochila|maleta|bolsa|cartera|backpack)\b/, Backpack],
    [/\b(lampara|foco|led|luz)\b/, Lamp],
    [/\b(taladro|herramienta|desarmador|llave|pinzas|tool)\b/, Wrench],
    [/\b(mancuernas?|pesas|yoga|gym|bicicleta|bici)\b/, Dumbbell],
    [/\b(perfume|crema|maquillaje|shampoo|labial|serum|skincare)\b/, Sparkles],
    [/\b(anillo|collar|aretes|pulsera|joya)\b/, Gem],
    [/\b(cafe|cafetera|taza|termo|te)\b/, Coffee],
    [/\b(juguete|lego|figura|peluche|muneca|toy)\b/, ToyBrick],
    [/\b(bebe|panales|biberon|carriola)\b/, Baby],
    [/\b(perro|gato|mascota|croquetas|arena para gato|pet)\b/, PawPrint],
    [/\b(sarten|olla|cocina|licuadora|freidora|aspiradora|almohada|sabana|toalla|cortina)\b/, House],
];

export function productIcon(product: string | null): LucideIcon {
    if (!product) return Package;
    const name = fold(product);
    return BY_PRODUCT.find(([re]) => re.test(name))?.[1] ?? Package;
}
