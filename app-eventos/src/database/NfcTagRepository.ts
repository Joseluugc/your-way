import type { SQLiteDatabase } from 'expo-sqlite';
import type { NfcScanRecord, NfcTagRepositoryPort } from '../domain/nfc/scanTag.ts';
import type { NfcTagEventLookupPort, NfcTagRow, NfcTagType } from '../domain/nfc/nfcTag.ts';
import { normalizedUidSql } from './nfcUidSql.ts';

/** Usuario que todavía no tiene pulsera vinculada (para la prueba de concepto). */
export interface UserWithoutWristband {
  id: string;
  name: string;
}

/** Etiqueta de `nfc_tags` con el nombre de su usuario, estand o zona (simulador NFC). */
export interface NfcTagOption {
  uid: string;
  type: NfcTagType;
  label: string;
  /** Solo en pulseras: lo que llevaría su registro NDEF `p1`. */
  user_id: string | null;
  evento_id: string | null;
}

interface ScanRow {
  id: string;
  uid: string;
  uid_source: NfcScanRecord['uidSource'];
  tech_types: string;
  ndef_texts: string;
  resolution: NfcScanRecord['resolution'];
  duration_ms: number;
  scanned_at: string;
}

/**
 * `uid` sin separadores y en mayúsculas, igual que `normalizeTagUid`: el seed guarda los UID
 * con `:` (`04:A1:00:00:00:01`) y las pulseras vinculadas desde el móvil, sin ellos.
 */
const NORMALIZED_UID_SQL = normalizedUidSql('uid');

/**
 * Registro de lecturas de la prueba de concepto. Es solo local y de diagnóstico: se crea
 * aquí y no en `initializeDatabase.ts` para poder retirarlo sin dejar una migración
 * huérfana. `nfc_poc_scans` (primera versión) no admitía lecturas simuladas; como solo
 * tenía datos de diagnóstico, se elimina.
 */
const SCAN_LOG_SCHEMA = `
  DROP TABLE IF EXISTS nfc_poc_scans;
  CREATE TABLE IF NOT EXISTS nfc_scan_log (
    id TEXT PRIMARY KEY NOT NULL,
    uid TEXT NOT NULL,
    uid_source TEXT NOT NULL CHECK (uid_source IN ('HARDWARE', 'NDEF', 'SIMULATED')),
    tech_types TEXT NOT NULL,
    ndef_texts TEXT NOT NULL,
    resolution TEXT NOT NULL,
    duration_ms INTEGER NOT NULL,
    scanned_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_nfc_scan_log_scanned_at ON nfc_scan_log(scanned_at);
`;

function parseStringArray(json: string): string[] {
  try {
    const value: unknown = JSON.parse(json);
    return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
  } catch {
    return [];
  }
}

export class NfcTagRepository implements NfcTagRepositoryPort, NfcTagEventLookupPort {
  private readonly database: SQLiteDatabase;
  private schemaReady: Promise<void> | null = null;

  constructor(database: SQLiteDatabase) {
    this.database = database;
  }

  ensureSchema(): Promise<void> {
    this.schemaReady ??= this.database.execAsync(SCAN_LOG_SCHEMA);
    return this.schemaReady;
  }

  /** Busca por uid normalizado (ver `NORMALIZED_UID_SQL`). */
  async findByUid(uid: string): Promise<NfcTagRow | null> {
    return this.database.getFirstAsync<NfcTagRow>(
      `SELECT uid, type, user_id, stand_id, zone_id FROM nfc_tags
       WHERE ${NORMALIZED_UID_SQL} = ? AND deleted_at IS NULL
       LIMIT 1`,
      uid,
    );
  }

  async findByUidInEvent(eventoId: string, uid: string): Promise<NfcTagRow | null> {
    return this.database.getFirstAsync<NfcTagRow>(
      `SELECT uid, type, user_id, stand_id, zone_id FROM nfc_tags
       WHERE evento_id = ? AND ${NORMALIZED_UID_SQL} = ? AND deleted_at IS NULL
       LIMIT 1`,
      eventoId,
      uid,
    );
  }

  /**
   * Etiquetas activas del evento para el simulador: pulseras, estands y puertas, con nombre
   * legible. Sin evento no hay ninguna: la base local guarda también etiquetas de otros eventos.
   */
  async listTagOptions(eventoId: string | null): Promise<NfcTagOption[]> {
    if (!eventoId) return [];
    return this.database.getAllAsync<NfcTagOption>(
      `SELECT t.uid, t.type,
              COALESCE(u.name, s.name, z.name, t.uid) AS label,
              t.user_id, t.evento_id
       FROM nfc_tags AS t
       LEFT JOIN users AS u ON t.type = 'USER_WRISTBAND' AND u.id = t.user_id
       LEFT JOIN stands AS s ON t.type = 'STAND_POINT' AND s.id = t.stand_id
       LEFT JOIN zones AS z ON t.type = 'ZONE_CHECKPOINT' AND z.id = t.zone_id
       WHERE t.deleted_at IS NULL AND t.evento_id = ?
       ORDER BY CASE t.type
                  WHEN 'USER_WRISTBAND' THEN 0
                  WHEN 'STAND_POINT' THEN 1
                  ELSE 2
                END,
                label`,
      eventoId,
    );
  }

  async recordScan(record: NfcScanRecord): Promise<void> {
    await this.ensureSchema();
    await this.database.runAsync(
      `INSERT INTO nfc_scan_log (
         id, uid, uid_source, tech_types, ndef_texts, resolution, duration_ms, scanned_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      record.id,
      record.uid,
      record.uidSource,
      JSON.stringify(record.techTypes),
      JSON.stringify(record.ndefTexts),
      record.resolution,
      record.durationMs,
      record.scannedAt,
    );
  }

  async listRecentScans(limit = 20): Promise<NfcScanRecord[]> {
    await this.ensureSchema();
    const rows = await this.database.getAllAsync<ScanRow>(
      `SELECT * FROM nfc_scan_log ORDER BY scanned_at DESC, id DESC LIMIT ?`,
      limit,
    );
    return rows.map((row) => ({
      id: row.id,
      uid: row.uid,
      uidSource: row.uid_source,
      techTypes: parseStringArray(row.tech_types),
      ndefTexts: parseStringArray(row.ndef_texts),
      resolution: row.resolution,
      durationMs: row.duration_ms,
      scannedAt: row.scanned_at,
    }));
  }

  async listUsersWithoutWristband(): Promise<UserWithoutWristband[]> {
    return this.database.getAllAsync<UserWithoutWristband>(
      `SELECT u.id, u.name FROM users AS u
       WHERE NOT EXISTS (
         SELECT 1 FROM nfc_tags AS t
         WHERE t.user_id = u.id AND t.type = 'USER_WRISTBAND' AND t.deleted_at IS NULL
       )
       ORDER BY u.name`,
    );
  }

  /**
   * Vincula un tag físico a un usuario como pulsera de prueba, en el evento del usuario. Solo
   * para la prueba de concepto: la vinculación real (grabación NDEF, verificación y
   * sincronización) es la US-15.1 de la Spec 15.
   */
  async linkTestWristband(uid: string, userId: string): Promise<void> {
    await this.database.runAsync(
      `INSERT INTO nfc_tags (uid, type, user_id, stand_id, zone_id, evento_id)
       VALUES (?, 'USER_WRISTBAND', ?, NULL, NULL, (SELECT evento_id FROM users WHERE id = ?))`,
      uid,
      userId,
      userId,
    );
  }
}
