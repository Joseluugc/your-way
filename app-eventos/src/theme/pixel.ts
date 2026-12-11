import { colores } from './colores.ts';

/**
 * Bordes y sombras «pixel» (Spec 18): esquinas rectas y una sombra dura sin desenfoque,
 * dibujada con un borde inferior y derecho más grueso. Así se ve igual en iOS y Android
 * (en Android `elevation` no admite color ni desplazamiento).
 */
export const radio = { ninguno: 0, pixel: 2 } as const;

/** Contorno de 2 px con sombra dura de 4 px abajo a la derecha. */
export function bordePixel(color: string = colores.borde) {
  return {
    borderRadius: radio.pixel,
    borderWidth: 2,
    borderColor: color,
    borderBottomWidth: 4,
    borderRightWidth: 4,
    borderBottomColor: colores.sombra,
    borderRightColor: colores.sombra,
  } as const;
}

/** Línea neón de 2 px (barra de pestañas, separadores destacados). */
export function lineaNeon(color: string = colores.primario) {
  return { borderTopWidth: 2, borderTopColor: color } as const;
}
