/**
 * Constantes de movimiento (Spec 18), sin React Native para poder probarlas con Node.
 * Duraciones de `common-mobile-animation`: corta 100–150 ms (pulsar), media 250–350 ms
 * (entrar, modales, avisos), larga 400–600 ms (progreso). Nunca más de 600 ms.
 */
export const DURACION = { corta: 120, media: 300, larga: 500, maxima: 600 } as const;

/** Muelle rápido sin rebote apreciable (respuesta al toque y entradas). */
export const MUELLE = { damping: 18, stiffness: 220, mass: 1 } as const;
/** Muelle con algo de rebote (premios: sello, logro, acierto). */
export const MUELLE_VIVO = { damping: 11, stiffness: 260, mass: 1 } as const;
