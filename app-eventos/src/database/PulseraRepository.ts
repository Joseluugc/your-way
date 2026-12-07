import type { SQLiteDatabase } from 'expo-sqlite';
import { normalizeTagUid } from '../domain/nfc/nfcTag.ts';
import type {
  EtiquetaActiva,
  MotivoRechazoPulsera,
  NuevaPulsera,
  PulseraPropia,
  PulseraRepositoryPort,
} from '../domain/nfc/vincularPulsera.ts';
import type { PulseraSyncLocalPort } from '../domain/nfc/syncPulseras.ts';
import { normalizedUidSql } from './nfcUidSql.ts';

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
export class PulseraRepository implements PulseraRepositoryPort, PulseraSyncLocalPort {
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
    await this.database.withTransactionAsync(async () => {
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
}
