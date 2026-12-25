// gifts.js — LAS TRES FORMAS DE LOS REGALOS DE LOS REYES, que son también las de los faroles. Medidas puras.
export const sealPoints = (motif) => Number(String(motif).replace("seal", "")) || 8;
/**
 * LOS PISOS DE CADA REGALO, de abajo arriba: [altura sobre su centro, ancho en fracción del mayor, tinta] — la tinta
 * es `body` (el cuerpo), `metal` (el herraje) o `dark` (la sombra). Los tallan el pesebre y los faroles en 3D
 * (`costumes.js → giftBody`), el farol del paseo (`c2d/villa.js`) y su dibujito (`ui/LanternSprite.jsx`). En celdas
 * del regalo: alto de -2.2 a 2.85.
 */
export const GIFT_LEVELS = {
  chest: [[-2.17, 1, "dark"], [-1.8, 1, "body"], [1.0, 1, "metal"], [1.38, 0.96, "dark"], [2.14, 0.8, "body"], [2.3, 0.8, "body"]],
  vessel: [[-2.18, 0.69, "metal"], [-1.7, 0.72, "body"], [-0.76, 1, "body"], [0.45, 1, "metal"], [0.75, 1, "body"],
    [1.65, 0.63, "dark"], [1.97, 0.55, "metal"], [2.45, 0.35, "dark"], [2.85, 0.24, "metal"]],
  reliquary: [[-2.20, 0.76, "metal"], [-1.87, 0.97, "dark"], [-1.46, 0.98, "body"], [-0.68, 1, "body"], [0.54, 1, "metal"],
    [0.86, 0.98, "body"], [1.94, 0.72, "body"], [2.22, 0.37, "metal"], [2.64, 0.23, "metal"]],
};
/**
 * EL SELLO VA AL CENTRO DE SU CARA Y CABE EN ELLA: el cofre tiene la tapa arriba y la cara es la caja de abajo
 * (-1.8…1.0); el vaso, la franja del medio (-0.76…0.45), que es angosta; el relicario, los dos pisos de abajo
 * del herraje (-1.46…0.54). `SEAL_Y` es el centro y `SEAL_R` el radio del herraje del sello, en celdas del regalo.
 */
export const SEAL_Y = { chest: -0.58, vessel: -0.155, reliquary: -0.46 };
export const SEAL_R = { chest: 1.09, vessel: 0.5, reliquary: 0.88 };
