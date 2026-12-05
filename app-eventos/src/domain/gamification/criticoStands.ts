/**
 * Insignia «Crítico de stands» (Spec 14b, US-14b.3). Sustituye a `EXPERT_CRITIC`.
 * Tres niveles según el porcentaje de stands activos del evento que el asistente ha valorado.
 * Los niveles conseguidos no se pierden aunque se añadan stands, y no dan XP.
 */
import type { AchievementCode } from './types.ts';

export type NivelCritico = 'BRONCE' | 'PLATA' | 'ORO';

export const NIVELES_CRITICO: readonly NivelCritico[] = ['BRONCE', 'PLATA', 'ORO'];

/** Porcentaje de stands valorados que da cada nivel. */
export const UMBRALES_CRITICO: Readonly<Record<NivelCritico, number>> = Object.freeze({
    BRONCE: 25,
    PLATA: 50,
    ORO: 100,
});

export const CODIGO_NIVEL_CRITICO: Readonly<Record<NivelCritico, AchievementCode>> = Object.freeze({
    BRONCE: 'CRITICO_BRONCE',
    PLATA: 'CRITICO_PLATA',
    ORO: 'CRITICO_ORO',
});

export const NOMBRE_NIVEL_CRITICO: Readonly<Record<NivelCritico, string>> = Object.freeze({
    BRONCE: 'Bronce',
    PLATA: 'Plata',
    ORO: 'Oro',
});

export interface ProgresoCritico {
    /** Stands activos del evento valorados. */
    valorados: number;
    /** Stands activos del evento. */
    total: number;
    nivelActual: NivelCritico | null;
    /** `null` con oro o sin stands. */
    siguiente: { nivel: NivelCritico; faltan: number } | null;
}

function assertContador(nombre: string, valor: number): void {
    if (!Number.isInteger(valor) || valor < 0) {
        throw new RangeError(`${nombre} debe ser un entero mayor o igual que 0.`);
    }
}

/** Un nivel se alcanza cuando `valorados × 100 ≥ umbral × total`, con `total ≥ 1`. */
function alcanza(nivel: NivelCritico, valorados: number, total: number): boolean {
    return total >= 1 && valorados * 100 >= UMBRALES_CRITICO[nivel] * total;
}

/** Valoraciones mínimas para alcanzar un nivel con `total` stands. */
function valoracionesNecesarias(nivel: NivelCritico, total: number): number {
    return Math.ceil((UMBRALES_CRITICO[nivel] * total) / 100);
}

/** Niveles alcanzados por el porcentaje que aún no están en `conseguidos`. */
export function nivelesNuevos(
    valorados: number,
    total: number,
    conseguidos: readonly NivelCritico[],
): NivelCritico[] {
    assertContador('valorados', valorados);
    assertContador('total', total);
    return NIVELES_CRITICO.filter(
        (nivel) => !conseguidos.includes(nivel) && alcanza(nivel, valorados, total),
    );
}

/**
 * Progreso que muestra el pasaporte. El nivel actual es el más alto conseguido (los niveles
 * no se pierden); el siguiente se calcula con el total de stands de ahora.
 */
export function progresoCritico(
    valorados: number,
    total: number,
    conseguidos: readonly NivelCritico[],
): ProgresoCritico {
    assertContador('valorados', valorados);
    assertContador('total', total);

    const alcanzados = NIVELES_CRITICO.filter(
        (nivel) => conseguidos.includes(nivel) || alcanza(nivel, valorados, total),
    );
    const nivelActual = alcanzados.length > 0 ? alcanzados[alcanzados.length - 1] : null;

    // El siguiente es el primer nivel por encima del actual: con oro no hay siguiente.
    const desde = nivelActual ? NIVELES_CRITICO.indexOf(nivelActual) + 1 : 0;
    const pendiente = total >= 1 ? NIVELES_CRITICO.slice(desde)[0] : undefined;
    const siguiente = pendiente
        ? { nivel: pendiente, faltan: Math.max(1, valoracionesNecesarias(pendiente, total) - valorados) }
        : null;

    return { valorados, total, nivelActual, siguiente };
}