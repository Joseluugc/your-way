import type { SQLiteDatabase } from 'expo-sqlite';
import { enTransaccion } from './transaccion.ts';
import {
  MAP_MOCK_ACCESS_LOGS,
  MAP_MOCK_STANDS,
  MAP_MOCK_ZONES,
  MAP_SEED_EVENTS,
  MAP_SEED_EVENT_IDS,
} from '../domain/map/mapMockData.ts';
import {
  DEMO_ACCESS_LOGS,
  DEMO_EVENTO,
  DEMO_NFC_TAGS,
  DEMO_LOGROS,
  DEMO_RETOS,
  DEMO_TRAMOS,
  DEV_USERS_WITHOUT_WRISTBAND,
  DEMO_STANDS,
  DEMO_USERS,
  DEMO_ZONES,
} from './demoSeedData.ts';
import { normalizedUidSql } from './nfcUidSql.ts';

export async function initializeDatabase(database: SQLiteDatabase): Promise<void> {
  await database.execAsync(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;

    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY NOT NULL,
      name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      role TEXT NOT NULL DEFAULT 'ATTENDEE'
        CHECK (role IN ('ATTENDEE', 'VIP', 'STAFF', 'EXHIBITOR')),
      company TEXT,
      linkedin_url TEXT,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS stands (
      id TEXT PRIMARY KEY NOT NULL,
      name TEXT NOT NULL,
      owner_id TEXT REFERENCES users(id) ON DELETE SET NULL,
      map_x REAL NOT NULL,
      map_y REAL NOT NULL
    );

    CREATE TABLE IF NOT EXISTS zones (
      id TEXT PRIMARY KEY NOT NULL,
      name TEXT NOT NULL,
      max_capacity INTEGER NOT NULL,
      current_capacity INTEGER DEFAULT 0,
      required_role TEXT DEFAULT 'ATTENDEE'
        CHECK (required_role IS NULL OR required_role IN ('ATTENDEE', 'VIP', 'STAFF', 'EXHIBITOR'))
    );

    CREATE TABLE IF NOT EXISTS nfc_tags (
      uid TEXT PRIMARY KEY NOT NULL,
      type TEXT NOT NULL CHECK (type IN ('USER_WRISTBAND', 'STAND_POINT', 'ZONE_CHECKPOINT')),
      user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
      stand_id TEXT REFERENCES stands(id) ON DELETE CASCADE,
      zone_id TEXT REFERENCES zones(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS stamps (
      id TEXT PRIMARY KEY NOT NULL,
      user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
      stand_id TEXT REFERENCES stands(id) ON DELETE CASCADE,
      scanned_at TEXT DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT unique_user_stand_stamp UNIQUE (user_id, stand_id)
    );

    CREATE TABLE IF NOT EXISTS ratings (
      id TEXT PRIMARY KEY NOT NULL,
      user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
      stand_id TEXT REFERENCES stands(id) ON DELETE CASCADE,
      score INTEGER CHECK (score BETWEEN 1 AND 5),
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS leads (
      id TEXT PRIMARY KEY NOT NULL,
      scanner_user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
      scanned_user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
      scanned_at TEXT DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS access_logs (
      id TEXT PRIMARY KEY NOT NULL,
      user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
      zone_id TEXT REFERENCES zones(id) ON DELETE CASCADE,
      action TEXT NOT NULL CHECK (action IN ('ENTRY', 'EXIT')),
      timestamp TEXT DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS eventos (
      id TEXT PRIMARY KEY NOT NULL,
      titulo TEXT NOT NULL,
      fecha_inicio TEXT NOT NULL,
      fecha_fin TEXT NOT NULL,
      ubicacion TEXT NOT NULL,
      descripcion TEXT,
      CHECK (fecha_fin > fecha_inicio)
    );

    CREATE TABLE IF NOT EXISTS local_sync_state (
      scope TEXT PRIMARY KEY NOT NULL,
      last_synced_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS local_map_metadata (
      scope TEXT PRIMARY KEY NOT NULL,
      event_id TEXT REFERENCES eventos(id) ON DELETE SET NULL,
      coordinate_system TEXT NOT NULL
    );
    INSERT OR IGNORE INTO local_map_metadata (scope, event_id, coordinate_system)
      VALUES ('default', NULL, 'map-units-0-100');

    CREATE TABLE IF NOT EXISTS cached_notifications (
      id TEXT PRIMARY KEY NOT NULL,
      type TEXT NOT NULL
        CHECK (type IN ('ORGANIZATION', 'SCHEDULE_CHANGE', 'CAPACITY_OPEN', 'CAPACITY_CLOSE')),
      title TEXT NOT NULL,
      message TEXT NOT NULL,
      zone_id TEXT,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_stamps_stand_id ON stamps(stand_id);
    CREATE INDEX IF NOT EXISTS idx_ratings_stand_id ON ratings(stand_id);
    CREATE INDEX IF NOT EXISTS idx_leads_scanned_at ON leads(scanned_at);
    CREATE INDEX IF NOT EXISTS idx_access_logs_zone_timestamp ON access_logs(zone_id, timestamp);
    CREATE INDEX IF NOT EXISTS idx_eventos_fecha_inicio ON eventos(fecha_inicio);
  `);
}

/** Expresión SQLite que genera un UUID v4 (versión 4 y variante 8, 9, a o b). */
const SQLITE_UUID_V4 = `lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4'
  || substr(lower(hex(randomblob(2))), 2) || '-'
  || substr('89ab', 1 + (abs(random()) % 4), 1)
  || substr(lower(hex(randomblob(2))), 2) || '-' || lower(hex(randomblob(6)))`;

/** Condición SQLite: `column` tiene forma de UUID (8-4-4-4-12 dígitos hexadecimales). */
function isSqliteUuid(column: string): string {
  return `length(${column}) = 36
    AND substr(${column}, 9, 1) = '-' AND substr(${column}, 14, 1) = '-'
    AND substr(${column}, 19, 1) = '-' AND substr(${column}, 24, 1) = '-'
    AND lower(replace(${column}, '-', '')) NOT GLOB '*[^0-9a-f]*'`;
}

/** Columnas locales que guardan el id de un evento (salvo `xp_transactions`, append-only). */
const EVENT_ID_REFERENCES: readonly (readonly [table: string, column: string])[] = [
  ['stands', 'evento_id'],
  ['local_map_metadata', 'event_id'],
  ['factions', 'evento_id'],
  ['attendee_factions', 'evento_id'],
  ['user_stamps', 'evento_id'],
  ['user_achievements', 'evento_id'],
  ['roulette_spins', 'evento_id'],
  ['gamification_config', 'evento_id'],
  ['ranking_cache', 'evento_id'],
  ['faction_score_cache', 'evento_id'],
];

/** Una columna que guarda el id de otra fila: `[tabla, columna]`. */
type ColumnReference = readonly [table: string, column: string];

/**
 * Columnas locales que referencian `users`, `zones` y `stands`. `xp_transactions` no aparece:
 * es append-only (Spec 04) y sus triggers impiden cambiarla.
 */
const USER_ID_REFERENCES: readonly ColumnReference[] = [
  ['stands', 'owner_id'],
  ['nfc_tags', 'user_id'],
  ['stamps', 'user_id'],
  ['ratings', 'user_id'],
  ['leads', 'scanner_user_id'],
  ['leads', 'scanned_user_id'],
  ['access_logs', 'user_id'],
  ['attendee_factions', 'user_id'],
  ['user_stamps', 'user_id'],
  ['stand_ratings', 'user_id'],
  ['user_achievements', 'user_id'],
  ['roulette_spins', 'user_id'],
];

const ZONE_ID_REFERENCES: readonly ColumnReference[] = [
  ['stands', 'zone_id'],
  ['nfc_tags', 'zone_id'],
  ['access_logs', 'zone_id'],
  ['cached_notifications', 'related_zone_id'],
  ['zone_occupancy_cache', 'zone_id'],
  ['flash_mission_alerts', 'zone_id'],
];

const STAND_ID_REFERENCES: readonly ColumnReference[] = [
  ['nfc_tags', 'stand_id'],
  ['stamps', 'stand_id'],
  ['ratings', 'stand_id'],
  ['stand_trivia', 'stand_id'],
  ['user_stamps', 'stand_id'],
  ['stand_ratings', 'stand_id'],
  ['ranking_cache', 'stand_id'],
];

/**
 * IDs del seed local antiguo (anterior a la Spec 06) y el UUID v4 fijo al que pasan. Los
 * usuarios, zonas y estands se asocian a su equivalente de la demo (`demoSeedData.ts`).
 */
const LEGACY_SEED_IDS: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  users: {
    'user-attendee-1': 'd1000000-0000-4000-8000-000000000001',
    'user-attendee-2': 'd1000000-0000-4000-8000-000000000002',
    'user-vip-1': 'd1000000-0000-4000-8000-000000000006',
    'user-staff-1': 'd1000000-0000-4000-8000-000000000008',
    'user-exhibitor-1': 'd1000000-0000-4000-8000-000000000010',
  },
  zones: {
    'zone-auditorium': 'd2000000-0000-4000-8000-000000000001',
    'zone-vip': 'd2000000-0000-4000-8000-000000000002',
  },
  stands: {
    'stand-tech': 'd3000000-0000-4000-8000-000000000001',
    'stand-ai': 'd3000000-0000-4000-8000-000000000002',
  },
  stamps: {
    'stamp-1': 'e1000000-0000-4000-8000-000000000001',
    'stamp-2': 'e1000000-0000-4000-8000-000000000002',
    'stamp-3': 'e1000000-0000-4000-8000-000000000003',
  },
  ratings: {
    'rating-1': 'e2000000-0000-4000-8000-000000000001',
    'rating-2': 'e2000000-0000-4000-8000-000000000002',
    'rating-3': 'e2000000-0000-4000-8000-000000000003',
  },
  leads: {
    'lead-1': 'e3000000-0000-4000-8000-000000000001',
    'lead-2': 'e3000000-0000-4000-8000-000000000002',
  },
  access_logs: {
    'access-1': 'e4000000-0000-4000-8000-000000000001',
    'access-2': 'e4000000-0000-4000-8000-000000000002',
  },
};

/** Tablas transaccionales que reciben las columnas de sincronización de la Spec 07. */
const TRANSACTIONAL_TABLES = ['stamps', 'ratings', 'leads', 'access_logs'] as const;

/**
 * SQL que crea la tabla temporal `<table>_id_map (old_id, new_id)` con las filas de `table`
 * cuyo id no es un UUID: los IDs conocidos del seed antiguo reciben su UUID fijo y el resto,
 * uno aleatorio.
 */
function createIdMap(table: string): string {
  const knownIds = Object.entries(LEGACY_SEED_IDS[table] ?? {})
    .map(([oldId, newId]) => `WHEN '${oldId}' THEN '${newId}'`)
    .join(' ');
  const newId = knownIds.length > 0 ? `CASE id ${knownIds} ELSE ${SQLITE_UUID_V4} END` : SQLITE_UUID_V4;
  return `CREATE TEMP TABLE ${table}_id_map AS
      SELECT id AS old_id, ${newId} AS new_id FROM ${table} WHERE NOT (${isSqliteUuid('id')});`;
}

/**
 * SQL que cambia el id de las filas de `table` según `<table>_id_map` y actualiza las columnas que
 * lo referencian. Si el UUID destino ya existe (p. ej. el seed de la demo ya creó a Ana), la fila
 * antigua se fusiona con él: sus referencias pasan a la existente y la antigua se borra. Si una
 * referencia choca con una restricción UNIQUE (el mismo sello en las dos filas), se conserva la de
 * la fila existente.
 */
function remapIds(table: string, references: readonly ColumnReference[]): string {
  const map = `${table}_id_map`;
  return `
    UPDATE OR IGNORE ${table}
      SET id = (SELECT new_id FROM ${map} WHERE old_id = ${table}.id)
      WHERE id IN (SELECT old_id FROM ${map});
    ${references
      .map(
        ([refTable, column]) => `UPDATE OR IGNORE ${refTable}
      SET ${column} = (SELECT new_id FROM ${map} WHERE old_id = ${refTable}.${column})
      WHERE ${column} IN (SELECT old_id FROM ${map});
    DELETE FROM ${refTable} WHERE ${column} IN (SELECT old_id FROM ${map});`,
      )
      .join('\n    ')}
    DELETE FROM ${table} WHERE id IN (SELECT old_id FROM ${map});
    DROP TABLE ${map};`;
}

const SEED_EVENTO_1_ID = '00000000-0000-4000-8000-000000000001';
const SEED_EVENTO_2_ID = '00000000-0000-4000-8000-000000000002';

/**
 * Migraciones versionadas con `PRAGMA user_version`: la posición en el array + 1 es la versión.
 * Nunca se edita una migración ya publicada; se añade una nueva al final.
 */
const MIGRATIONS: string[] = [
  // 1: columnas de sincronización de `eventos` (Spec 07). Las filas existentes quedan pendientes.
  `
    ALTER TABLE eventos ADD COLUMN updated_at TEXT;
    ALTER TABLE eventos ADD COLUMN deleted_at TEXT;
    ALTER TABLE eventos ADD COLUMN sync_status TEXT NOT NULL DEFAULT 'pending'
      CHECK (sync_status IN ('pending', 'synced'));
    UPDATE eventos SET updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now');
    -- Los IDs del seed antiguo no son UUID válidos para Postgres.
    UPDATE eventos SET id = '${SEED_EVENTO_1_ID}' WHERE id = 'evento-1';
    UPDATE eventos SET id = '${SEED_EVENTO_2_ID}' WHERE id = 'evento-2';
  `,
  // 2: adapta la caché de avisos al contrato EventNotification conservando el histórico.
  `
    ALTER TABLE cached_notifications RENAME TO cached_notifications_legacy;

    CREATE TABLE cached_notifications (
      id TEXT PRIMARY KEY NOT NULL,
      type TEXT NOT NULL
        CHECK (type IN ('ORGANIZATION_NOTICE', 'SCHEDULE_CHANGE', 'CAPACITY_ALERT')),
      title TEXT NOT NULL,
      content TEXT NOT NULL,
      related_zone_id TEXT REFERENCES zones(id) ON DELETE SET NULL,
      received_at TEXT NOT NULL,
      is_read INTEGER NOT NULL DEFAULT 0 CHECK (is_read IN (0, 1))
    );

    INSERT INTO cached_notifications (
      id, type, title, content, related_zone_id, received_at, is_read
    )
    SELECT
      legacy.id,
      CASE legacy.type
        WHEN 'ORGANIZATION' THEN 'ORGANIZATION_NOTICE'
        WHEN 'SCHEDULE_CHANGE' THEN 'SCHEDULE_CHANGE'
        WHEN 'CAPACITY_OPEN' THEN 'CAPACITY_ALERT'
        WHEN 'CAPACITY_CLOSE' THEN 'CAPACITY_ALERT'
      END,
      legacy.title,
      legacy.message,
      CASE
        WHEN EXISTS (SELECT 1 FROM zones WHERE zones.id = legacy.zone_id) THEN legacy.zone_id
        ELSE NULL
      END,
      legacy.created_at,
      0
    FROM cached_notifications_legacy AS legacy;

    DROP TABLE cached_notifications_legacy;
    CREATE INDEX idx_cached_notifications_received_at
      ON cached_notifications(received_at, id);
  `,
  // 3: asocia los estands existentes a un evento y crea su estado local de sincronización.
  `
    INSERT OR IGNORE INTO eventos (
      id, titulo, fecha_inicio, fecha_fin, ubicacion, descripcion, updated_at, sync_status
    ) VALUES
      ('${MAP_SEED_EVENTS[0].id}', '${MAP_SEED_EVENTS[0].titulo}', '${MAP_SEED_EVENTS[0].fecha_inicio}', '${MAP_SEED_EVENTS[0].fecha_fin}', '${MAP_SEED_EVENTS[0].ubicacion}', '${MAP_SEED_EVENTS[0].descripcion}', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), 'synced'),
      ('${MAP_SEED_EVENTS[1].id}', '${MAP_SEED_EVENTS[1].titulo}', '${MAP_SEED_EVENTS[1].fecha_inicio}', '${MAP_SEED_EVENTS[1].fecha_fin}', '${MAP_SEED_EVENTS[1].ubicacion}', '${MAP_SEED_EVENTS[1].descripcion}', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), 'synced');

    ALTER TABLE stands ADD COLUMN evento_id TEXT REFERENCES eventos(id) ON DELETE SET NULL;
    ALTER TABLE stands ADD COLUMN sync_status TEXT NOT NULL DEFAULT 'SYNCED'
      CHECK (sync_status IN ('PENDING', 'SYNCED'));
    UPDATE stands
      SET evento_id = (
        SELECT id FROM eventos ORDER BY fecha_inicio, id LIMIT 1
      )
      WHERE evento_id IS NULL;
    CREATE INDEX idx_stands_evento_id ON stands(evento_id);
  `,
  // 4: gamificación, pasaporte y valoración (Spec 04, data-model.md). Añade `stands.zone_id`,
  // crea las tablas del módulo y copia `stamps`/`ratings` sin generar XP retroactivo.
  // `stamps` y `ratings` se conservan por compatibilidad.
  `
    ALTER TABLE stands ADD COLUMN zone_id TEXT REFERENCES zones(id) ON DELETE SET NULL;
    CREATE INDEX idx_stands_zone_id ON stands(zone_id);
    ${MAP_MOCK_STANDS.filter((stand) => stand.zone_id !== null)
      .map(
        (stand) => `UPDATE stands SET zone_id = '${stand.zone_id}'
      WHERE id = '${stand.id}' AND zone_id IS NULL
        AND EXISTS (SELECT 1 FROM zones WHERE id = '${stand.zone_id}');`,
      )
      .join('\n    ')}

    CREATE TABLE factions (
      id TEXT PRIMARY KEY NOT NULL,
      evento_id TEXT NOT NULL REFERENCES eventos(id) ON DELETE CASCADE,
      name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 60),
      color_hex TEXT NOT NULL
        CHECK (length(color_hex) = 7 AND color_hex GLOB '#[0-9A-Fa-f][0-9A-Fa-f][0-9A-Fa-f][0-9A-Fa-f][0-9A-Fa-f][0-9A-Fa-f]'),
      UNIQUE (evento_id, name)
    );

    CREATE TABLE attendee_factions (
      id TEXT PRIMARY KEY NOT NULL,
      user_id TEXT NOT NULL,
      evento_id TEXT NOT NULL,
      faction_id TEXT NOT NULL REFERENCES factions(id),
      assigned_at TEXT NOT NULL,
      synced INTEGER NOT NULL DEFAULT 0 CHECK (synced IN (0, 1)),
      UNIQUE (user_id, evento_id)
    );
    CREATE INDEX idx_attendee_factions_faction_id ON attendee_factions(faction_id);
    CREATE INDEX idx_attendee_factions_synced ON attendee_factions(synced);

    CREATE TABLE stand_trivia (
      id TEXT PRIMARY KEY NOT NULL,
      stand_id TEXT NOT NULL UNIQUE REFERENCES stands(id) ON DELETE CASCADE,
      question TEXT NOT NULL CHECK (length(question) BETWEEN 1 AND 200),
      options_json TEXT NOT NULL
        CHECK (json_valid(options_json) AND json_array_length(options_json) = 3),
      correct_option_index INTEGER NOT NULL CHECK (correct_option_index BETWEEN 0 AND 2),
      bonus_xp INTEGER NOT NULL DEFAULT 50 CHECK (bonus_xp > 0)
    );

    CREATE TABLE user_stamps (
      id TEXT PRIMARY KEY NOT NULL,
      user_id TEXT NOT NULL,
      stand_id TEXT NOT NULL REFERENCES stands(id),
      evento_id TEXT NOT NULL,
      scanned_at TEXT NOT NULL,
      zone_level_at_scan TEXT
        CHECK (zone_level_at_scan IS NULL
          OR zone_level_at_scan IN ('available', 'medium', 'full', 'unavailable')),
      applied_multiplier REAL NOT NULL CHECK (applied_multiplier >= 1),
      trivia_result TEXT NOT NULL
        CHECK (trivia_result IN ('PENDING', 'CORRECT', 'WRONG', 'TIMEOUT', 'SKIPPED')),
      trivia_answered_at TEXT,
      synced INTEGER NOT NULL DEFAULT 0 CHECK (synced IN (0, 1)),
      UNIQUE (user_id, stand_id)
    );
    CREATE INDEX idx_user_stamps_user_evento ON user_stamps(user_id, evento_id);
    CREATE INDEX idx_user_stamps_stand_id ON user_stamps(stand_id);
    CREATE INDEX idx_user_stamps_synced ON user_stamps(synced);

    CREATE TABLE stand_ratings (
      id TEXT PRIMARY KEY NOT NULL,
      user_id TEXT NOT NULL,
      stand_id TEXT NOT NULL REFERENCES stands(id),
      stars INTEGER NOT NULL CHECK (stars BETWEEN 1 AND 5),
      created_at TEXT NOT NULL,
      synced INTEGER NOT NULL DEFAULT 0 CHECK (synced IN (0, 1)),
      UNIQUE (user_id, stand_id)
    );
    CREATE INDEX idx_stand_ratings_stand_id ON stand_ratings(stand_id);
    CREATE INDEX idx_stand_ratings_synced ON stand_ratings(synced);

    CREATE TABLE xp_transactions (
      id TEXT PRIMARY KEY NOT NULL,
      user_id TEXT NOT NULL,
      faction_id TEXT,
      evento_id TEXT NOT NULL,
      source_type TEXT NOT NULL
        CHECK (source_type IN ('STAMP', 'TRIVIA', 'RATING', 'ACHIEVEMENT', 'ROULETTE')),
      reference_id TEXT NOT NULL,
      base_xp INTEGER NOT NULL CHECK (base_xp > 0),
      multiplier REAL NOT NULL CHECK (multiplier >= 1),
      final_xp INTEGER NOT NULL,
      created_at TEXT NOT NULL,
      synced INTEGER NOT NULL DEFAULT 0 CHECK (synced IN (0, 1)),
      UNIQUE (source_type, reference_id)
    );
    CREATE INDEX idx_xp_transactions_user_evento ON xp_transactions(user_id, evento_id);
    CREATE INDEX idx_xp_transactions_faction_id ON xp_transactions(faction_id);
    CREATE INDEX idx_xp_transactions_synced ON xp_transactions(synced);

    -- Libro mayor append-only: sin DELETE y sin UPDATE salvo el cambio exclusivo de synced.
    CREATE TRIGGER xp_transactions_no_delete
    BEFORE DELETE ON xp_transactions
    BEGIN
      SELECT RAISE(ABORT, 'xp_transactions es append-only: no se pueden borrar filas');
    END;

    CREATE TRIGGER xp_transactions_only_synced_update
    BEFORE UPDATE ON xp_transactions
    WHEN NEW.id IS NOT OLD.id
      OR NEW.user_id IS NOT OLD.user_id
      OR NEW.faction_id IS NOT OLD.faction_id
      OR NEW.evento_id IS NOT OLD.evento_id
      OR NEW.source_type IS NOT OLD.source_type
      OR NEW.reference_id IS NOT OLD.reference_id
      OR NEW.base_xp IS NOT OLD.base_xp
      OR NEW.multiplier IS NOT OLD.multiplier
      OR NEW.final_xp IS NOT OLD.final_xp
      OR NEW.created_at IS NOT OLD.created_at
    BEGIN
      SELECT RAISE(ABORT, 'xp_transactions es append-only: solo se puede cambiar synced');
    END;

    CREATE TABLE user_achievements (
      id TEXT PRIMARY KEY NOT NULL,
      user_id TEXT NOT NULL,
      evento_id TEXT NOT NULL,
      code TEXT NOT NULL
        CHECK (code IN ('EARLY_BIRD', 'EXPERT_CRITIC', 'SECTOR_EXPLORER', 'SPEEDRUNNER')),
      unlocked_at TEXT NOT NULL,
      synced INTEGER NOT NULL DEFAULT 0 CHECK (synced IN (0, 1)),
      UNIQUE (user_id, evento_id, code)
    );
    CREATE INDEX idx_user_achievements_synced ON user_achievements(synced);

    CREATE TABLE roulette_spins (
      id TEXT PRIMARY KEY NOT NULL,
      user_id TEXT NOT NULL,
      evento_id TEXT NOT NULL,
      trigger_stamp_count INTEGER NOT NULL CHECK (trigger_stamp_count > 0),
      status TEXT NOT NULL CHECK (status IN ('PENDING', 'SPUN', 'CONSUMED', 'CLAIMED')),
      reward_type TEXT
        CHECK (reward_type IS NULL
          OR reward_type IN ('XP_200', 'MULTIPLIER_1_5', 'RAFFLE_TICKET', 'PHYSICAL_PRIZE')),
      spun_at TEXT,
      resolved_at TEXT,
      synced INTEGER NOT NULL DEFAULT 0 CHECK (synced IN (0, 1)),
      CHECK ((status = 'PENDING') = (reward_type IS NULL)),
      UNIQUE (user_id, evento_id, trigger_stamp_count)
    );
    CREATE INDEX idx_roulette_spins_synced ON roulette_spins(synced);

    CREATE TABLE gamification_config (
      evento_id TEXT PRIMARY KEY NOT NULL,
      spin_every_n_stamps INTEGER NOT NULL DEFAULT 3 CHECK (spin_every_n_stamps >= 1),
      roulette_weights_json TEXT NOT NULL
        DEFAULT '{"XP_200":40,"MULTIPLIER_1_5":30,"RAFFLE_TICKET":20,"PHYSICAL_PRIZE":10}'
        CHECK (json_valid(roulette_weights_json))
    );

    -- Tablas solo locales (cachés).
    CREATE TABLE zone_occupancy_cache (
      zone_id TEXT PRIMARY KEY NOT NULL,
      level TEXT NOT NULL CHECK (level IN ('available', 'medium', 'full', 'unavailable')),
      updated_at TEXT NOT NULL
    );

    CREATE TABLE flash_mission_alerts (
      zone_id TEXT PRIMARY KEY NOT NULL,
      last_sent_at TEXT NOT NULL
    );

    CREATE TABLE ranking_cache (
      evento_id TEXT NOT NULL,
      stand_id TEXT NOT NULL,
      score REAL NOT NULL,
      rating_count INTEGER NOT NULL DEFAULT 0,
      average REAL,
      stamp_count INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (evento_id, stand_id)
    );

    CREATE TABLE faction_score_cache (
      evento_id TEXT NOT NULL,
      faction_id TEXT NOT NULL,
      total_xp INTEGER NOT NULL DEFAULT 0,
      member_count INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (evento_id, faction_id)
    );

    -- Copia de los datos antiguos: ya están en el servidor (synced = 1) y no generan XP.
    INSERT OR IGNORE INTO user_stamps (
      id, user_id, stand_id, evento_id, scanned_at, zone_level_at_scan,
      applied_multiplier, trivia_result, trivia_answered_at, synced
    )
    SELECT
      legacy.id, legacy.user_id, legacy.stand_id, stand.evento_id,
      COALESCE(legacy.scanned_at, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
      NULL, 1.0, 'SKIPPED', NULL, 1
    FROM stamps AS legacy
    JOIN stands AS stand ON stand.id = legacy.stand_id
    WHERE legacy.user_id IS NOT NULL AND stand.evento_id IS NOT NULL
    ORDER BY legacy.scanned_at, legacy.id;

    -- Si hay varias valoraciones del mismo usuario y estand, se conserva la más antigua.
    INSERT OR IGNORE INTO stand_ratings (id, user_id, stand_id, stars, created_at, synced)
    SELECT
      legacy.id, legacy.user_id, legacy.stand_id, legacy.score,
      COALESCE(legacy.created_at, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')), 1
    FROM ratings AS legacy
    JOIN stands AS stand ON stand.id = legacy.stand_id
    WHERE legacy.user_id IS NOT NULL AND legacy.score IS NOT NULL
    ORDER BY legacy.created_at, legacy.id;
  `,
  // 5: `nfc_tags` pasa a tener `id` UUID como clave primaria y `uid` como clave natural UNIQUE,
  // igual que en Supabase (0003_core_audit.sql). Las etiquetas existentes reciben un UUID v4.
  `
    CREATE TABLE nfc_tags_v5 (
      id TEXT PRIMARY KEY NOT NULL,
      uid TEXT NOT NULL UNIQUE,
      type TEXT NOT NULL CHECK (type IN ('USER_WRISTBAND', 'STAND_POINT', 'ZONE_CHECKPOINT')),
      user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
      stand_id TEXT REFERENCES stands(id) ON DELETE CASCADE,
      zone_id TEXT REFERENCES zones(id) ON DELETE CASCADE
    );

    INSERT INTO nfc_tags_v5 (id, uid, type, user_id, stand_id, zone_id)
    SELECT
      lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4'
        || substr(lower(hex(randomblob(2))), 2) || '-'
        || substr('89ab', 1 + (abs(random()) % 4), 1)
        || substr(lower(hex(randomblob(2))), 2) || '-' || lower(hex(randomblob(6))),
      uid, type, user_id, stand_id, zone_id
    FROM nfc_tags;

    DROP TABLE nfc_tags;
    ALTER TABLE nfc_tags_v5 RENAME TO nfc_tags;
    CREATE INDEX idx_nfc_tags_user_id ON nfc_tags(user_id);
  `,
  // 6: `nfc_tags.id` genera un UUID v4 por defecto, como `gen_random_uuid()` en Supabase, para que
  // las altas que solo indican `uid` (p. ej. la vinculación de pulseras de la Spec 02) funcionen.
  `
    CREATE TABLE nfc_tags_v6 (
      id TEXT PRIMARY KEY NOT NULL DEFAULT (${SQLITE_UUID_V4}),
      uid TEXT NOT NULL UNIQUE,
      type TEXT NOT NULL CHECK (type IN ('USER_WRISTBAND', 'STAND_POINT', 'ZONE_CHECKPOINT')),
      user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
      stand_id TEXT REFERENCES stands(id) ON DELETE CASCADE,
      zone_id TEXT REFERENCES zones(id) ON DELETE CASCADE
    );

    INSERT INTO nfc_tags_v6 (id, uid, type, user_id, stand_id, zone_id)
    SELECT id, uid, type, user_id, stand_id, zone_id FROM nfc_tags;

    DROP TABLE nfc_tags;
    ALTER TABLE nfc_tags_v6 RENAME TO nfc_tags;
    CREATE INDEX idx_nfc_tags_user_id ON nfc_tags(user_id);
  `,
  // 7: los eventos creados con el formulario antiguo tenían como id `Date.now()` (p. ej.
  // "1794413030068"). Supabase exige UUID, así que su subida fallaba y bloqueaba la cola de
  // sincronización. Cada id no válido pasa a un UUID v4 nuevo y queda pendiente de subir; las
  // tablas que guardan el id del evento se actualizan antes de borrar la fila antigua.
  // `xp_transactions` no se toca: es append-only (Spec 04).
  `
    CREATE TEMP TABLE evento_id_map AS
      SELECT id AS old_id, ${SQLITE_UUID_V4} AS new_id
      FROM eventos
      WHERE NOT (${isSqliteUuid('id')});

    INSERT INTO eventos (
      id, titulo, fecha_inicio, fecha_fin, ubicacion, descripcion, updated_at, deleted_at, sync_status
    )
    SELECT map.new_id, e.titulo, e.fecha_inicio, e.fecha_fin, e.ubicacion, e.descripcion,
           strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), e.deleted_at, 'pending'
    FROM eventos AS e JOIN evento_id_map AS map ON map.old_id = e.id;

    ${EVENT_ID_REFERENCES.map(
      ([table, column]) => `UPDATE ${table}
      SET ${column} = (SELECT new_id FROM evento_id_map WHERE old_id = ${table}.${column})
      WHERE ${column} IN (SELECT old_id FROM evento_id_map);`,
    ).join('\n    ')}

    DELETE FROM eventos WHERE id IN (SELECT old_id FROM evento_id_map);
    DROP TABLE evento_id_map;
  `,
  // 8 (TASK-15): columnas de sincronización de la Spec 07 en las tablas transaccionales y paso a
  // UUID v4 de los IDs del seed antiguo (`user-attendee-1`, `zone-vip`, `stand-tech`,
  // `stamp-1`…), que Supabase rechazaría. Las FK no tienen ON UPDATE CASCADE, así que se
  // actualizan a mano; `defer_foreign_keys` aplaza su comprobación al COMMIT de la migración.
  // Las filas existentes quedan 'synced' (vienen del seed o de Supabase, como en la migración 4);
  // las nuevas nacen 'pending'.
  `
    PRAGMA defer_foreign_keys = ON;

    ${TRANSACTIONAL_TABLES.map(
      (table) => `ALTER TABLE ${table} ADD COLUMN updated_at TEXT;
    ALTER TABLE ${table} ADD COLUMN deleted_at TEXT;
    ALTER TABLE ${table} ADD COLUMN sync_status TEXT NOT NULL DEFAULT 'pending'
      CHECK (sync_status IN ('pending', 'synced'));
    UPDATE ${table} SET updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), sync_status = 'synced';
    CREATE INDEX idx_${table}_sync_status ON ${table}(sync_status);`,
    ).join('\n    ')}

    ${createIdMap('users')}
    ${remapIds('users', USER_ID_REFERENCES)}

    ${createIdMap('zones')}
    ${remapIds('zones', ZONE_ID_REFERENCES)}

    ${createIdMap('stands')}
    ${remapIds('stands', STAND_ID_REFERENCES)}

    -- La migración 4 copió stamps → user_stamps y ratings → stand_ratings con el mismo id.
    ${createIdMap('stamps')}
    UPDATE OR IGNORE user_stamps
      SET id = (SELECT new_id FROM stamps_id_map WHERE old_id = user_stamps.id)
      WHERE id IN (SELECT old_id FROM stamps_id_map);
    ${remapIds('stamps', [])}

    ${createIdMap('ratings')}
    UPDATE OR IGNORE stand_ratings
      SET id = (SELECT new_id FROM ratings_id_map WHERE old_id = stand_ratings.id)
      WHERE id IN (SELECT old_id FROM ratings_id_map);
    ${remapIds('ratings', [])}

    ${createIdMap('leads')}
    ${remapIds('leads', [])}

    ${createIdMap('access_logs')}
    ${remapIds('access_logs', [])}
  `,
  // 10 (TASK-26): gestion local de salas por evento y persistencia de puntos en el plano.
  `
    ALTER TABLE zones ADD COLUMN evento_id TEXT REFERENCES eventos(id) ON DELETE CASCADE;
    ALTER TABLE zones ADD COLUMN map_x REAL;
    ALTER TABLE zones ADD COLUMN map_y REAL;
    ALTER TABLE zones ADD COLUMN sync_status TEXT NOT NULL DEFAULT 'SYNCED'
      CHECK (sync_status IN ('PENDING', 'SYNCED'));
    UPDATE zones SET sync_status = 'SYNCED';
    UPDATE zones SET evento_id = (
      SELECT id FROM eventos ORDER BY fecha_inicio, id LIMIT 1
    ) WHERE evento_id IS NULL;
    CREATE INDEX idx_zones_evento_id ON zones(evento_id);
  `,
  // 11 (Spec 09b): códigos para unirse (asistentes y staff), organizador y fin del evento.
  // `finalizado_at` NULL = activo; solo lo cambia la RPC `finalizar_evento` y aquí solo se baja.
  // Se borra el cursor de `eventos` para volver a bajar todos los eventos con las columnas nuevas.
  `
    ALTER TABLE eventos ADD COLUMN codigo TEXT;
    ALTER TABLE eventos ADD COLUMN codigo_staff TEXT;
    ALTER TABLE eventos ADD COLUMN organizador_id TEXT;
    ALTER TABLE eventos ADD COLUMN finalizado_at TEXT;
    DELETE FROM local_sync_state WHERE scope = 'eventos';
  `,
  // 12 (Spec 11): aforo global obligatorio y metadatos locales/remotos del plano.
  // `aforo_configurado = 0` identifica placeholders heredados para no sincronizar el default.
  `
    ALTER TABLE eventos ADD COLUMN aforo_global INTEGER NOT NULL DEFAULT 1
      CHECK (aforo_global BETWEEN 1 AND 2147483647);
    ALTER TABLE eventos ADD COLUMN mapa_path TEXT;
    ALTER TABLE eventos ADD COLUMN mapa_local_uri TEXT;
    ALTER TABLE eventos ADD COLUMN mapa_sync_status TEXT NOT NULL DEFAULT 'none'
      CHECK (mapa_sync_status IN ('none', 'pending', 'synced'));
    ALTER TABLE eventos ADD COLUMN aforo_configurado INTEGER NOT NULL DEFAULT 0
      CHECK (aforo_configurado IN (0, 1));
    DELETE FROM local_sync_state WHERE scope = 'eventos';
  `,
  // 13 (Spec 11): diferencia una baja local del plano de una descarga aún pendiente.
  `
    ALTER TABLE eventos ADD COLUMN mapa_eliminar_pendiente INTEGER NOT NULL DEFAULT 0
      CHECK (mapa_eliminar_pendiente IN (0, 1));
  `,
  // 14 (Spec 11 / TASK-37): snapshot local del recuento activo de miembros del evento.
  `
    CREATE TABLE evento_miembros_resumen_local (
      evento_id TEXT PRIMARY KEY NOT NULL REFERENCES eventos(id) ON DELETE CASCADE,
      miembros_activos INTEGER NOT NULL CHECK (miembros_activos >= 0),
      actualizado_at TEXT NOT NULL
    );
  `,
  // 15 (Spec 12 / TASK-39): eventos antiguos quedan abiertos; los nuevos nacen en preparación.
  `
    ALTER TABLE eventos ADD COLUMN abierto_at TEXT;
    UPDATE eventos
    SET abierto_at = COALESCE(updated_at, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    WHERE abierto_at IS NULL;
    DELETE FROM local_sync_state WHERE scope = 'eventos';
  `,
  // 16 (Spec 12 / TASK-39): salas poligonales; las filas antiguas conservan geometría NULL.
  `
    ALTER TABLE zones ADD COLUMN area_json TEXT
      CHECK (
        area_json IS NULL OR (
          json_valid(area_json) AND json_type(area_json) = 'array'
          AND json_array_length(area_json) BETWEEN 3 AND 20
        )
      );
    ALTER TABLE zones ADD COLUMN creado_por TEXT;
    ALTER TABLE zones ADD COLUMN updated_at TEXT;
    ALTER TABLE zones ADD COLUMN deleted_at TEXT;
    UPDATE zones
    SET updated_at = COALESCE(updated_at, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
  `,
  // 17 (Spec 12 / TASK-40): autoría y borrado lógico de stands; elimina persistencia de bonos por zona.
  `
    ALTER TABLE stands ADD COLUMN creado_por TEXT;
    ALTER TABLE stands ADD COLUMN deleted_at TEXT;

    DROP TABLE IF EXISTS zone_occupancy_cache;
    DROP TABLE IF EXISTS flash_mission_alerts;

    DROP INDEX IF EXISTS idx_user_achievements_synced;
    ALTER TABLE user_achievements RENAME TO user_achievements_v16;
    CREATE TABLE user_achievements (
      id TEXT PRIMARY KEY NOT NULL,
      user_id TEXT NOT NULL,
      evento_id TEXT NOT NULL,
      code TEXT NOT NULL
        CHECK (code IN ('EARLY_BIRD', 'EXPERT_CRITIC', 'SPEEDRUNNER')),
      unlocked_at TEXT NOT NULL,
      synced INTEGER NOT NULL DEFAULT 0 CHECK (synced IN (0, 1)),
      UNIQUE (user_id, evento_id, code)
    );
    INSERT INTO user_achievements (id, user_id, evento_id, code, unlocked_at, synced)
    SELECT id, user_id, evento_id, code, unlocked_at, synced
    FROM user_achievements_v16
    WHERE code <> 'SECTOR_EXPLORER';
    DROP TABLE user_achievements_v16;
    CREATE INDEX idx_user_achievements_synced ON user_achievements(synced);
  `,
  // 18 (Spec 14a / TASK-51; `user_version` 17, porque los comentarios se saltan el 9):
  // valoración del evento (`event_ratings`) e insignia «Crítico de stands» (`CRITICO_*`,
  // Spec 14b) en `user_achievements`. Sin FK a `users`: el `users` local
  // no guarda al ADMIN ni a todos los asistentes. En el móvil del organizador también guarda
  // las valoraciones bajadas (`synced = 1`). SQLite no permite cambiar un CHECK, así que
  // `user_achievements` se reconstruye como en la nº 17, conservando todas sus filas.
  `
    CREATE TABLE event_ratings (
      id TEXT PRIMARY KEY NOT NULL,
      evento_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      stars INTEGER NOT NULL CHECK (stars BETWEEN 1 AND 5),
      comment TEXT CHECK (comment IS NULL OR length(comment) BETWEEN 1 AND 500),
      created_at TEXT NOT NULL,
      synced INTEGER NOT NULL DEFAULT 0 CHECK (synced IN (0, 1)),
      UNIQUE (evento_id, user_id)
    );
    CREATE INDEX idx_event_ratings_synced ON event_ratings(synced);

    DROP INDEX IF EXISTS idx_user_achievements_synced;
    ALTER TABLE user_achievements RENAME TO user_achievements_v17;
    CREATE TABLE user_achievements (
      id TEXT PRIMARY KEY NOT NULL,
      user_id TEXT NOT NULL,
      evento_id TEXT NOT NULL,
      code TEXT NOT NULL
        CHECK (code IN ('EARLY_BIRD', 'EXPERT_CRITIC', 'SPEEDRUNNER',
                        'CRITICO_BRONCE', 'CRITICO_PLATA', 'CRITICO_ORO')),
      unlocked_at TEXT NOT NULL,
      synced INTEGER NOT NULL DEFAULT 0 CHECK (synced IN (0, 1)),
      UNIQUE (user_id, evento_id, code)
    );
    INSERT INTO user_achievements (id, user_id, evento_id, code, unlocked_at, synced)
    SELECT id, user_id, evento_id, code, unlocked_at, synced
    FROM user_achievements_v17;
    DROP TABLE user_achievements_v17;
    CREATE INDEX idx_user_achievements_synced ON user_achievements(synced);
  `,
  // 19 (Spec 13; `user_version` 18): retos de los stands e intentos de los asistentes.
  // `stand_retos` sigue el patrón PENDING/SYNCED de stands y salas. `reto_intentos` solo se
  // sube: un intento nace `ABANDONADO` y `en_curso = 1` al empezar, y se cierra al terminar.
  // Sin FK: el `users` local no guarda a todos y los retos pueden bajar antes que sus stands.
  `
    CREATE TABLE stand_retos (
      id TEXT PRIMARY KEY NOT NULL,
      evento_id TEXT NOT NULL,
      stand_id TEXT NOT NULL,
      tipo TEXT NOT NULL CHECK (tipo IN ('CUESTIONARIO', 'MINIJUEGO')),
      preguntas_json TEXT,
      aciertos_minimos INTEGER,
      segundos_por_pregunta INTEGER CHECK (segundos_por_pregunta BETWEEN 5 AND 120),
      minijuego_id TEXT,
      puntuacion_minima INTEGER CHECK (puntuacion_minima > 0),
      limite_segundos INTEGER CHECK (limite_segundos BETWEEN 10 AND 600),
      creado_por TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      deleted_at TEXT,
      sync_status TEXT NOT NULL DEFAULT 'SYNCED' CHECK (sync_status IN ('PENDING', 'SYNCED')),
      CHECK (
        (tipo = 'CUESTIONARIO'
          AND json_valid(preguntas_json) AND json_type(preguntas_json) = 'array'
          AND json_array_length(preguntas_json) BETWEEN 1 AND 10
          AND aciertos_minimos BETWEEN 1 AND json_array_length(preguntas_json)
          AND minijuego_id IS NULL AND puntuacion_minima IS NULL AND limite_segundos IS NULL)
        OR
        (tipo = 'MINIJUEGO'
          AND minijuego_id IS NOT NULL AND puntuacion_minima IS NOT NULL
          AND preguntas_json IS NULL AND aciertos_minimos IS NULL AND segundos_por_pregunta IS NULL)
      )
    );
    CREATE UNIQUE INDEX idx_stand_retos_stand_activo ON stand_retos(stand_id) WHERE deleted_at IS NULL;
    CREATE INDEX idx_stand_retos_evento ON stand_retos(evento_id);
    CREATE INDEX idx_stand_retos_sync ON stand_retos(sync_status);

    CREATE TABLE reto_intentos (
      id TEXT PRIMARY KEY NOT NULL,
      reto_id TEXT NOT NULL,
      stand_id TEXT NOT NULL,
      evento_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      resultado TEXT NOT NULL CHECK (resultado IN ('SUPERADO', 'FALLADO', 'ABANDONADO')),
      aciertos INTEGER CHECK (aciertos >= 0),
      puntuacion INTEGER CHECK (puntuacion >= 0),
      created_at TEXT NOT NULL,
      en_curso INTEGER NOT NULL DEFAULT 1 CHECK (en_curso IN (0, 1)),
      synced INTEGER NOT NULL DEFAULT 0 CHECK (synced IN (0, 1))
    );
    CREATE INDEX idx_reto_intentos_user_stand ON reto_intentos(user_id, stand_id);
    CREATE INDEX idx_reto_intentos_subida ON reto_intentos(synced, en_curso);
  `,
  // 20 (Spec 12 / TASK-41; `user_version` 19): logros configurables de stands y salas. Siguen el
  // patrón PENDING/SYNCED del mapa. Sin FK: pueden bajar antes que su stand o su sala.
  `
    CREATE TABLE event_achievements (
      id TEXT PRIMARY KEY NOT NULL,
      evento_id TEXT NOT NULL,
      stand_id TEXT,
      zone_id TEXT,
      nombre TEXT NOT NULL CHECK (length(trim(nombre)) BETWEEN 1 AND 60),
      descripcion TEXT CHECK (descripcion IS NULL OR length(descripcion) <= 200),
      updated_at TEXT NOT NULL,
      deleted_at TEXT,
      sync_status TEXT NOT NULL DEFAULT 'SYNCED' CHECK (sync_status IN ('PENDING', 'SYNCED')),
      CHECK ((stand_id IS NULL) <> (zone_id IS NULL))
    );
    CREATE INDEX idx_event_achievements_evento ON event_achievements(evento_id);
    CREATE INDEX idx_event_achievements_sync ON event_achievements(sync_status);
  `,
  // 21 (Spec 12 / TASK-42; `user_version` 20): `user_achievements` guarda también los logros
  // configurables conseguidos (`achievement_id`, uno por persona). `code` pasa a admitir NULL y
  // SQLite no permite `ALTER COLUMN`: se reconstruye como en la nº 18, conservando todas sus filas.
  `
    DROP INDEX IF EXISTS idx_user_achievements_synced;
    ALTER TABLE user_achievements RENAME TO user_achievements_v20;
    CREATE TABLE user_achievements (
      id TEXT PRIMARY KEY NOT NULL,
      user_id TEXT NOT NULL,
      evento_id TEXT NOT NULL,
      code TEXT
        CHECK (code IN ('EARLY_BIRD', 'EXPERT_CRITIC', 'SPEEDRUNNER',
                        'CRITICO_BRONCE', 'CRITICO_PLATA', 'CRITICO_ORO')),
      achievement_id TEXT,
      unlocked_at TEXT NOT NULL,
      synced INTEGER NOT NULL DEFAULT 0 CHECK (synced IN (0, 1)),
      UNIQUE (user_id, evento_id, code),
      CHECK ((code IS NULL) <> (achievement_id IS NULL))
    );
    INSERT INTO user_achievements (id, user_id, evento_id, code, achievement_id, unlocked_at, synced)
    SELECT id, user_id, evento_id, code, NULL, unlocked_at, synced
    FROM user_achievements_v20;
    DROP TABLE user_achievements_v20;
    CREATE INDEX idx_user_achievements_synced ON user_achievements(synced);
    CREATE UNIQUE INDEX idx_user_achievements_user_achievement
      ON user_achievements(user_id, achievement_id) WHERE achievement_id IS NOT NULL;
  `,
  // 22 (Spec 12 / TASK-44; `user_version` 21): tramos de premio del evento, con el patrón
  // PENDING/SYNCED del mapa. Sin índice único por porcentaje (sí lo hay en remoto): un tramo
  // bajado no debe chocar con uno local aún pendiente; el editor ya impide repetirlos.
  // `prize_deliveries` no se guarda en local: la entrega siempre requiere conexión.
  `
    CREATE TABLE prize_tiers (
      id TEXT PRIMARY KEY NOT NULL,
      evento_id TEXT NOT NULL,
      porcentaje_minimo INTEGER NOT NULL CHECK (porcentaje_minimo BETWEEN 0 AND 100),
      premio TEXT NOT NULL CHECK (length(trim(premio)) BETWEEN 1 AND 100),
      updated_at TEXT NOT NULL,
      deleted_at TEXT,
      sync_status TEXT NOT NULL DEFAULT 'SYNCED' CHECK (sync_status IN ('PENDING', 'SYNCED'))
    );
    CREATE INDEX idx_prize_tiers_evento ON prize_tiers(evento_id);
    CREATE INDEX idx_prize_tiers_sync ON prize_tiers(sync_status);
  `,
  // 23 (`user_version` 22): evento del usuario local, el de su `role` (`evento_miembros`), para que
  // el Resumen cuente solo los usuarios del evento activo. Sin FK: el usuario puede llegar antes
  // que su evento. Se rellena con el evento de los stands que tiene y con el de la demo.
  `
    ALTER TABLE users ADD COLUMN evento_id TEXT;
    CREATE INDEX idx_users_evento ON users(evento_id);
    UPDATE users SET evento_id = (
      SELECT stands.evento_id FROM stands
      WHERE stands.owner_id = users.id AND stands.deleted_at IS NULL
      LIMIT 1
    );
    UPDATE users SET evento_id = '${DEMO_EVENTO.id}'
      WHERE id IN (${[...DEMO_USERS, ...DEV_USERS_WITHOUT_WRISTBAND].map((user) => `'${user.id}'`).join(', ')});
  `,
  // 24 (Spec 15; `user_version` 23): pulseras personales y contactos B2B, como la 0018 remota.
  // `nfc_tags`: evento (el del estand, la sala o el usuario), fechas y borrado lógico; el UID
  // normalizado deja de ser único global y pasa a serlo por evento entre las etiquetas activas.
  // `leads`: evento, UID de la pulsera leída (`tag_uid`) y datos de contacto que trae la
  // sincronización (`contacto_*`); un contacto por pareja y evento. Ambas se reconstruyen sin FK
  // a `users`: el `users` local no guarda a todos los miembros. Los leads antiguos conservan sus
  // filas; sin evento ni `tag_uid`, el servidor los rechazará si llegan a subirse. Si ya había
  // duplicados, se conserva el más antiguo y el resto queda con borrado lógico.
  `
    CREATE TABLE nfc_tags_v24 (
      id TEXT PRIMARY KEY NOT NULL DEFAULT (${SQLITE_UUID_V4}),
      uid TEXT NOT NULL,
      type TEXT NOT NULL CHECK (type IN ('USER_WRISTBAND', 'STAND_POINT', 'ZONE_CHECKPOINT')),
      user_id TEXT,
      stand_id TEXT REFERENCES stands(id) ON DELETE CASCADE,
      zone_id TEXT REFERENCES zones(id) ON DELETE CASCADE,
      evento_id TEXT,
      created_at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
      updated_at TEXT,
      deleted_at TEXT
    );

    INSERT INTO nfc_tags_v24 (id, uid, type, user_id, stand_id, zone_id, evento_id)
    SELECT t.id, t.uid, t.type, t.user_id, t.stand_id, t.zone_id,
           CASE t.type
             WHEN 'STAND_POINT' THEN (SELECT s.evento_id FROM stands AS s WHERE s.id = t.stand_id)
             WHEN 'ZONE_CHECKPOINT' THEN (SELECT z.evento_id FROM zones AS z WHERE z.id = t.zone_id)
             ELSE (SELECT u.evento_id FROM users AS u WHERE u.id = t.user_id)
           END
    FROM nfc_tags AS t;

    UPDATE nfc_tags_v24 SET deleted_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
    WHERE deleted_at IS NULL AND EXISTS (
      SELECT 1 FROM nfc_tags_v24 AS o
      WHERE o.deleted_at IS NULL AND o.rowid < nfc_tags_v24.rowid
        AND COALESCE(o.evento_id, '') = COALESCE(nfc_tags_v24.evento_id, '')
        AND ${normalizedUidSql('o.uid')} = ${normalizedUidSql('nfc_tags_v24.uid')}
    );

    DROP TABLE nfc_tags;
    ALTER TABLE nfc_tags_v24 RENAME TO nfc_tags;
    CREATE INDEX idx_nfc_tags_user_id ON nfc_tags(user_id);
    CREATE INDEX idx_nfc_tags_evento_id ON nfc_tags(evento_id);
    CREATE UNIQUE INDEX idx_nfc_tags_uid_por_evento
      ON nfc_tags (COALESCE(evento_id, ''), ${normalizedUidSql('uid')})
      WHERE deleted_at IS NULL;

    CREATE TABLE leads_v24 (
      id TEXT PRIMARY KEY NOT NULL,
      evento_id TEXT,
      scanner_user_id TEXT,
      scanned_user_id TEXT,
      tag_uid TEXT,
      scanned_at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
      contacto_nombre TEXT,
      contacto_empresa TEXT,
      contacto_linkedin_url TEXT,
      contacto_actualizado_at TEXT,
      updated_at TEXT,
      deleted_at TEXT,
      sync_status TEXT NOT NULL DEFAULT 'pending' CHECK (sync_status IN ('pending', 'synced'))
    );

    INSERT INTO leads_v24 (
      id, evento_id, scanner_user_id, scanned_user_id, scanned_at, updated_at, deleted_at, sync_status
    )
    SELECT l.id, (SELECT u.evento_id FROM users AS u WHERE u.id = l.scanner_user_id),
           l.scanner_user_id, l.scanned_user_id, l.scanned_at, l.updated_at, l.deleted_at, l.sync_status
    FROM leads AS l;

    UPDATE leads_v24 SET deleted_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
    WHERE deleted_at IS NULL AND evento_id IS NOT NULL AND EXISTS (
      SELECT 1 FROM leads_v24 AS o
      WHERE o.deleted_at IS NULL AND o.rowid < leads_v24.rowid
        AND o.evento_id = leads_v24.evento_id
        AND o.scanner_user_id = leads_v24.scanner_user_id
        AND o.scanned_user_id = leads_v24.scanned_user_id
    );

    DROP TABLE leads;
    ALTER TABLE leads_v24 RENAME TO leads;
    CREATE INDEX idx_leads_scanned_at ON leads(scanned_at);
    CREATE INDEX idx_leads_sync_status ON leads(sync_status);
    CREATE INDEX idx_leads_evento_scanner ON leads(evento_id, scanner_user_id);
    CREATE UNIQUE INDEX idx_leads_contacto_por_evento
      ON leads (evento_id, scanner_user_id, scanned_user_id)
      WHERE deleted_at IS NULL;
  `,
  // Spec 15 (US-15.1 a US-15.3): la pulsera propia se vincula y se libera sin red. La fila queda
  // `pending` hasta subirla (INSERT o `deleted_at` por la RLS de la 0018). Las etiquetas que ya
  // había vinieron del servidor o del seed: `synced`. `rechazo` guarda por qué el servidor no
  // aceptó la vinculación (la fila queda además con borrado lógico) para avisar en «Mi pulsera».
  `
    ALTER TABLE nfc_tags ADD COLUMN sync_status TEXT NOT NULL DEFAULT 'synced'
      CHECK (sync_status IN ('pending', 'synced'));
    ALTER TABLE nfc_tags ADD COLUMN rechazo TEXT
      CHECK (rechazo IS NULL OR rechazo IN ('PULSERA_DE_OTRO', 'OTRA_PULSERA_ACTIVA', 'NO_PERMITIDA'));
    CREATE INDEX idx_nfc_tags_sync_status ON nfc_tags(sync_status);
  `,
  // 26: eventos de ejemplo fijos son caché local, nunca cambios propiedad de una cuenta.
  // Corrige las instalaciones que los dejaron pendientes en las migraciones 1 y 3.
  `
    UPDATE eventos SET sync_status = 'synced'
    WHERE id IN ('${MAP_SEED_EVENTS[0].id}', '${MAP_SEED_EVENTS[1].id}')
      AND organizador_id IS NULL;
  `,
  // 27: perfil con apellidos y teléfono (0020 remota): `contactos_de_mis_leads` trae además los
  // apellidos y, si la persona lo comparte, su correo y su teléfono.
  `
    ALTER TABLE leads ADD COLUMN contacto_apellidos TEXT;
    ALTER TABLE leads ADD COLUMN contacto_email TEXT;
    ALTER TABLE leads ADD COLUMN contacto_telefono TEXT;
  `,
  // 28: leads sin pulsera (`tag_uid`): los del seed local antiguo (`lead-1` y `lead-2`, Carlos → Ana y
  // Carlos → María) y los capturados antes de la Spec 15. La nº 24 los dejó `synced`, así que
  // nunca se subían ni recibían datos: salían siempre como «pendientes de sincronizar» e
  // impedían guardar de nuevo ese contacto («Ya tenías este contacto»). El servidor no admite un
  // lead sin pulsera (0018) y desde la Spec 15 toda lectura guarda el UID: se retiran.
  `
    UPDATE leads
    SET deleted_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), sync_status = 'synced'
    WHERE tag_uid IS NULL AND deleted_at IS NULL;
  `,
  // Spec 16 (`user_version` 28; los números de los comentarios anteriores van desfasados en uno):
  // pegatinas NFC de los estands asignadas desde la app sin red. `rechazo` admite también los
  // motivos de una pegatina (SQLite no cambia un CHECK: se reconstruye la tabla); una pegatina
  // activa por estand, como `nfc_tags_punto_por_stand` en remoto (si ya había varias, se conserva
  // la más antigua). Se borran los cursores `nfc_tags:<evento_id>` para que la siguiente bajada,
  // que ya trae las pegatinas de los estands, sea completa.
  `
    CREATE TABLE nfc_tags_v28 (
      id TEXT PRIMARY KEY NOT NULL DEFAULT (${SQLITE_UUID_V4}),
      uid TEXT NOT NULL,
      type TEXT NOT NULL CHECK (type IN ('USER_WRISTBAND', 'STAND_POINT', 'ZONE_CHECKPOINT')),
      user_id TEXT,
      stand_id TEXT REFERENCES stands(id) ON DELETE CASCADE,
      zone_id TEXT REFERENCES zones(id) ON DELETE CASCADE,
      evento_id TEXT,
      created_at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
      updated_at TEXT,
      deleted_at TEXT,
      sync_status TEXT NOT NULL DEFAULT 'synced' CHECK (sync_status IN ('pending', 'synced')),
      rechazo TEXT CHECK (rechazo IS NULL OR rechazo IN (
        'PULSERA_DE_OTRO', 'OTRA_PULSERA_ACTIVA', 'NO_PERMITIDA',
        'ETIQUETA_EN_USO', 'ESTAND_CON_OTRA_ETIQUETA'
      ))
    );

    INSERT INTO nfc_tags_v28 (
      id, uid, type, user_id, stand_id, zone_id, evento_id, created_at, updated_at, deleted_at,
      sync_status, rechazo
    )
    SELECT id, uid, type, user_id, stand_id, zone_id, evento_id, created_at, updated_at, deleted_at,
           sync_status, rechazo
    FROM nfc_tags;

    UPDATE nfc_tags_v28 SET deleted_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
    WHERE type = 'STAND_POINT' AND deleted_at IS NULL AND EXISTS (
      SELECT 1 FROM nfc_tags_v28 AS o
      WHERE o.type = 'STAND_POINT' AND o.deleted_at IS NULL AND o.stand_id = nfc_tags_v28.stand_id
        AND o.rowid < nfc_tags_v28.rowid
    );

    DROP TABLE nfc_tags;
    ALTER TABLE nfc_tags_v28 RENAME TO nfc_tags;
    CREATE INDEX idx_nfc_tags_user_id ON nfc_tags(user_id);
    CREATE INDEX idx_nfc_tags_evento_id ON nfc_tags(evento_id);
    CREATE INDEX idx_nfc_tags_sync_status ON nfc_tags(sync_status);
    CREATE UNIQUE INDEX idx_nfc_tags_uid_por_evento
      ON nfc_tags (COALESCE(evento_id, ''), ${normalizedUidSql('uid')})
      WHERE deleted_at IS NULL;
    CREATE UNIQUE INDEX idx_nfc_tags_punto_por_stand
      ON nfc_tags (stand_id)
      WHERE type = 'STAND_POINT' AND deleted_at IS NULL;

    DELETE FROM local_sync_state WHERE scope LIKE 'nfc_tags:%';
  `,
  // Spec 17 (`user_version` 29): un reto activo por estand y tipo (quiz y juego a la vez), como
  // `stand_retos_stand_tipo_key` en remoto (0023), y borrado lógico del logro demo «Invitado VIP».
  `
    DROP INDEX IF EXISTS idx_stand_retos_stand_activo;
    CREATE UNIQUE INDEX idx_stand_retos_stand_tipo
      ON stand_retos(stand_id, tipo) WHERE deleted_at IS NULL;

    UPDATE event_achievements
    SET deleted_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
    WHERE id = 'd8000000-0000-4000-8000-000000000002' AND deleted_at IS NULL;
  `,
  // Spec 17 (`user_version` 30): la bajada del mapa volvía a activar «Invitado VIP» mientras el
  // servidor no tenga la 0023. Se borra otra vez; `aplicarRemotos` ya no lo vuelve a bajar.
  `
    UPDATE event_achievements
    SET deleted_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
    WHERE id = 'd8000000-0000-4000-8000-000000000002' AND deleted_at IS NULL;
  `,
  // Spec 17 (`user_version` 31): pegatinas NFC de las salas asignadas desde la app. `rechazo`
  // admite `SALA_CON_OTRA_ETIQUETA` (se reconstruye la tabla, SQLite no cambia un CHECK); una
  // pegatina activa por sala, como `nfc_tags_punto_por_zona` en remoto (0024; si había varias, se
  // conserva la más antigua). Se borran los cursores `nfc_tags:%` para bajar también las de sala.
  `
    CREATE TABLE nfc_tags_v31 (
      id TEXT PRIMARY KEY NOT NULL DEFAULT (${SQLITE_UUID_V4}),
      uid TEXT NOT NULL,
      type TEXT NOT NULL CHECK (type IN ('USER_WRISTBAND', 'STAND_POINT', 'ZONE_CHECKPOINT')),
      user_id TEXT,
      stand_id TEXT REFERENCES stands(id) ON DELETE CASCADE,
      zone_id TEXT REFERENCES zones(id) ON DELETE CASCADE,
      evento_id TEXT,
      created_at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
      updated_at TEXT,
      deleted_at TEXT,
      sync_status TEXT NOT NULL DEFAULT 'synced' CHECK (sync_status IN ('pending', 'synced')),
      rechazo TEXT CHECK (rechazo IS NULL OR rechazo IN (
        'PULSERA_DE_OTRO', 'OTRA_PULSERA_ACTIVA', 'NO_PERMITIDA',
        'ETIQUETA_EN_USO', 'ESTAND_CON_OTRA_ETIQUETA', 'SALA_CON_OTRA_ETIQUETA'
      ))
    );

    INSERT INTO nfc_tags_v31 (
      id, uid, type, user_id, stand_id, zone_id, evento_id, created_at, updated_at, deleted_at,
      sync_status, rechazo
    )
    SELECT id, uid, type, user_id, stand_id, zone_id, evento_id, created_at, updated_at, deleted_at,
           sync_status, rechazo
    FROM nfc_tags;

    UPDATE nfc_tags_v31 SET deleted_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
    WHERE type = 'ZONE_CHECKPOINT' AND deleted_at IS NULL AND EXISTS (
      SELECT 1 FROM nfc_tags_v31 AS o
      WHERE o.type = 'ZONE_CHECKPOINT' AND o.deleted_at IS NULL AND o.zone_id = nfc_tags_v31.zone_id
        AND o.rowid < nfc_tags_v31.rowid
    );

    DROP TABLE nfc_tags;
    ALTER TABLE nfc_tags_v31 RENAME TO nfc_tags;
    CREATE INDEX idx_nfc_tags_user_id ON nfc_tags(user_id);
    CREATE INDEX idx_nfc_tags_evento_id ON nfc_tags(evento_id);
    CREATE INDEX idx_nfc_tags_sync_status ON nfc_tags(sync_status);
    CREATE UNIQUE INDEX idx_nfc_tags_uid_por_evento
      ON nfc_tags (COALESCE(evento_id, ''), ${normalizedUidSql('uid')})
      WHERE deleted_at IS NULL;
    CREATE UNIQUE INDEX idx_nfc_tags_punto_por_stand
      ON nfc_tags (stand_id)
      WHERE type = 'STAND_POINT' AND deleted_at IS NULL;
    CREATE UNIQUE INDEX idx_nfc_tags_punto_por_zona
      ON nfc_tags (zone_id)
      WHERE type = 'ZONE_CHECKPOINT' AND deleted_at IS NULL;

    DELETE FROM local_sync_state WHERE scope LIKE 'nfc_tags:%';
  `,
];

/**
 * La Spec 09b (#73) se publicó como `user_version` 9 y al mergear TASK-26 (#74) pasó a ser la 10,
 * con la de salas en la 9. Una BD en versión 9 que ya tiene `eventos.codigo` aplicó la Spec 09b:
 * le falta la de salas y no debe repetir la 10 (fallaría con «duplicate column name: codigo»).
 * Aplica la de salas, la deja en versión 10 y devuelve la versión resultante.
 */
async function repararOrdenSpec09(
  database: SQLiteDatabase,
  current: number,
  target: number,
): Promise<number> {
  if (current !== 9 || target < 10) return current;
  const columnas = await database.getAllAsync<{ name: string }>('PRAGMA table_info(eventos)');
  if (!columnas.some((columna) => columna.name === 'codigo')) return current;

  await enTransaccion(database, async () => {
    await database.execAsync(MIGRATIONS[8]);
    await database.execAsync('PRAGMA user_version = 10');
  });
  return 10;
}

/**
 * Aplica las migraciones pendientes hasta `targetVersion` (por defecto, la última).
 * Cada migración y su `user_version` van en la misma transacción.
 */
export async function runMigrations(
  database: SQLiteDatabase,
  targetVersion: number = MIGRATIONS.length,
): Promise<void> {
  const row = await database.getFirstAsync<{ user_version: number }>('PRAGMA user_version');
  const target = Math.min(targetVersion, MIGRATIONS.length);
  const current = await repararOrdenSpec09(database, row?.user_version ?? 0, target);

  for (let version = current; version < target; version += 1) {
    await enTransaccion(database, async () => {
      await database.execAsync(MIGRATIONS[version]);
      await database.execAsync(`PRAGMA user_version = ${version + 1}`);
    });
  }
}

export async function seedBaseMapData(database: SQLiteDatabase): Promise<void> {
  const [standCount, zoneCount] = await Promise.all([
    database.getFirstAsync<{ count: number }>('SELECT COUNT(*) AS count FROM stands'),
    database.getFirstAsync<{ count: number }>('SELECT COUNT(*) AS count FROM zones'),
  ]);
  if ((standCount?.count ?? 0) > 0 || (zoneCount?.count ?? 0) > 0) {
    return;
  }

  await enTransaccion(database, async () => {
    for (const event of MAP_SEED_EVENTS) {
      await database.runAsync(
        `INSERT OR IGNORE INTO eventos (
           id, titulo, fecha_inicio, fecha_fin, ubicacion, descripcion, aforo_global,
           aforo_configurado, updated_at, sync_status
         ) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, 'synced')`,
        event.id,
        event.titulo,
        event.fecha_inicio,
        event.fecha_fin,
        event.ubicacion,
        event.descripcion,
        event.aforo_global,
        new Date().toISOString(),
      );
      await database.runAsync(
        'UPDATE eventos SET aforo_global = ?, aforo_configurado = 1 WHERE id = ? AND aforo_configurado = 0',
        event.aforo_global,
        event.id,
      );
    }

    // Zonas antes que estands: `stands.zone_id` las referencia.
    for (const zone of MAP_MOCK_ZONES) {
      await database.runAsync(
        `INSERT OR IGNORE INTO zones (
           id, name, max_capacity, current_capacity, required_role,
           evento_id, map_x, map_y, sync_status
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'SYNCED')`,
        zone.id,
        zone.name,
        zone.max_capacity,
        zone.current_capacity,
        zone.required_role,
        MAP_SEED_EVENT_IDS[0],
        zone.map_x ?? null,
        zone.map_y ?? null,
      );
    }

    for (const stand of MAP_MOCK_STANDS) {
      await database.runAsync(
        `INSERT OR IGNORE INTO stands (
           id, name, owner_id, map_x, map_y, evento_id, zone_id, sync_status
         ) VALUES (?, ?, NULL, ?, ?, ?, ?, 'SYNCED')`,
        stand.id,
        stand.name,
        stand.map_x,
        stand.map_y,
        stand.evento_id,
        stand.zone_id,
      );
    }

    // Datos de ejemplo locales: no se suben a Supabase.
    for (const accessLog of MAP_MOCK_ACCESS_LOGS) {
      await database.runAsync(
        `INSERT OR IGNORE INTO access_logs (id, user_id, zone_id, action, timestamp, sync_status)
         VALUES (?, ?, ?, ?, ?, 'synced')`,
        accessLog.id,
        accessLog.user_id,
        accessLog.zone_id,
        accessLog.action,
        accessLog.timestamp,
      );
    }
  });
}

/**
 * Datos de la demo en vivo (Spec 06, US-06.1), solo en modo desarrollo.
 * Usa los mismos UUID fijos que `supabase/seed.sql` (fuente: `demoSeedData.ts`).
 * Idempotente: `INSERT OR IGNORE` por clave primaria.
 */
/** Fecha fija de los retos de la demo en local (en Supabase la pone el servidor al sembrar). */
const DEMO_SEED_TIMESTAMP = '2026-12-04T00:00:00.000Z';

export async function seedDevData(database: SQLiteDatabase): Promise<void> {
  await enTransaccion(database, async () => {
    await database.runAsync(
      `INSERT OR IGNORE INTO eventos (
         id, titulo, fecha_inicio, fecha_fin, ubicacion, descripcion, aforo_global,
         aforo_configurado, mapa_path, mapa_local_uri, mapa_sync_status, updated_at, sync_status
       ) VALUES (?, ?, ?, ?, ?, ?, ?, 1, NULL, NULL, 'none', ?, 'synced')`,
      DEMO_EVENTO.id,
      DEMO_EVENTO.titulo,
      DEMO_EVENTO.fecha_inicio,
      DEMO_EVENTO.fecha_fin,
      DEMO_EVENTO.ubicacion,
      DEMO_EVENTO.descripcion,
      DEMO_EVENTO.aforo_global,
      new Date().toISOString(),
    );
    await database.runAsync(
      'UPDATE eventos SET aforo_global = ?, aforo_configurado = 1 WHERE id = ? AND aforo_configurado = 0',
      DEMO_EVENTO.aforo_global,
      DEMO_EVENTO.id,
    );

    for (const user of [...DEMO_USERS, ...DEV_USERS_WITHOUT_WRISTBAND]) {
      await database.runAsync(
        'INSERT OR IGNORE INTO users (id, name, email, role, company, evento_id) VALUES (?, ?, ?, ?, ?, ?)',
        user.id,
        user.name,
        user.email,
        user.role,
        user.company,
        DEMO_EVENTO.id,
      );
    }

    for (const zone of DEMO_ZONES) {
      await database.runAsync(
        `INSERT OR IGNORE INTO zones (
           id, name, max_capacity, current_capacity, required_role,
           evento_id, map_x, map_y, area_json, sync_status
         ) VALUES (?, ?, ?, 0, ?, ?, ?, ?, ?, 'SYNCED')`,
        zone.id,
        zone.name,
        zone.max_capacity,
        zone.required_role,
        DEMO_EVENTO.id,
        zone.map_x,
        zone.map_y,
        JSON.stringify(zone.area),
      );
      // Salas demo sembradas antes de la Spec 12, sin área: se les añade.
      await database.runAsync(
        `UPDATE zones SET area_json = ?, map_x = ?, map_y = ?
         WHERE id = ? AND area_json IS NULL AND sync_status = 'SYNCED'`,
        JSON.stringify(zone.area),
        zone.map_x,
        zone.map_y,
        zone.id,
      );
    }

    // Ya están en Supabase tras ejecutar seed.sql: no hay nada que subir.
    for (const stand of DEMO_STANDS) {
      await database.runAsync(
        `INSERT OR IGNORE INTO stands (
           id, name, owner_id, map_x, map_y, evento_id, zone_id, sync_status
         ) VALUES (?, ?, ?, ?, ?, ?, ?, 'SYNCED')`,
        stand.id,
        stand.name,
        stand.owner_id,
        stand.map_x,
        stand.map_y,
        stand.evento_id,
        stand.zone_id,
      );
    }

    // Spec 13: retos de la demo, también ya en Supabase tras seed.sql. Fecha fija: no es un cambio local.
    for (const reto of DEMO_RETOS) {
      const cuestionario = reto.tipo === 'CUESTIONARIO' ? reto : null;
      const minijuego = reto.tipo === 'MINIJUEGO' ? reto : null;
      await database.runAsync(
        `INSERT OR IGNORE INTO stand_retos (
           id, evento_id, stand_id, tipo, preguntas_json, aciertos_minimos, segundos_por_pregunta,
           minijuego_id, puntuacion_minima, limite_segundos, creado_por, created_at, updated_at,
           deleted_at, sync_status
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, NULL, 'SYNCED')`,
        reto.id,
        DEMO_EVENTO.id,
        reto.standId,
        reto.tipo,
        cuestionario ? JSON.stringify(cuestionario.preguntas) : null,
        cuestionario?.aciertosMinimos ?? null,
        cuestionario?.segundosPorPregunta ?? null,
        minijuego?.minijuegoId ?? null,
        minijuego?.puntuacionMinima ?? null,
        minijuego?.limiteSegundos ?? null,
        DEMO_SEED_TIMESTAMP,
        DEMO_SEED_TIMESTAMP,
      );
    }

    // Spec 12: logros y tramos de premio de la demo, también ya en Supabase tras seed.sql.
    for (const logro of DEMO_LOGROS) {
      await database.runAsync(
        `INSERT OR IGNORE INTO event_achievements (
           id, evento_id, stand_id, zone_id, nombre, descripcion, updated_at, deleted_at, sync_status
         ) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, 'SYNCED')`,
        logro.id,
        logro.evento_id,
        logro.stand_id,
        logro.zone_id,
        logro.nombre,
        logro.descripcion,
        DEMO_SEED_TIMESTAMP,
      );
    }
    for (const tramo of DEMO_TRAMOS) {
      await database.runAsync(
        `INSERT OR IGNORE INTO prize_tiers (
           id, evento_id, porcentaje_minimo, premio, updated_at, deleted_at, sync_status
         ) VALUES (?, ?, ?, ?, ?, NULL, 'SYNCED')`,
        tramo.id,
        tramo.evento_id,
        tramo.porcentaje_minimo,
        tramo.premio,
        DEMO_SEED_TIMESTAMP,
      );
    }

    for (const tag of DEMO_NFC_TAGS) {
      await database.runAsync(
        `INSERT OR IGNORE INTO nfc_tags (id, uid, type, user_id, stand_id, zone_id, evento_id)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        tag.id,
        tag.uid,
        tag.type,
        tag.user_id,
        tag.stand_id,
        tag.zone_id,
        tag.evento_id,
      );
    }

    for (const accessLog of DEMO_ACCESS_LOGS) {
      await database.runAsync(
        `INSERT OR IGNORE INTO access_logs (
           id, user_id, zone_id, action, timestamp, updated_at, sync_status
         ) VALUES (?, ?, ?, ?, ?, ?, 'synced')`,
        accessLog.id,
        accessLog.user_id,
        accessLog.zone_id,
        accessLog.action,
        accessLog.timestamp,
        accessLog.timestamp,
      );
    }
  });
}

export async function initializeAppDatabase(database: SQLiteDatabase): Promise<void> {
  await initializeDatabase(database);
  await runMigrations(database);
  await seedBaseMapData(database);
  if (__DEV__) {
    await seedDevData(database);
  }
}