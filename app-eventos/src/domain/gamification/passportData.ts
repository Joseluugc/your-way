/**
 * Datos reales del pasaporte (Spec 14b, US-14b.1; T080 de la Spec 04). Lógica pura, sin React
 * Native ni Expo: traduce lo leído de SQLite al contrato de la Spec 09a (`PassportViewData`)
 * y añade el progreso de «Crítico de stands» y los stands sellados sin valorar.
 */
import {
    CODIGO_NIVEL_CRITICO,
    NIVELES_CRITICO,
    progresoCritico,
    type NivelCritico,
    type ProgresoCritico,
} from './criticoStands.ts';
import { construirPasaporte, type PassportViewData } from './passportView.ts';
import type { GamificationStand } from './ports.ts';
import type { AchievementCode, PassportStamp, PrizeTier, StandRating, UUID } from './types.ts';

/** Lo que se lee de SQLite para un asistente en un evento. */
export interface PassportSource {
    eventoId: UUID;
    stands: readonly GamificationStand[];
    stamps: readonly PassportStamp[];
    ratings: readonly StandRating[];
    /** XP de cada sello: `final_xp` de su transacción `STAMP`, por id de sello. */
    stampXp: ReadonlyMap<UUID, number>;
    /** Suma de `xp_transactions` del asistente en el evento. */
    xpTotal: number;
    achievementCodes: readonly AchievementCode[];
    /** Tramos de premio del evento (Spec 12). */
    tramos: readonly PrizeTier[];
}

export interface StandSinValorar {
    id: UUID;
    name: string;
}

export interface PassportScreenData extends PassportViewData {
    critico: ProgresoCritico;
    /** Stands sellados y sin valorar, en el orden de las tarjetas. */
    sinValorar: StandSinValorar[];
}

const NIVEL_POR_CODIGO = new Map<AchievementCode, NivelCritico>(
    NIVELES_CRITICO.map((nivel) => [CODIGO_NIVEL_CRITICO[nivel], nivel]),
);

export function toPassportViewData(source: PassportSource): PassportScreenData {
    const stands = source.stands.filter(
        (stand) => stand.evento_id === source.eventoId && stand.deleted_at == null,
    );
    const stampByStand = new Map(source.stamps.map((stamp) => [stamp.stand_id, stamp]));
    const ratingByStand = new Map(source.ratings.map((rating) => [rating.stand_id, rating]));

    // Tarjetas y tramos: `construirPasaporte` (Spec 12); aquí se añaden la insignia y los sin valorar.
    const vista = construirPasaporte({
        stands,
        sellos: source.stamps,
        valoraciones: source.ratings,
        xpPorSello: source.stampXp,
        xpTotal: source.xpTotal,
        tramos: source.tramos,
    });

    const sinValorar = stands
        .filter((stand) => stampByStand.has(stand.id) && !ratingByStand.has(stand.id))
        .map((stand) => ({ id: stand.id, name: stand.name }));
    const valorados = stands.filter((stand) => ratingByStand.has(stand.id)).length;
    const conseguidos = source.achievementCodes
        .map((code) => NIVEL_POR_CODIGO.get(code))
        .filter((nivel): nivel is NivelCritico => nivel !== undefined);

    return {
        ...vista,
        critico: progresoCritico(valorados, stands.length, conseguidos),
        sinValorar,
    };
}

/** Texto del bloque de la insignia, p. ej. «Bronce · 3 de 8 valorados · Plata al valorar 1 más». */
export function textoProgresoCritico(progreso: ProgresoCritico, nombres: Readonly<Record<NivelCritico, string>>): string {
    const nivel = progreso.nivelActual ? nombres[progreso.nivelActual] : 'Sin nivel';
    const partes = [nivel, `${progreso.valorados} de ${progreso.total} valorados`];
    if (progreso.siguiente) {
        const { nivel: siguiente, faltan } = progreso.siguiente;
        partes.push(`${nombres[siguiente]} al valorar ${faltan} más`);
    }
    return partes.join(' · ');
}