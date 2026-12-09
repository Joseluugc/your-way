import type { SQLiteDatabase } from 'expo-sqlite';
import { enTransaccion } from './transaccion.ts';
import type { ClockPort, IdGeneratorPort } from '../domain/gamification/ports.ts';
import type { UUID } from '../domain/map/mapTypes.ts';
import {
  validarReto,
  type PreguntaCuestionario,
  type ResultadoIntento,
  type RetoStand,
} from '../domain/retos/reto.ts';
import type { IntentoDelAsistente } from '../domain/retos/intentos.ts';
import {
  columnasDeReto,
  retoDesdeColumnas,
  type RetoSincronizable,
} from '../domain/retos/sincronizacion.ts';
import { cryptoIds, systemClock } from '../lib/systemAdapters.ts';

/**
 * Retos de los stands e intentos de los asistentes en SQLite (Spec 13). Un stand tiene como mucho
 * un reto activo de cada tipo (Spec 17). Escribe primero en local:
 * los retos quedan `PENDING` y los intentos `synced = 0`; la subida es de la sincronización.
 * Solo `import type` de `expo-sqlite`: los tests lo ejecutan con Node.
 */

interface RetoRow {
  id: string;
  stand_id: string;
  tipo: 'CUESTIONARIO' | 'MINIJUEGO';
  preguntas_json: string | null;
  aciertos_minimos: number | null;
  segundos_por_pregunta: number | null;
  minijuego_id: string | null;
  puntuacion_minima: number | null;
  limite_segundos: number | null;
}

const RETO_COLUMNS = `id, stand_id, tipo, preguntas_json, aciertos_minimos, segundos_por_pregunta,
  minijuego_id, puntuacion_minima, limite_segundos`;
const RETO_SYNC_COLUMNS = `${RETO_COLUMNS}, evento_id, creado_por, created_at, updated_at, deleted_at`;

/** Error al guardar un reto que no es una validación del dominio (`RetoError`). */
export class RetoRepositoryError extends Error {
  readonly code: 'STAND_CON_OTRO_RETO' | 'RETO_NO_EXISTE';

  constructor(code: RetoRepositoryError['code']) {
    super(
      code === 'STAND_CON_OTRO_RETO'
        ? 'Este stand ya tiene un reto de este tipo.'
        : 'El reto no existe o ya se quitó.',
    );
    this.name = 'RetoRepositoryError';
    this.code = code;
  }
}

export interface InicioIntento {
  retoId: UUID;
  standId: UUID;
  eventoId: UUID;
  userId: UUID;
}

export interface CierreIntento {
  resultado: ResultadoIntento;
  aciertos?: number | null;
  puntuacion?: number | null;
}

interface RetoSyncRow extends RetoRow {
  evento_id: string;
  creado_por: string | null;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}

/** `JSON.parse` que devuelve `null` si el texto no es JSON válido. */
function leerJson(json: string | null): unknown {
  if (json === null) return null;
  try {
    return JSON.parse(json) as unknown;
  } catch {
    return null;
  }
}

/** Convierte la fila al tipo del dominio; `null` si está corrupta. */
function toReto(row: RetoRow): RetoStand | null {
  return retoDesdeColumnas({ ...row, preguntas: leerJson(row.preguntas_json) });
}

function toRetoSincronizable(row: RetoSyncRow): RetoSincronizable | null {
  const reto = toReto(row);
  if (reto === null) return null;
  return {
    reto,
    eventoId: row.evento_id,
    creadoPor: row.creado_por,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    deletedAt: row.deleted_at,
  };
}

/** Recorta los textos del cuestionario antes de guardarlo. */
function normalizarPreguntas(preguntas: readonly PreguntaCuestionario[]): PreguntaCuestionario[] {
  return preguntas.map((pregunta) => ({
    enunciado: pregunta.enunciado.trim(),
    opciones: pregunta.opciones.map((opcion) => opcion.trim()),
    correcta: pregunta.correcta,
  }));
}

export class RetoRepository {
  private readonly db: SQLiteDatabase;
  private readonly clock: ClockPort;
  private readonly ids: IdGeneratorPort;

  constructor(db: SQLiteDatabase, clock: ClockPort = systemClock, ids: IdGeneratorPort = cryptoIds) {
    this.db = db;
    this.clock = clock;
    this.ids = ids;
  }

  /** Retos activos del stand (como mucho uno por tipo); vacío si no tiene. */
  async getRetosDeStand(standId: UUID): Promise<RetoStand[]> {
    const rows = await this.db.getAllAsync<RetoRow>(
      `SELECT ${RETO_COLUMNS} FROM stand_retos
       WHERE stand_id = ? AND deleted_at IS NULL
       ORDER BY tipo, created_at, id`,
      standId,
    );
    return rows.map(toReto).filter((reto): reto is RetoStand => reto !== null);
  }

  /** Retos activos de los stands del evento. */
  async getRetosDeEvento(eventoId: UUID): Promise<RetoStand[]> {
    const rows = await this.db.getAllAsync<RetoRow>(
      `SELECT ${RETO_COLUMNS} FROM stand_retos
       WHERE evento_id = ? AND deleted_at IS NULL
       ORDER BY created_at, id`,
      eventoId,
    );
    return rows.map(toReto).filter((reto): reto is RetoStand => reto !== null);
  }

  /**
   * Crea o edita el reto del stand y lo deja `PENDING`. Valida con `validarReto` (lanza
   * `RetoError`); los permisos los comprueba quien llama con `puedeEditarReto`. Un stand solo
   * tiene un reto activo de cada tipo: si ya tiene otro del mismo tipo con distinto id, lanza
   * `RetoRepositoryError`. Editar no reinicia los intentos (se cuentan por stand y tipo).
   */
  async guardarReto(reto: RetoStand, eventoId: UUID, creadoPor: UUID | null): Promise<RetoStand> {
    const normalizado: RetoStand =
      reto.tipo === 'CUESTIONARIO' ? { ...reto, preguntas: normalizarPreguntas(reto.preguntas) } : reto;
    validarReto(normalizado);

    const ahora = this.clock.now().toISOString();
    const cuestionario = normalizado.tipo === 'CUESTIONARIO' ? normalizado : null;
    const minijuego = normalizado.tipo === 'MINIJUEGO' ? normalizado : null;

    await enTransaccion(this.db, async () => {
      const otro = await this.db.getFirstAsync<{ id: string }>(
        'SELECT id FROM stand_retos WHERE stand_id = ? AND tipo = ? AND deleted_at IS NULL AND id <> ?',
        normalizado.standId,
        normalizado.tipo,
        normalizado.id,
      );
      if (otro) throw new RetoRepositoryError('STAND_CON_OTRO_RETO');

      await this.db.runAsync(
        `INSERT INTO stand_retos (
           id, evento_id, stand_id, tipo, preguntas_json, aciertos_minimos, segundos_por_pregunta,
           minijuego_id, puntuacion_minima, limite_segundos, creado_por, created_at, updated_at,
           deleted_at, sync_status
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, 'PENDING')
         ON CONFLICT(id) DO UPDATE SET
           tipo = excluded.tipo,
           preguntas_json = excluded.preguntas_json,
           aciertos_minimos = excluded.aciertos_minimos,
           segundos_por_pregunta = excluded.segundos_por_pregunta,
           minijuego_id = excluded.minijuego_id,
           puntuacion_minima = excluded.puntuacion_minima,
           limite_segundos = excluded.limite_segundos,
           updated_at = excluded.updated_at,
           deleted_at = NULL,
           sync_status = 'PENDING'`,
        normalizado.id,
        eventoId,
        normalizado.standId,
        normalizado.tipo,
        cuestionario ? JSON.stringify(cuestionario.preguntas) : null,
        cuestionario ? cuestionario.aciertosMinimos : null,
        cuestionario ? cuestionario.segundosPorPregunta : null,
        minijuego ? minijuego.minijuegoId : null,
        minijuego ? minijuego.puntuacionMinima : null,
        minijuego ? minijuego.limiteSegundos : null,
        creadoPor,
        ahora,
        ahora,
      );
    });
    return normalizado;
  }

  /** Quita el reto (borrado lógico) y lo deja `PENDING`. Los intentos se conservan. */
  async quitarReto(retoId: UUID): Promise<void> {
    const resultado = await this.db.runAsync(
      `UPDATE stand_retos SET deleted_at = ?, updated_at = ?, sync_status = 'PENDING'
       WHERE id = ? AND deleted_at IS NULL`,
      this.clock.now().toISOString(),
      this.clock.now().toISOString(),
      retoId,
    );
    if (resultado.changes === 0) throw new RetoRepositoryError('RETO_NO_EXISTE');
  }

  /** Retos `PENDING` del evento (incluidos los quitados), para subirlos. Omite las filas corruptas. */
  async getRetosPendientes(eventoId: UUID): Promise<RetoSincronizable[]> {
    const rows = await this.db.getAllAsync<RetoSyncRow>(
      `SELECT ${RETO_SYNC_COLUMNS} FROM stand_retos
       WHERE evento_id = ? AND sync_status = 'PENDING'
       ORDER BY updated_at, id`,
      eventoId,
    );
    return rows
      .map(toRetoSincronizable)
      .filter((reto): reto is RetoSincronizable => reto !== null);
  }

  /**
   * Marca el reto como `SYNCED` solo si no ha cambiado desde que se leyó para subirlo (misma
   * `updated_at` y mismo `deleted_at`). Un cambio posterior lo deja `PENDING` para la siguiente.
   */
  async marcarRetoSincronizado(subido: RetoSincronizable): Promise<void> {
    await this.db.runAsync(
      `UPDATE stand_retos SET sync_status = 'SYNCED'
       WHERE id = ? AND updated_at = ? AND deleted_at IS ? AND sync_status = 'PENDING'`,
      subido.reto.id,
      subido.updatedAt,
      subido.deletedAt,
    );
  }

  /**
   * Aplica los retos bajados de Supabase. No abre transacción: lo llama `MapRepository` dentro de
   * la suya. Los quitados van primero, para liberar el stand antes de su reto nuevo. Un reto
   * `PENDING` local no se pisa. Si el stand ya tiene otro reto activo del mismo tipo en local, el
   * bajado se omite (se resolverá en la siguiente sincronización).
   */
  async aplicarRetosRemotos(retos: readonly RetoSincronizable[]): Promise<void> {
    const ordenados = [...retos].sort(
      (a, b) => Number(a.deletedAt === null) - Number(b.deletedAt === null),
    );
    for (const remoto of ordenados) {
      const { reto } = remoto;
      if (remoto.deletedAt === null) {
        const otro = await this.db.getFirstAsync<{ id: string }>(
          'SELECT id FROM stand_retos WHERE stand_id = ? AND tipo = ? AND deleted_at IS NULL AND id <> ?',
          reto.standId,
          reto.tipo,
          reto.id,
        );
        if (otro) continue;
      }
      const columnas = columnasDeReto(reto);
      await this.db.runAsync(
        `INSERT INTO stand_retos (
           id, evento_id, stand_id, tipo, preguntas_json, aciertos_minimos, segundos_por_pregunta,
           minijuego_id, puntuacion_minima, limite_segundos, creado_por, created_at, updated_at,
           deleted_at, sync_status
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'SYNCED')
         ON CONFLICT(id) DO UPDATE SET
           evento_id = excluded.evento_id,
           stand_id = excluded.stand_id,
           tipo = excluded.tipo,
           preguntas_json = excluded.preguntas_json,
           aciertos_minimos = excluded.aciertos_minimos,
           segundos_por_pregunta = excluded.segundos_por_pregunta,
           minijuego_id = excluded.minijuego_id,
           puntuacion_minima = excluded.puntuacion_minima,
           limite_segundos = excluded.limite_segundos,
           creado_por = excluded.creado_por,
           created_at = excluded.created_at,
           updated_at = excluded.updated_at,
           deleted_at = excluded.deleted_at,
           sync_status = 'SYNCED'
         WHERE stand_retos.sync_status != 'PENDING'`,
        reto.id,
        remoto.eventoId,
        reto.standId,
        columnas.tipo,
        columnas.preguntas === null ? null : JSON.stringify(columnas.preguntas),
        columnas.aciertos_minimos,
        columnas.segundos_por_pregunta,
        columnas.minijuego_id,
        columnas.puntuacion_minima,
        columnas.limite_segundos,
        remoto.creadoPor,
        remoto.createdAt,
        remoto.updatedAt,
        remoto.deletedAt,
      );
    }
  }

  /**
   * Intentos del usuario en el stand con el tipo de su reto, del más antiguo al más reciente
   * (Spec 17). Un intento en curso aparece como `ABANDONADO`: ya está gastado. El tipo sale del
   * reto aunque esté quitado; un intento sin reto en local cuenta como de minijuego, el tipo con
   * más intentos, para no perderlo.
   */
  async getIntentosDelStand(userId: UUID, standId: UUID): Promise<IntentoDelAsistente[]> {
    const rows = await this.db.getAllAsync<{ tipo: IntentoDelAsistente['tipo']; resultado: ResultadoIntento }>(
      `SELECT COALESCE(r.tipo, 'MINIJUEGO') AS tipo, i.resultado
       FROM reto_intentos i
       LEFT JOIN stand_retos r ON r.id = i.reto_id
       WHERE i.user_id = ? AND i.stand_id = ?
       ORDER BY i.created_at, i.id`,
      userId,
      standId,
    );
    return rows.map((row) => ({ tipo: row.tipo, resultado: row.resultado }));
  }

  /** Registra el intento al empezar, como `ABANDONADO` y en curso. Devuelve su id. */
  async iniciarIntento(inicio: InicioIntento): Promise<UUID> {
    const id = this.ids.uuid();
    await this.db.runAsync(
      `INSERT INTO reto_intentos (
         id, reto_id, stand_id, evento_id, user_id, resultado, aciertos, puntuacion,
         created_at, en_curso, synced
       ) VALUES (?, ?, ?, ?, ?, 'ABANDONADO', NULL, NULL, ?, 1, 0)`,
      id,
      inicio.retoId,
      inicio.standId,
      inicio.eventoId,
      inicio.userId,
      this.clock.now().toISOString(),
    );
    return id;
  }

  /**
   * Cierra un intento en curso con su resultado. Devuelve `false` si ya estaba cerrado (por
   * ejemplo, al abrir la app se cerró como `ABANDONADO`): el resultado no cambia.
   */
  async cerrarIntento(intentoId: UUID, cierre: CierreIntento): Promise<boolean> {
    const resultado = await this.db.runAsync(
      `UPDATE reto_intentos
       SET resultado = ?, aciertos = ?, puntuacion = ?, en_curso = 0, synced = 0
       WHERE id = ? AND en_curso = 1`,
      cierre.resultado,
      cierre.aciertos ?? null,
      cierre.puntuacion ?? null,
      intentoId,
    );
    return resultado.changes > 0;
  }

  /**
   * Cierra como `ABANDONADO` los intentos que quedaron a medias (la app se cerró durante el
   * reto). Se llama al abrir la app. Devuelve cuántos cerró.
   */
  async cerrarIntentosEnCurso(): Promise<number> {
    const resultado = await this.db.runAsync(
      `UPDATE reto_intentos SET resultado = 'ABANDONADO', en_curso = 0, synced = 0
       WHERE en_curso = 1`,
    );
    return resultado.changes;
  }
}
