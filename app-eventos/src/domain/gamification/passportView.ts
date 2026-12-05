/**
 * View model de presentación del pasaporte de sellos (Spec 09a).
 * Sin imports de React Native ni Expo: se testea con Node (`tests/passportView.test.mjs`).
 * `construirPasaporte` lo rellena con los datos de SQLite (Spec 12, US-12.6).
 */
import type { GamificationStand } from './ports.ts';
import type { PassportStamp, PrizeTier, StandRating, UUID } from './types.ts';

export type EstrellasValoracion = 1 | 2 | 3 | 4 | 5;

/** Una tarjeta por estand del evento. Una tarjeta bloqueada nunca lleva el nombre del estand. */
export type PassportStampCardData =
  | { estado: 'BLOQUEADO'; standId: string }
  | {
      estado: 'DESBLOQUEADO';
      standId: string;
      standName: string;
      scannedAt: string; // ISO 8601
      xpGanada: number;
      estrellas: EstrellasValoracion | null;
    };

export interface PassportViewData {
  /** XP total ya calculado (incluye trivia, valoraciones e insignias): la pantalla no lo suma. */
  xpTotal: number;
  sellos: PassportStampCardData[]; // un elemento por estand del evento
  /** Tramos de premio del evento (Spec 12), en cualquier orden. */
  tramos: PrizeTier[];
}

export interface ProgresoPasaporte {
  conseguidos: number;
  total: number;
  porcentaje: number; // 0..100, entero (`Math.floor`); 0 si total = 0
  /** Tramo de mayor `porcentaje_minimo <= porcentaje`; `null` si no hay estands o ninguno. */
  tramoActual: PrizeTier | null;
  /** Tramo de menor `porcentaje_minimo > porcentaje`; `null` si no queda ninguno. */
  siguienteTramo: PrizeTier | null;
}

const MAX_ESTRELLAS = 5;

/**
 * Progreso a partir de conteos (Spec 12, US-12.6). `porcentaje` con `Math.floor`: el 100 % solo
 * se alcanza con todos los estands sellados. Sin estands no corresponde ningún tramo.
 */
export function progresoDesdeConteo(
  conseguidos: number,
  total: number,
  tramos: readonly PrizeTier[] = [],
): ProgresoPasaporte {
  const porcentaje = total === 0 ? 0 : Math.floor((conseguidos * 100) / total);
  const ordenados = [...tramos].sort((a, b) => a.porcentaje_minimo - b.porcentaje_minimo);
  const alcanzados = total === 0 ? [] : ordenados.filter((t) => t.porcentaje_minimo <= porcentaje);
  return {
    conseguidos,
    total,
    porcentaje,
    tramoActual: alcanzados.at(-1) ?? null,
    siguienteTramo: ordenados.find((t) => t.porcentaje_minimo > porcentaje) ?? null,
  };
}

/** Sellos conseguidos sobre el total de estands del evento. */
export function calcularProgreso(
  sellos: readonly PassportStampCardData[],
  tramos: readonly PrizeTier[] = [],
): ProgresoPasaporte {
  const conseguidos = sellos.filter((sello) => sello.estado === 'DESBLOQUEADO').length;
  return progresoDesdeConteo(conseguidos, sellos.length, tramos);
}

/** «66 % completado (2 de 3 stands)» o «Aún no hay stands». */
export function textoProgreso(progreso: ProgresoPasaporte): string {
  if (progreso.total === 0) return 'Aún no hay stands';
  const unidad = progreso.total === 1 ? 'stand' : 'stands';
  return `${progreso.porcentaje} % completado (${progreso.conseguidos} de ${progreso.total} ${unidad})`;
}

/**
 * «Al 100 %: Camiseta», «Has alcanzado el premio máximo» o `null` si el evento no tiene tramos
 * (o aún no tiene estands).
 */
export function textoSiguienteTramo(progreso: ProgresoPasaporte): string | null {
  if (progreso.siguienteTramo) {
    return `Al ${progreso.siguienteTramo.porcentaje_minimo} %: ${progreso.siguienteTramo.premio}`;
  }
  return progreso.tramoActual ? 'Has alcanzado el premio máximo' : null;
}

export interface DatosPasaporte {
  /** Estands del evento ya ordenados; se ignoran los borrados. */
  stands: readonly GamificationStand[];
  /** Sellos del asistente en el evento. */
  sellos: readonly PassportStamp[];
  valoraciones: readonly StandRating[];
  /** XP final del sello por `user_stamps.id` (transacción `STAMP`). */
  xpPorSello: ReadonlyMap<UUID, number>;
  xpTotal: number;
  tramos: readonly PrizeTier[];
}

/** Una tarjeta por estand activo: desbloqueada si tiene sello, bloqueada si no. */
export function construirPasaporte(datos: DatosPasaporte): PassportViewData {
  const selloPorStand = new Map(datos.sellos.map((sello) => [sello.stand_id, sello]));
  const estrellasPorStand = new Map(datos.valoraciones.map((v) => [v.stand_id, v.stars]));
  const sellos = datos.stands
    .filter((stand) => stand.deleted_at == null)
    .map((stand): PassportStampCardData => {
      const sello = selloPorStand.get(stand.id);
      if (!sello) return { estado: 'BLOQUEADO', standId: stand.id };
      return {
        estado: 'DESBLOQUEADO',
        standId: stand.id,
        standName: stand.name,
        scannedAt: sello.scanned_at,
        xpGanada: datos.xpPorSello.get(sello.id) ?? 0,
        estrellas: estrellasPorStand.get(stand.id) ?? null,
      };
    });
  return { xpTotal: datos.xpTotal, sellos, tramos: [...datos.tramos] };
}

function dosDigitos(valor: number): string {
  return String(valor).padStart(2, '0');
}

/** Fecha del sello en hora local con formato `dd/MM HH:mm`. */
export function formatearFechaSello(iso: string): string {
  const fecha = new Date(iso);
  const dia = dosDigitos(fecha.getDate());
  const mes = dosDigitos(fecha.getMonth() + 1);
  const horas = dosDigitos(fecha.getHours());
  const minutos = dosDigitos(fecha.getMinutes());
  return `${dia}/${mes} ${horas}:${minutos}`;
}

/** Estrellas en texto, p. ej. «★★★★☆». */
export function formatearEstrellas(estrellas: EstrellasValoracion): string {
  return '★'.repeat(estrellas) + '☆'.repeat(MAX_ESTRELLAS - estrellas);
}

/**
 * Etiqueta para el lector de pantalla. `indice` empieza en 0.
 * Bloqueada: «Sello 2 de 8, bloqueado» (sin el nombre del estand).
 * Desbloqueada: «Sello 1 de 8, Estand Café, conseguido el 27/11 a las 10:32, 100 XP, 4 de 5 estrellas».
 */
export function etiquetaAccesibleSello(
  card: PassportStampCardData,
  indice: number,
  total: number,
): string {
  const posicion = `Sello ${indice + 1} de ${total}`;
  if (card.estado === 'BLOQUEADO') return `${posicion}, bloqueado`;

  const [dia, hora] = formatearFechaSello(card.scannedAt).split(' ');
  const valoracion =
    card.estrellas === null ? 'sin valorar' : `${card.estrellas} de ${MAX_ESTRELLAS} estrellas`;
  return `${posicion}, ${card.standName}, conseguido el ${dia} a las ${hora}, ${card.xpGanada} XP, ${valoracion}`;
}
