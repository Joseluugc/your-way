import type { SQLiteDatabase } from 'expo-sqlite';
import { enTransaccion } from './transaccion.ts';
import { normalizeTagUid } from '../domain/nfc/nfcTag.ts';
import {
  TIPO_ETIQUETA_DE_PUNTO,
  type EtiquetaDelEvento,
  type EtiquetaEstand,
  type EtiquetaEstandRepositoryPort,
  type MotivoRechazoEtiquetaEstand,
  type NuevaEtiquetaEstand,
  type TipoPunto,
} from '../domain/nfc/etiquetaEstand.ts';
import type { EtiquetaEstandSyncLocalPort } from '../domain/nfc/syncEtiquetasEstand.ts';
import { normalizedUidSql } from './nfcUidSql.ts';

interface EtiquetaRow {
  id: string;
  uid: string;
  type: 'STAND_POINT' | 'ZONE_CHECKPOINT';
  /** `stand_id` o `zone_id`, según `type`. */
  punto_id: string;
  evento_id: string;
  created_at: string | null;
  deleted_at: string | null;
  sync_status: 'pending' | 'synced';
  rechazo: MotivoRechazoEtiquetaEstand | null;
}

const COLUMNAS =
  'id, uid, type, COALESCE(stand_id, zone_id) AS punto_id, evento_id, created_at, deleted_at, sync_status, rechazo';

function aEtiqueta(row: EtiquetaRow): EtiquetaEstand {
  return {
    id: row.id,
    uid: normalizeTagUid(row.uid) ?? row.uid,
    tipo: row.type === 'ZONE_CHECKPOINT' ? 'SALA' : 'STAND',
    standId: row.punto_id,
    eventoId: row.evento_id,
    createdAt: row.created_at ?? '',
    deletedAt: row.deleted_at,
    syncStatus: row.sync_status,
    rechazo: row.rechazo,
  };
}

/**
 * Pegatinas de los estands (Spec 16) o de las salas (Spec 17) en el `nfc_tags` local, según el
 * `tipo` con que se crea. Asignar y quitar escriben primero aquí, como `pending`;
 * `syncEtiquetasEstand` sube las de los dos tipos cuando hay red. La bajada la aplica
 * `PulseraRepository.aplicarEtiquetasRemotas`, junto con las pulseras.
 */
export class EtiquetaEstandRepository implements EtiquetaEstandRepositoryPort, EtiquetaEstandSyncLocalPort {
  private readonly database: SQLiteDatabase;
  private readonly type: 'STAND_POINT' | 'ZONE_CHECKPOINT';
  private readonly columna: 'stand_id' | 'zone_id';

  constructor(database: SQLiteDatabase, tipo: TipoPunto = 'STAND') {
    this.database = database;
    this.type = TIPO_ETIQUETA_DE_PUNTO[tipo];
    this.columna = tipo === 'SALA' ? 'zone_id' : 'stand_id';
  }

  async etiquetaDelEvento(eventoId: string, uid: string): Promise<EtiquetaDelEvento | null> {
    const row = await this.database.getFirstAsync<{
      type: EtiquetaDelEvento['type'];
      stand_id: string | null;
      stand_name: string | null;
      zone_id: string | null;
      zone_name: string | null;
    }>(
      `SELECT t.type, t.stand_id, s.name AS stand_name, t.zone_id, z.name AS zone_name
       FROM nfc_tags AS t
       LEFT JOIN stands AS s ON t.type = 'STAND_POINT' AND s.id = t.stand_id
       LEFT JOIN zones AS z ON t.type = 'ZONE_CHECKPOINT' AND z.id = t.zone_id
       WHERE t.evento_id = ? AND ${normalizedUidSql('t.uid')} = ? AND t.deleted_at IS NULL
       LIMIT 1`,
      eventoId,
      normalizeTagUid(uid) ?? uid,
    );
    if (!row) return null;
    return row.type === 'ZONE_CHECKPOINT'
      ? { type: row.type, standId: null, standName: null, zoneId: row.zone_id, zoneName: row.zone_name }
      : { type: row.type, standId: row.stand_id, standName: row.stand_name };
  }

  async etiquetaActiva(standId: string): Promise<EtiquetaEstand | null> {
    const row = await this.database.getFirstAsync<EtiquetaRow>(
      `SELECT ${COLUMNAS} FROM nfc_tags
       WHERE type = ? AND ${this.columna} = ? AND deleted_at IS NULL
       LIMIT 1`,
      this.type,
      standId,
    );
    return row ? aEtiqueta(row) : null;
  }

  /** La pegatina más reciente del estand, activa o no (para avisar de un rechazo). */
  async ultimaEtiqueta(standId: string): Promise<EtiquetaEstand | null> {
    const row = await this.database.getFirstAsync<EtiquetaRow>(
      `SELECT ${COLUMNAS} FROM nfc_tags
       WHERE type = ? AND ${this.columna} = ?
       ORDER BY created_at DESC, rowid DESC LIMIT 1`,
      this.type,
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
         ) VALUES (?, ?, ?, NULL, ?, ?, ?, ?, ?, NULL, 'pending', NULL)`,
        nueva.id,
        normalizeTagUid(nueva.uid) ?? nueva.uid,
        this.type,
        this.type === 'STAND_POINT' ? nueva.standId : null,
        this.type === 'ZONE_CHECKPOINT' ? nueva.standId : null,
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
       WHERE type = ? AND ${this.columna} = ? AND deleted_at IS NULL`,
      ahora,
      ahora,
      this.type,
      standId,
    );
    return resultado.changes;
  }

  /** Pendientes del evento de los dos tipos (estands y salas), para la subida. */
  async pendientes(eventoId: string): Promise<EtiquetaEstand[]> {
    const rows = await this.database.getAllAsync<EtiquetaRow>(
      `SELECT ${COLUMNAS} FROM nfc_tags
       WHERE type IN ('STAND_POINT', 'ZONE_CHECKPOINT') AND evento_id = ? AND sync_status = 'pending'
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
