import type { SQLiteDatabase } from 'expo-sqlite';
import { enTransaccion } from './transaccion.ts';
import { normalizeTagUid } from '../domain/nfc/nfcTag.ts';
import type {
  EtiquetaActiva,
  MotivoRechazoPulsera,
  NuevaPulsera,
  PulseraPropia,
  PulseraRepositoryPort,
} from '../domain/nfc/vincularPulsera.ts';
import type {
  PulseraAnulada,
  PulseraBajadaLocalPort,
  PulseraRemota,
  PulseraSyncLocalPort,
} from '../domain/nfc/syncPulseras.ts';
import { normalizedUidSql } from './nfcUidSql.ts';
import { guardarCursor, leerCursorGuardado } from './syncCursor.ts';

interface PulseraRow {
  id: string;
  uid: string;
  user_id: string;
  evento_id: string;
  created_at: string | null;
  deleted_at: string | null;
  sync_status: 'pending' | 'synced';
  rechazo: MotivoRechazoPulsera | null;
}

const COLUMNAS = 'id, uid, user_id, evento_id, created_at, deleted_at, sync_status, rechazo';
const UID_NORMALIZADO = normalizedUidSql('uid');

function aPulsera(row: PulseraRow): PulseraPropia {
  return {
    id: row.id,
    uid: normalizeTagUid(row.uid) ?? row.uid,
    userId: row.user_id,
    eventoId: row.evento_id,
    createdAt: row.created_at ?? '',
    deletedAt: row.deleted_at,
    syncStatus: row.sync_status,
    rechazo: row.rechazo,
  };
}

/**
 * Pulsera propia en el `nfc_tags` local (Spec 15, US-15.1 a US-15.3). Vincular y liberar
 * escriben primero aquí, como `pending`; `syncPulseras` lo sube cuando hay red.
 */
export class PulseraRepository
  implements PulseraRepositoryPort, PulseraSyncLocalPort, PulseraBajadaLocalPort
{
  private readonly database: SQLiteDatabase;

  constructor(database: SQLiteDatabase) {
    this.database = database;
  }

  async buscarEtiquetaActiva(eventoId: string, uid: string): Promise<EtiquetaActiva | null> {
    const row = await this.database.getFirstAsync<{ type: EtiquetaActiva['type']; user_id: string | null }>(
      `SELECT type, user_id FROM nfc_tags
       WHERE evento_id = ? AND ${UID_NORMALIZADO} = ? AND deleted_at IS NULL
       LIMIT 1`,
      eventoId,
      normalizeTagUid(uid) ?? uid,
    );
    return row ? { type: row.type, userId: row.user_id } : null;
  }

  async pulseraActiva(userId: string, eventoId: string): Promise<PulseraPropia | null> {
    const row = await this.database.getFirstAsync<PulseraRow>(
      `SELECT ${COLUMNAS} FROM nfc_tags
       WHERE type = 'USER_WRISTBAND' AND user_id = ? AND evento_id = ? AND deleted_at IS NULL
       ORDER BY created_at DESC LIMIT 1`,
      userId,
      eventoId,
    );
    return row ? aPulsera(row) : null;
  }

  /** La pulsera propia más reciente del evento, activa o no (para avisar de un rechazo). */
  async ultimaPulsera(userId: string, eventoId: string): Promise<PulseraPropia | null> {
    const row = await this.database.getFirstAsync<PulseraRow>(
      `SELECT ${COLUMNAS} FROM nfc_tags
       WHERE type = 'USER_WRISTBAND' AND user_id = ? AND evento_id = ?
       ORDER BY created_at DESC, rowid DESC LIMIT 1`,
      userId,
      eventoId,
    );
    return row ? aPulsera(row) : null;
  }

  async guardarVinculacion(nueva: NuevaPulsera, ahora: string): Promise<void> {
    await enTransaccion(this.database, async () => {
      await this.liberarActivas(nueva.userId, nueva.eventoId, ahora);
      await this.database.runAsync(
        `INSERT INTO nfc_tags (
           id, uid, type, user_id, stand_id, zone_id, evento_id, created_at, updated_at,
           deleted_at, sync_status, rechazo
         ) VALUES (?, ?, 'USER_WRISTBAND', ?, NULL, NULL, ?, ?, ?, NULL, 'pending', NULL)`,
        nueva.id,
        normalizeTagUid(nueva.uid) ?? nueva.uid,
        nueva.userId,
        nueva.eventoId,
        ahora,
        ahora,
      );
    });
  }

  /**
   * Libera (borrado lógico, `pending`) las pulseras activas de la persona en el evento. Lo usa
   * el abandono del evento (US-15.3). Devuelve cuántas ha liberado.
   */
  async liberarPulserasPropias(userId: string, eventoId: string, ahora: string): Promise<number> {
    return this.liberarActivas(userId, eventoId, ahora);
  }

  private async liberarActivas(userId: string, eventoId: string, ahora: string): Promise<number> {
    const resultado = await this.database.runAsync(
      `UPDATE nfc_tags
       SET deleted_at = ?, updated_at = ?, sync_status = 'pending'
       WHERE type = 'USER_WRISTBAND' AND user_id = ? AND evento_id = ? AND deleted_at IS NULL`,
      ahora,
      ahora,
      userId,
      eventoId,
    );
    return resultado.changes;
  }

  async pendientes(userId: string): Promise<PulseraPropia[]> {
    const rows = await this.database.getAllAsync<PulseraRow>(
      `SELECT ${COLUMNAS} FROM nfc_tags
       WHERE type = 'USER_WRISTBAND' AND user_id = ? AND sync_status = 'pending'
         AND evento_id IS NOT NULL
       ORDER BY created_at, rowid`,
      userId,
    );
    return rows.map(aPulsera);
  }

  async marcarSincronizada(id: string): Promise<void> {
    await this.database.runAsync(`UPDATE nfc_tags SET sync_status = 'synced' WHERE id = ?`, id);
  }

  async rechazar(id: string, motivo: MotivoRechazoPulsera, ahora: string): Promise<void> {
    await this.database.runAsync(
      `UPDATE nfc_tags
       SET deleted_at = COALESCE(deleted_at, ?), updated_at = ?, sync_status = 'synced', rechazo = ?
       WHERE id = ?`,
      ahora,
      ahora,
      motivo,
      id,
    );
  }

  cursorGuardado(scope: string): Promise<string | null> {
    return leerCursorGuardado(this.database, scope);
  }

  async aplicarPulserasRemotas(
    filas: PulseraRemota[],
    scope: string,
    cursor: string,
    ahora: string,
  ): Promise<PulseraAnulada[]> {
    const anuladas: PulseraAnulada[] = [];
    // Primero las liberadas: así una pulsera liberada y vinculada de nuevo no choca con el índice
    // único `idx_nfc_tags_uid_por_evento` dentro de la misma página.
    const ordenadas = [
      ...filas.filter((fila) => fila.deletedAt !== null),
      ...filas.filter((fila) => fila.deletedAt === null),
    ];
    await enTransaccion(this.database, async () => {
      for (const fila of ordenadas) {
        const local = await this.database.getFirstAsync<{ sync_status: string }>(
          'SELECT sync_status FROM nfc_tags WHERE id = ?',
          fila.id,
        );
        // Un cambio local sin subir (vinculación o liberación) manda hasta que se suba.
        if (local?.sync_status === 'pending') continue;
        if (fila.deletedAt === null) {
          anuladas.push(...(await this.anularContradicciones(fila, ahora)));
        }
        await this.database.runAsync(
          `INSERT INTO nfc_tags (
             id, uid, type, user_id, stand_id, zone_id, evento_id, created_at, updated_at,
             deleted_at, sync_status, rechazo
           ) VALUES (?, ?, 'USER_WRISTBAND', ?, NULL, NULL, ?, ?, ?, ?, 'synced', NULL)
           ON CONFLICT(id) DO UPDATE SET
             uid = excluded.uid,
             type = excluded.type,
             user_id = excluded.user_id,
             stand_id = NULL,
             zone_id = NULL,
             evento_id = excluded.evento_id,
             created_at = excluded.created_at,
             updated_at = excluded.updated_at,
             deleted_at = excluded.deleted_at,
             sync_status = 'synced'`,
          fila.id,
          normalizeTagUid(fila.uid) ?? fila.uid,
          fila.userId,
          fila.eventoId,
          fila.createdAt,
          fila.updatedAt,
          fila.deletedAt,
        );
      }
      await guardarCursor(this.database, scope, cursor);
    });
    return anuladas;
  }

  /**
   * Antes de guardar una pulsera activa del servidor, retira las filas locales activas que la
   * contradicen: otra etiqueta del evento con el mismo UID (el servidor solo admite una) y otra
   * pulsera ya sincronizada del mismo miembro (solo admite una por miembro). Si la del mismo UID
   * es una vinculación propia pendiente, el servidor la rechazaría con 23505: se anula ya con
   * `PULSERA_DE_OTRO` para avisar en «Mi pulsera». Si era del mismo miembro (vinculada desde otro
   * móvil), solo se retira: la del servidor ocupa su lugar.
   */
  private async anularContradicciones(fila: PulseraRemota, ahora: string): Promise<PulseraAnulada[]> {
    const choques = await this.database.getAllAsync<{
      id: string;
      user_id: string | null;
      sync_status: 'pending' | 'synced';
    }>(
      `SELECT id, user_id, sync_status FROM nfc_tags
       WHERE evento_id = ? AND id != ? AND deleted_at IS NULL
         AND (
           ${UID_NORMALIZADO} = ?
           OR (type = 'USER_WRISTBAND' AND user_id = ? AND sync_status = 'synced')
         )`,
      fila.eventoId,
      fila.id,
      normalizeTagUid(fila.uid) ?? fila.uid,
      fila.userId,
    );
    const anuladas: PulseraAnulada[] = [];
    for (const choque of choques) {
      if (choque.sync_status === 'pending' && choque.user_id !== fila.userId) {
        await this.rechazar(choque.id, 'PULSERA_DE_OTRO', ahora);
        anuladas.push({ id: choque.id, motivo: 'PULSERA_DE_OTRO' });
        continue;
      }
      await this.database.runAsync(
        `UPDATE nfc_tags SET deleted_at = ?, updated_at = ?, sync_status = 'synced' WHERE id = ?`,
        ahora,
        ahora,
        choque.id,
      );
    }
    return anuladas;
  }
}
