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
  EtiquetaRemota,
  PulseraAnulada,
  PulseraBajadaLocalPort,
  PulseraSyncLocalPort,
} from '../domain/nfc/syncPulseras.ts';
import type { MotivoRechazoEtiquetaEstand } from '../domain/nfc/etiquetaEstand.ts';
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

  /** Borrado lógico con su motivo. También anula pegatinas de estand pendientes al bajar. */
  async rechazar(
    id: string,
    motivo: MotivoRechazoPulsera | MotivoRechazoEtiquetaEstand,
    ahora: string,
  ): Promise<void> {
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

  async aplicarEtiquetasRemotas(
    filas: EtiquetaRemota[],
    scope: string,
    cursor: string,
    ahora: string,
  ): Promise<PulseraAnulada[]> {
    const anuladas: PulseraAnulada[] = [];
    // Primero las liberadas: así una etiqueta liberada y asignada de nuevo no choca con los índices
    // únicos locales (UID por evento, pegatina por estand) dentro de la misma página.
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
        // Un cambio local sin subir (vinculación, asignación o liberación) manda hasta que se suba.
        if (local?.sync_status === 'pending') continue;
        if (fila.type === 'STAND_POINT' && !local && !(await this.existeEstand(fila.standId))) {
          // Liberada y sin copia local: no hay nada que guardar.
          if (fila.deletedAt !== null) continue;
          throw new Error(`La pegatina ${fila.id} es de un estand que aún no está en el móvil.`);
        }
        if (fila.type === 'ZONE_CHECKPOINT' && !local && !(await this.existeSala(fila.zoneId))) {
          if (fila.deletedAt !== null) continue;
          throw new Error(`La pegatina ${fila.id} es de una sala que aún no está en el móvil.`);
        }
        if (fila.deletedAt === null) {
          anuladas.push(...(await this.anularContradicciones(fila, ahora)));
        }
        await this.database.runAsync(
          `INSERT INTO nfc_tags (
             id, uid, type, user_id, stand_id, zone_id, evento_id, created_at, updated_at,
             deleted_at, sync_status, rechazo
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'synced', NULL)
           ON CONFLICT(id) DO UPDATE SET
             uid = excluded.uid,
             type = excluded.type,
             user_id = excluded.user_id,
             stand_id = excluded.stand_id,
             zone_id = excluded.zone_id,
             evento_id = excluded.evento_id,
             created_at = excluded.created_at,
             updated_at = excluded.updated_at,
             deleted_at = excluded.deleted_at,
             sync_status = 'synced'`,
          fila.id,
          normalizeTagUid(fila.uid) ?? fila.uid,
          fila.type,
          fila.userId,
          fila.standId,
          fila.zoneId ?? null,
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

  private async existeSala(zoneId: string): Promise<boolean> {
    const row = await this.database.getFirstAsync<{ id: string }>('SELECT id FROM zones WHERE id = ?', zoneId);
    return row !== null;
  }

  private async existeEstand(standId: string): Promise<boolean> {
    const row = await this.database.getFirstAsync<{ id: string }>('SELECT id FROM stands WHERE id = ?', standId);
    return row !== null;
  }

  /**
   * Antes de guardar una etiqueta activa del servidor, retira las filas locales activas que la
   * contradicen: otra etiqueta del evento con el mismo UID (el servidor solo admite una), otra
   * pulsera ya sincronizada del mismo miembro (una por miembro) y otra pegatina del mismo estand
   * (una por estand, 0021).
   *
   * Si la que choca es un cambio local pendiente, el servidor lo rechazaría con 23505: se anula ya
   * con su motivo, para avisar en «Mi pulsera» o en la ficha del estand. Una vinculación pendiente
   * del mismo miembro (hecha desde otro móvil) solo se retira: la del servidor ocupa su lugar.
   */
  private async anularContradicciones(fila: EtiquetaRemota, ahora: string): Promise<PulseraAnulada[]> {
    const choques = await this.database.getAllAsync<{
      id: string;
      type: EtiquetaActiva['type'];
      user_id: string | null;
      stand_id: string | null;
      zone_id: string | null;
      sync_status: 'pending' | 'synced';
    }>(
      `SELECT id, type, user_id, stand_id, zone_id, sync_status FROM nfc_tags
       WHERE evento_id = ? AND id != ? AND deleted_at IS NULL
         AND (
           ${UID_NORMALIZADO} = ?
           OR (type = 'USER_WRISTBAND' AND user_id = ? AND sync_status = 'synced')
           OR (type = 'STAND_POINT' AND stand_id = ?)
           OR (type = 'ZONE_CHECKPOINT' AND zone_id = ?)
         )`,
      fila.eventoId,
      fila.id,
      normalizeTagUid(fila.uid) ?? fila.uid,
      fila.userId,
      fila.standId,
      fila.zoneId ?? null,
    );
    const anuladas: PulseraAnulada[] = [];
    for (const choque of choques) {
      if (choque.sync_status === 'pending') {
        if (choque.type === 'USER_WRISTBAND' && choque.user_id !== fila.userId) {
          await this.rechazar(choque.id, 'PULSERA_DE_OTRO', ahora);
          anuladas.push({ id: choque.id, motivo: 'PULSERA_DE_OTRO' });
          continue;
        }
        if (choque.type === 'STAND_POINT') {
          const motivo: MotivoRechazoEtiquetaEstand =
            fila.type === 'STAND_POINT' && choque.stand_id === fila.standId
              ? 'ESTAND_CON_OTRA_ETIQUETA'
              : 'ETIQUETA_EN_USO';
          await this.rechazar(choque.id, motivo, ahora);
          continue;
        }
        if (choque.type === 'ZONE_CHECKPOINT') {
          const motivo: MotivoRechazoEtiquetaEstand =
            fila.type === 'ZONE_CHECKPOINT' && choque.zone_id === fila.zoneId
              ? 'SALA_CON_OTRA_ETIQUETA'
              : 'ETIQUETA_EN_USO';
          await this.rechazar(choque.id, motivo, ahora);
          continue;
        }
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
