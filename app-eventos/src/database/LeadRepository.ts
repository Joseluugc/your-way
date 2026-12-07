import type { SQLiteDatabase } from 'expo-sqlite';
import type {
  ContactoRemoto,
  LeadLocal,
  LeadRemoto,
  LeadSyncLocalPort,
} from '../domain/b2b/syncLeads.ts';
import { normalizeTagUid } from '../domain/nfc/nfcTag.ts';
import { guardarCursor, leerCursorGuardado } from './syncCursor.ts';

interface LeadPendienteRow {
  id: string;
  evento_id: string | null;
  scanner_user_id: string;
  scanned_user_id: string;
  tag_uid: string | null;
  scanned_at: string | null;
}

interface ContactoRow {
  contacto_nombre: string | null;
  contacto_empresa: string | null;
  contacto_linkedin_url: string | null;
  contacto_actualizado_at: string | null;
}

/**
 * Contactos B2B en el `leads` local (Spec 15). Un lead nuevo se guarda aquí como `pending` y
 * `syncLeads` lo sube, baja los del evento y rellena sus datos de contacto.
 */
export class LeadRepository implements LeadSyncLocalPort {
  private readonly database: SQLiteDatabase;

  constructor(database: SQLiteDatabase) {
    this.database = database;
  }

  async pendientes(userId: string): Promise<LeadLocal[]> {
    const rows = await this.database.getAllAsync<LeadPendienteRow>(
      `SELECT id, evento_id, scanner_user_id, scanned_user_id, tag_uid, scanned_at FROM leads
       WHERE scanner_user_id = ? AND sync_status = 'pending' AND deleted_at IS NULL
         AND scanned_user_id IS NOT NULL
       ORDER BY scanned_at, rowid`,
      userId,
    );
    return rows.map((row) => ({
      id: row.id,
      eventoId: row.evento_id,
      scannerUserId: row.scanner_user_id,
      scannedUserId: row.scanned_user_id,
      tagUid: row.tag_uid,
      scannedAt: row.scanned_at ?? new Date(0).toISOString(),
    }));
  }

  async marcarSincronizado(id: string): Promise<void> {
    await this.database.runAsync(`UPDATE leads SET sync_status = 'synced' WHERE id = ?`, id);
  }

  async descartar(id: string, ahora: string): Promise<void> {
    await this.database.runAsync(
      `UPDATE leads
       SET deleted_at = COALESCE(deleted_at, ?), updated_at = ?, sync_status = 'synced'
       WHERE id = ?`,
      ahora,
      ahora,
      id,
    );
  }

  cursorGuardado(scope: string): Promise<string | null> {
    return leerCursorGuardado(this.database, scope);
  }

  async aplicarLeadsRemotos(
    filas: LeadRemoto[],
    scope: string,
    cursor: string,
    ahora: string,
  ): Promise<void> {
    const ordenadas = [
      ...filas.filter((fila) => fila.deletedAt !== null),
      ...filas.filter((fila) => fila.deletedAt === null),
    ];
    await this.database.withTransactionAsync(async () => {
      for (const fila of ordenadas) {
        const local = await this.database.getFirstAsync<{ sync_status: string }>(
          'SELECT sync_status FROM leads WHERE id = ?',
          fila.id,
        );
        if (local?.sync_status === 'pending') continue;
        const contacto = fila.deletedAt === null ? await this.retirarMismaPareja(fila, ahora) : null;
        await this.database.runAsync(
          `INSERT INTO leads (
             id, evento_id, scanner_user_id, scanned_user_id, tag_uid, scanned_at,
             contacto_nombre, contacto_empresa, contacto_linkedin_url, contacto_actualizado_at,
             updated_at, deleted_at, sync_status
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'synced')
           ON CONFLICT(id) DO UPDATE SET
             evento_id = excluded.evento_id,
             scanner_user_id = excluded.scanner_user_id,
             scanned_user_id = excluded.scanned_user_id,
             tag_uid = excluded.tag_uid,
             scanned_at = excluded.scanned_at,
             updated_at = excluded.updated_at,
             deleted_at = excluded.deleted_at,
             sync_status = 'synced'`,
          fila.id,
          fila.eventoId,
          fila.scannerUserId,
          fila.scannedUserId,
          normalizeTagUid(fila.tagUid) ?? fila.tagUid,
          fila.scannedAt,
          contacto?.contacto_nombre ?? null,
          contacto?.contacto_empresa ?? null,
          contacto?.contacto_linkedin_url ?? null,
          contacto?.contacto_actualizado_at ?? null,
          fila.updatedAt,
          fila.deletedAt,
        );
      }
      await guardarCursor(this.database, scope, cursor);
    });
  }

  /**
   * El servidor admite un solo contacto activo por pareja y evento: si en local hay otro con
   * distinto id (capturado en otro móvil, o un pendiente que el servidor rechazaría con 23505),
   * se retira y la fila remota ocupa su lugar. Devuelve sus datos de contacto para conservarlos.
   */
  private async retirarMismaPareja(fila: LeadRemoto, ahora: string): Promise<ContactoRow | null> {
    const otros = await this.database.getAllAsync<ContactoRow & { id: string }>(
      `SELECT id, contacto_nombre, contacto_empresa, contacto_linkedin_url, contacto_actualizado_at
       FROM leads
       WHERE evento_id = ? AND scanner_user_id = ? AND scanned_user_id = ? AND id != ?
         AND deleted_at IS NULL`,
      fila.eventoId,
      fila.scannerUserId,
      fila.scannedUserId,
      fila.id,
    );
    for (const otro of otros) {
      await this.database.runAsync(
        `UPDATE leads SET deleted_at = ?, updated_at = ?, sync_status = 'synced' WHERE id = ?`,
        ahora,
        ahora,
        otro.id,
      );
    }
    return otros.find((otro) => otro.contacto_nombre !== null) ?? null;
  }

  async guardarContactos(
    eventoId: string,
    scannerUserId: string,
    contactos: ContactoRemoto[],
    ahora: string,
  ): Promise<number> {
    let actualizados = 0;
    await this.database.withTransactionAsync(async () => {
      for (const contacto of contactos) {
        const resultado = await this.database.runAsync(
          `UPDATE leads
           SET contacto_nombre = ?, contacto_empresa = ?, contacto_linkedin_url = ?,
               contacto_actualizado_at = ?
           WHERE evento_id = ? AND scanner_user_id = ? AND scanned_user_id = ?`,
          contacto.nombre,
          contacto.empresa,
          contacto.linkedinUrl,
          ahora,
          eventoId,
          scannerUserId,
          contacto.scannedUserId,
        );
        actualizados += resultado.changes;
      }
    });
    return actualizados;
  }
}
