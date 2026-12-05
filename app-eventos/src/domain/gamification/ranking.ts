/**
 * Ranking de stands (Spec 04, FR-017; Spec 14b, US-14b.4; contracts/ranking-projection-port.md).
 * Media bayesiana con m = 5 para que un stand con pocas valoraciones no adelante a otro con
 * muchas solo por suerte.
 */
import type { StandRankingEntry } from './ports.ts';

export const BAYESIAN_M = 5;

/** Datos de un stand para calcular el ranking. */
export interface RankingInput {
    standId: string;
    standName: string;
    /** Número de valoraciones del stand. */
    ratingCount: number;
    /** Media de sus valoraciones; `null` si no tiene. */
    averageStars: number | null;
    stampCount: number;
    /** Los stands borrados lógicamente no aparecen. */
    deletedAt?: string | null;
}

function redondear2(valor: number): number {
    return Math.round(valor * 100) / 100;
}

/** `(v·R + m·C) / (v + m)`. Sin valoraciones vale `C`. */
export function bayesianScore(v: number, r: number | null, c: number): number {
    if (v <= 0 || r === null) {
        return c;
    }
    return (v * r + BAYESIAN_M * c) / (v + BAYESIAN_M);
}

/** Media de todas las valoraciones del evento (`C`); 0 si no hay ninguna. */
export function mediaGlobal(entries: readonly RankingInput[]): number {
    let suma = 0;
    let total = 0;
    for (const entry of entries) {
        if (entry.ratingCount > 0 && entry.averageStars !== null) {
            suma += entry.ratingCount * entry.averageStars;
            total += entry.ratingCount;
        }
    }
    return total === 0 ? 0 : suma / total;
}

/**
 * Ordena por media bayesiana (desc), después por número de valoraciones (desc) y por nombre
 * sin distinguir mayúsculas. Las posiciones son consecutivas aunque haya empates.
 */
export function rankStands(entries: readonly RankingInput[]): StandRankingEntry[] {
    const activos = entries.filter((entry) => !entry.deletedAt);
    const c = mediaGlobal(activos);

    return activos
        .map((entry) => {
            const average = entry.ratingCount > 0 ? entry.averageStars : null;
            return { entry, average, score: bayesianScore(entry.ratingCount, average, c) };
        })
        .sort(
            (a, b) =>
                b.score - a.score ||
                b.entry.ratingCount - a.entry.ratingCount ||
                a.entry.standName.localeCompare(b.entry.standName, 'es', { sensitivity: 'base' }),
        )
        .map(({ entry, average, score }, index) => ({
            standId: entry.standId,
            standName: entry.standName,
            position: index + 1,
            bayesianScore: redondear2(score),
            averageStars: average === null ? null : redondear2(average),
            ratingCount: average === null ? 0 : entry.ratingCount,
            stampCount: entry.stampCount,
        }));
}