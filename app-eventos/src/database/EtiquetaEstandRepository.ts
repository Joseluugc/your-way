import type { SQLiteDatabase } from 'expo-sqlite';
import { enTransaccion } from './transaccion.ts';
import { normalizeTagUid } from '../domain/nfc/nfcTag.ts';
import type {
  EtiquetaDelEvento,
  EtiquetaEstand,
  EtiquetaEstandRepositoryPort,
  MotivoRechazoEtiquetaEstand,
  NuevaEtiquetaEstand,
} from '../domain/nfc/etiquetaEstand.ts';
import type { EtiquetaEstandSyncLocalPort } from '../domain/nfc/syncEtiquetasEstand.ts';
import { normalizedUidSql } from './nfcUidSql.ts';

interface EtiquetaRow {
  id: string;
  uid: string;
  stand_id: string;
  evento_id: string;
  created_at: string | null;
  deleted_at: string | null;
  sync_status: 'pending' | 'synced';
  rechazo: MotivoRechazoEtiquetaEstand | null;
}

const COLUMNAS = 'id, uid, stand_id, evento_id, created_at, deleted_at, sync_status, rechazo';

function aEtiqueta(row: EtiquetaRow): EtiquetaEstand {
  return {
    id: row.id,
    uid: normalizeTagUid(row.uid) ?? row.uid,
    standId: row.stand_id,
    eventoId: row.evento_id,
    createdAt: row.created_at ?? '',
    deletedAt: row.deleted_at,
    syncStatus: row.sync_status,
    rechazo: row.rechazo,
  };
}

/**
 * Pegatinas de los estands en el `nfc_tags` local (Spec 16). Asignar y quitar escriben primero
 * aquí, como `pending`; `syncEtiquetasEstand` lo sube cuando hay red. La bajada la aplica
 * `PulseraRepository.aplicarEtiquetasRemotas`, junto con las pulseras.
 */
export class EtiquetaEstandRepository implements EtiquetaEstandRepositoryPort, EtiquetaEstandSyncLocalPort {
  private readonly database: SQLiteDatabase;

  constructor(database: SQLiteDatabase) {
    this.database = database;
  }

  async etiquetaDelEvento(eventoId: string, uid: string): Promise<EtiquetaDelEvento | null> {
    const row = await this.database.getFirstAsync<{
      type: EtiquetaDelEvento['type'];
      stand_id: string | null;
      stand_name: string | null;
    }>(
      `SELECT t.type, t.stand_id, s.name AS stand_name
       FROM nfc_tags AS t
       LEFT JOIN stands AS s ON t.type = 'STAND_POINT' AND s.id = t.stand_id
       WHERE t.evento_id = ? AND ${normalizedUidSql('t.uid')} = ? AND t.deleted_at IS NULL
       LIMIT 1`,
      eventoId,
      normalizeTagUid(uid) ?? uid,
    );
    return row ? { type: row.type, standId: row.stand_id, standName: row.stand_name } : null;
  }

  async etiquetaActiva(standId: string): Promise<EtiquetaEstand | null> {
    const row = await this.database.getFirstAsync<EtiquetaRow>(
      `SELECT ${COLUMNAS} FROM nfc_tags
       WHERE type = 'STAND_POINT' AND stand_id = ? AND deleted_at IS NULL
       LIMIT 1`,
      standId,
    );
    return row ? aEtiqueta(row) : null;
  }

  /** La pegatina más reciente del estand, activa o no (para avisar de un rechazo). */
  async ultimaEtiqueta(standId: string): Promise<EtiquetaEstand | null> {
    const row = await this.database.getFirstAsync<EtiquetaRow>(
      `SELECT ${COLUMNAS} FROM nfc_tags
       WHERE type = 'STAND_POINT' AND stand_id = ?
       ORDER BY created_at DESC, rowid DESC LIMIT 1`,
      standId,
    );
    return row ? aEtiqueta(row) : null;
  }

  async guardarAsignacion(nueva: NuevaEtiquetaEstand, ahora: string): Promise<void> {
    await enTransaccion(this.database, async () => {
      await this.liberarActiva(nueva.standId, ahora);
      await this.database.runAsync(
        `INSERT INTO nfc_tags (
           id, uid, type, user_id, stand_id, zone_id, evento_id, created_at, updated_at,
           deleted_at, sync_status, rechazo
         ) VALUES (?, ?, 'STAND_POINT', NULL, ?, NULL, ?, ?, ?, NULL, 'pending', NULL)`,
        nueva.id,
        normalizeTagUid(nueva.uid) ?? nueva.uid,
        nueva.standId,
        nueva.eventoId,
        ahora,
        ahora,
      );
    });
  }

  async quitar(standId: string, ahora: string): Promise<boolean> {
    return (await this.liberarActiva(standId, ahora)) > 0;
  }

  private async liberarActiva(standId: string, ahora: string): Promise<number> {
    const resultado = await this.database.runAsync(
      `UPDATE nfc_tags
       SET deleted_at = ?, updated_at = ?, sync_status = 'pending'
       WHERE type = 'STAND_POINT' AND stand_id = ? AND deleted_at IS NULL`,
      ahora,
      ahora,
      standId,
    );
    return resultado.changes;
  }

  async pendientes(eventoId: string): Promise<EtiquetaEstand[]> {
    const rows = await this.database.getAllAsync<EtiquetaRow>(
      `SELECT ${COLUMNAS} FROM nfc_tags
       WHERE type = 'STAND_POINT' AND evento_id = ? AND sync_status = 'pending'
       ORDER BY created_at, rowid`,
      eventoId,
    );
    return rows.map(aEtiqueta);
  }

  async marcarSincronizada(id: string): Promise<void> {
    await this.database.runAsync(`UPDATE nfc_tags SET sync_status = 'synced' WHERE id = ?`, id);
  }

  async rechazar(id: string, motivo: MotivoRechazoEtiquetaEstand, ahora: string): Promise<void> {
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
