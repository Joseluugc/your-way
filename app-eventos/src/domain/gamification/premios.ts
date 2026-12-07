/**
 * Premios de salida (Spec 12, US-12.7; TASK-44): tramos configurables por evento y resultado de
 * las RPC `consultar_premio` y `entregar_premio`. Se entrega un solo premio por persona y evento,
 * el del tramo más alto alcanzado, y el porcentaje lo decide el servidor.
 * Lógica pura, sin React Native ni Expo: los tests la ejecutan con Node.
 */
import type { WristbandReadResult } from '../b2b/doorAccess.ts';
import type { UUID } from '../map/mapTypes';
import type { PrizeTier } from './types.ts';

export const LIMITE_PREMIO = 100;

/** Tramo con los metadatos de su fila, tal como se sube o se baja. */
export interface TramoSincronizable extends PrizeTier {
  updated_at: string;
  deleted_at: string | null;
}

/** Tramo tal como lo escribe el `STAFF` en el editor; sin `id` si es nuevo. */
export interface BorradorTramo {
  id?: UUID;
  porcentaje: string;
  premio: string;
}

export class PremioError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PremioError';
  }
}

/**
 * Valida los tramos del editor y los devuelve normalizados (porcentaje entero 0–100 sin repetir,
 * premio de 1–100 caracteres sin espacios sobrantes). Lanza `PremioError` con el primero inválido.
 */
export function validarTramos(
  borradores: readonly BorradorTramo[],
): { id?: UUID; porcentaje_minimo: number; premio: string }[] {
  const vistos = new Set<number>();
  return borradores.map((borrador) => {
    const texto = borrador.porcentaje.trim();
    if (!/^\d{1,3}$/.test(texto) || Number(texto) > 100) {
      throw new PremioError('El porcentaje de cada tramo debe ser un número entero entre 0 y 100.');
    }
    const porcentaje = Number(texto);
    if (vistos.has(porcentaje)) {
      throw new PremioError(`Hay dos tramos con el ${porcentaje} %. Cada porcentaje solo puede usarse una vez.`);
    }
    vistos.add(porcentaje);
    const premio = borrador.premio.trim();
    if (premio.length === 0) {
      throw new PremioError(`Escribe el premio del tramo del ${porcentaje} %.`);
    }
    if (premio.length > LIMITE_PREMIO) {
      throw new PremioError(`El premio no puede superar los ${LIMITE_PREMIO} caracteres.`);
    }
    return { ...(borrador.id ? { id: borrador.id } : {}), porcentaje_minimo: porcentaje, premio };
  });
}

export interface CambiosTramos {
  /** Tramos nuevos o con el premio editado, ya validados. */
  guardar: PrizeTier[];
  /** Ids de los tramos que se quitan (borrado lógico). */
  quitar: UUID[];
}

/**
 * Compara los tramos del evento con los del editor. Valida todos antes de devolver nada.
 * Cambiar el porcentaje de un tramo lo sustituye por uno nuevo (se quita el anterior): así la
 * subida, que envía primero los quitados, nunca choca con la unicidad remota
 * `(evento_id, porcentaje_minimo)` aunque se intercambien porcentajes.
 */
export function calcularCambiosTramos(
  actuales: readonly PrizeTier[],
  borradores: readonly BorradorTramo[],
  eventoId: UUID,
  generarId: () => UUID,
): CambiosTramos {
  const validos = validarTramos(borradores);
  const porId = new Map(actuales.filter((t) => t.evento_id === eventoId).map((t) => [t.id, t]));
  const guardar: PrizeTier[] = [];
  const conservados = new Set<UUID>();

  for (const tramo of validos) {
    const anterior = tramo.id ? porId.get(tramo.id) : undefined;
    if (anterior && anterior.porcentaje_minimo === tramo.porcentaje_minimo) {
      conservados.add(anterior.id);
      if (anterior.premio !== tramo.premio) guardar.push({ ...anterior, premio: tramo.premio });
      continue;
    }
    guardar.push({
      id: generarId(),
      evento_id: eventoId,
      porcentaje_minimo: tramo.porcentaje_minimo,
      premio: tramo.premio,
    });
  }

  const quitar = [...porId.values()].filter((t) => !conservados.has(t.id)).map((t) => t.id);
  return { guardar, quitar };
}

// --- Consulta y entrega en la salida ---------------------------------------------------------

/** Premio ya entregado a la persona en el evento (copia del texto en el momento de la entrega). */
export interface EntregaPremio {
  premio: string;
  porcentaje: number;
  entregadoAt: string;
}

export type ConsultaPremio =
  | {
      resultado: 'consulta';
      porcentaje: number;
      sellados: number;
      total: number;
      /** Premio que corresponde ahora; `null` si no alcanza ningún tramo o no hay stands. */
      premio: string | null;
      entrega: EntregaPremio | null;
    }
  | { resultado: 'no_es_miembro' | 'no_autorizado' };

export type ResultadoEntregaPremio =
  | { resultado: 'entregado'; premio: string; porcentaje: number }
  | ({ resultado: 'ya_entregado' } & EntregaPremio)
  | { resultado: 'sin_premio'; porcentaje: number }
  | { resultado: 'no_es_miembro' | 'no_autorizado' };

/** RPC de premios. Lo implementa `src/sync/supabasePremios.ts`. Requieren red: nada se encola. */
export interface PremiosRemotePort {
  consultar(eventoId: UUID, userId: UUID): Promise<ConsultaPremio>;
  entregar(eventoId: UUID, userId: UUID): Promise<ResultadoEntregaPremio>;
}

function esPorcentaje(valor: unknown): valor is number {
  return typeof valor === 'number' && Number.isInteger(valor) && valor >= 0 && valor <= 100;
}

function esConteo(valor: unknown): valor is number {
  return typeof valor === 'number' && Number.isInteger(valor) && valor >= 0;
}

function esFecha(valor: unknown): valor is string {
  return typeof valor === 'string' && Number.isFinite(Date.parse(valor));
}

function leerEntrega(valor: Record<string, unknown>): EntregaPremio | null {
  const { premio, porcentaje, entregado_at: entregadoAt } = valor;
  if (typeof premio === 'string' && esPorcentaje(porcentaje) && esFecha(entregadoAt)) {
    return { premio, porcentaje, entregadoAt };
  }
  return null;
}

function comoObjeto(valor: unknown): Record<string, unknown> | null {
  return typeof valor === 'object' && valor !== null && !Array.isArray(valor)
    ? (valor as Record<string, unknown>)
    : null;
}

/** Lee el `jsonb` de `consultar_premio`. Lanza un error si no tiene la forma esperada. */
export function parsearConsultaPremio(valor: unknown): ConsultaPremio {
  const datos = comoObjeto(valor);
  if (datos) {
    const { resultado, porcentaje, sellados, total, premio, entrega } = datos;
    if (resultado === 'no_es_miembro' || resultado === 'no_autorizado') return { resultado };
    if (
      resultado === 'consulta' &&
      esPorcentaje(porcentaje) &&
      esConteo(sellados) &&
      esConteo(total) &&
      (premio === null || typeof premio === 'string')
    ) {
      const objetoEntrega = comoObjeto(entrega);
      const leida = objetoEntrega ? leerEntrega(objetoEntrega) : null;
      if (entrega === null || leida) {
        return { resultado, porcentaje, sellados, total, premio, entrega: leida };
      }
    }
  }
  throw new Error('La respuesta de consultar_premio no tiene la forma esperada.');
}

/** Lee el `jsonb` de `entregar_premio`. Lanza un error si no tiene la forma esperada. */
export function parsearResultadoEntrega(valor: unknown): ResultadoEntregaPremio {
  const datos = comoObjeto(valor);
  if (datos) {
    const { resultado, premio, porcentaje } = datos;
    if (resultado === 'no_es_miembro' || resultado === 'no_autorizado') return { resultado };
    if (resultado === 'sin_premio' && esPorcentaje(porcentaje)) return { resultado, porcentaje };
    if (resultado === 'entregado' && typeof premio === 'string' && esPorcentaje(porcentaje)) {
      return { resultado, premio, porcentaje };
    }
    if (resultado === 'ya_entregado') {
      const entrega = leerEntrega(datos);
      if (entrega) return { resultado, ...entrega };
    }
  }
  throw new Error('La respuesta de entregar_premio no tiene la forma esperada.');
}

/** Hora local `HH:mm`. */
export function formatearHoraEntrega(iso: string): string {
  const fecha = new Date(iso);
  return `${String(fecha.getHours()).padStart(2, '0')}:${String(fecha.getMinutes()).padStart(2, '0')}`;
}

export const MENSAJE_SIN_RED_PREMIO = 'Necesitas conexión para entregar el premio';

/** Tono del resultado; la pantalla lo acompaña siempre de texto. */
export type TonoPremio = 'ok' | 'aviso' | 'error';

export interface VistaPremio {
  tono: TonoPremio;
  titulo: string;
  detalle: string;
}

const NO_ES_MIEMBRO: VistaPremio = {
  tono: 'error',
  titulo: 'No es miembro del evento',
  detalle: 'Esta pulsera es de alguien que no pertenece al evento.',
};

const NO_AUTORIZADO: VistaPremio = {
  tono: 'error',
  titulo: 'No autorizado',
  detalle: 'Solo el staff del evento o el ADMIN organizador pueden entregar premios.',
};

function textoProgresoServidor(porcentaje: number, sellados: number, total: number): string {
  if (total === 0) return 'El evento aún no tiene stands.';
  const unidad = total === 1 ? 'stand' : 'stands';
  return `${porcentaje} % completado (${sellados} de ${total} ${unidad}).`;
}

/** Lo que ve el `STAFF` tras escanear la pulsera, antes de entregar. */
export function describirConsulta(consulta: ConsultaPremio): VistaPremio {
  switch (consulta.resultado) {
    case 'no_es_miembro':
      return NO_ES_MIEMBRO;
    case 'no_autorizado':
      return NO_AUTORIZADO;
    case 'consulta': {
      const progreso = textoProgresoServidor(consulta.porcentaje, consulta.sellados, consulta.total);
      if (consulta.entrega) {
        return {
          tono: 'aviso',
          titulo: `Ya se entregó: ${consulta.entrega.premio}, ${formatearHoraEntrega(consulta.entrega.entregadoAt)}`,
          detalle: progreso,
        };
      }
      if (consulta.premio === null) return { tono: 'aviso', titulo: 'Sin premio', detalle: progreso };
      return { tono: 'ok', titulo: `Le corresponde: ${consulta.premio}`, detalle: progreso };
    }
  }
}

/** Resultado de «Entregar premio», con los datos que devuelve el servidor. */
export function describirEntrega(resultado: ResultadoEntregaPremio): VistaPremio {
  switch (resultado.resultado) {
    case 'entregado':
      return {
        tono: 'ok',
        titulo: 'Premio entregado',
        detalle: `${resultado.premio} (${resultado.porcentaje} % completado).`,
      };
    case 'ya_entregado':
      return {
        tono: 'aviso',
        titulo: `Ya se entregó: ${resultado.premio}, ${formatearHoraEntrega(resultado.entregadoAt)}`,
        detalle: `Se entregó con el ${resultado.porcentaje} % completado. No se entrega otro premio.`,
      };
    case 'sin_premio':
      return {
        tono: 'aviso',
        titulo: 'Sin premio',
        detalle: `Con el ${resultado.porcentaje} % no alcanza ningún tramo de premio.`,
      };
    case 'no_es_miembro':
      return NO_ES_MIEMBRO;
    case 'no_autorizado':
      return NO_AUTORIZADO;
  }
}

/**
 * Aviso de una lectura de salida que no identifica a nadie. `null` si se identificó a la persona
 * o si el `STAFF` canceló la lectura.
 */
export function mensajeLecturaSalida(lectura: WristbandReadResult): string | null {
  switch (lectura.kind) {
    case 'WRISTBAND':
    case 'CANCELLED':
      return null;
    case 'NOT_A_WRISTBAND':
      return 'Esa etiqueta no es una pulsera de asistente.';
    case 'UNLINKED_WRISTBAND':
      return 'Pulsera sin vincular: no está vinculada a nadie de este evento.';
    case 'OTHER_EVENT':
      return 'Esta pulsera es de otro evento.';
    case 'UNKNOWN_WRISTBAND':
      return 'Pulsera no reconocida: puede estar sustituida o sin sincronizar.';
    case 'NOT_A_MEMBER':
      return `${lectura.user.name} ya no es miembro activo del evento.`;
    case 'READ_FAILED':
      return 'No se pudo leer la pulsera. Inténtalo de nuevo.';
  }
}
