import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { AccessLogRepository } from '../src/database/AccessLogRepository.ts';
import { describeDoorResult, processDoorScan } from '../src/domain/b2b/doorAccess.ts';
import { NfcReadError } from '../src/domain/nfc/nfcReader.ts';

const ZONE_VIP = { id: 'a0000000-0000-4000-8000-000000000001', name: 'Sala VIP', required_role: 'VIP' };
const ZONE_PUBLIC = { id: 'a0000000-0000-4000-8000-000000000002', name: 'Hall', required_role: null };

const ANA = { id: 'b0000000-0000-4000-8000-000000000001', name: 'Ana Gómez', role: 'ATTENDEE' };
const MARIA = { id: 'b0000000-0000-4000-8000-000000000002', name: 'María López', role: 'VIP' };

const TAGS = {
    '04A1B2C3D4E5F6': { uid: '04A1B2C3D4E5F6', type: 'USER_WRISTBAND', user_id: ANA.id, stand_id: null, zone_id: null },
    '04B1B2C3D4E5F6': { uid: '04B1B2C3D4E5F6', type: 'USER_WRISTBAND', user_id: MARIA.id, stand_id: null, zone_id: null },
    '04C1B2C3D4E5F6': { uid: '04C1B2C3D4E5F6', type: 'STAND_POINT', user_id: null, stand_id: 'c0000000-0000-4000-8000-000000000001', zone_id: null },
    '04D1B2C3D4E5F6': { uid: '04D1B2C3D4E5F6', type: 'USER_WRISTBAND', user_id: 'b0000000-0000-4000-8000-0000000000ff', stand_id: null, zone_id: null },
};

function readerReturning(uid) {
    return {
        kind: 'SIMULATED',
        getAvailability: async () => 'READY',
        readTag: async () => ({ uid, source: 'SIMULATED', techTypes: [], ndefTexts: [] }),
        cancel: async () => { },
        openSettings: async () => { },
    };
}

function readerFailing(reason) {
    return {
        ...readerReturning('00'),
        readTag: async () => {
            throw new NfcReadError(reason, 'fallo simulado');
        },
    };
}

// access_logs tal y como queda tras la migración 8 (TASK-15).
function setup(reader) {
    const sqlite = new DatabaseSync(':memory:');
    sqlite.exec(`
    CREATE TABLE access_logs (
      id TEXT PRIMARY KEY NOT NULL,
      user_id TEXT,
      zone_id TEXT,
      action TEXT NOT NULL CHECK (action IN ('ENTRY', 'EXIT')),
      timestamp TEXT DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT,
      deleted_at TEXT,
      sync_status TEXT NOT NULL DEFAULT 'pending' CHECK (sync_status IN ('pending', 'synced'))
    );
  `);
    const database = {
        runAsync: async (sql, ...parameters) => sqlite.prepare(sql).run(...parameters),
        getAllAsync: async (sql, ...parameters) => sqlite.prepare(sql).all(...parameters),
    };
    let tick = 0;
    const published = [];
    const deps = {
        events: { publish: (name, payload) => published.push({ name, payload }) },
        reader,
        tags: { findByUid: async (uid) => TAGS[uid] ?? null },
        users: { findUserById: async (id) => [ANA, MARIA].find((user) => user.id === id) ?? null },
        accessLogs: new AccessLogRepository(database, {
            now: () => new Date(Date.UTC(2026, 11, 2, 10, tick++)),
        }),
    };
    const logs = () => sqlite.prepare('SELECT user_id, zone_id, action FROM access_logs ORDER BY timestamp').all();
    return { deps, logs, sqlite, published };
}

test('una VIP entra en la sala VIP: se registra ENTRY', async () => {
    const { deps, logs, sqlite, published } = setup(readerReturning('04B1B2C3D4E5F6'));

    const result = await processDoorScan(deps, ZONE_VIP, 'ENTRY');

    assert.equal(result.kind, 'ENTRY_GRANTED');
    assert.equal(result.user.name, 'María López');
    assert.deepEqual(logs().map((row) => ({ ...row })), [{ user_id: MARIA.id, zone_id: ZONE_VIP.id, action: 'ENTRY' }]);
    // [US-12.5] La entrada válida se publica para dar los logros de la sala.
    assert.deepEqual(published, [{
        name: 'ZoneEntryRegistered',
        payload: { v: 1, userId: MARIA.id, zoneId: ZONE_VIP.id, registeredAt: '2026-12-02T10:00:00.000Z' },
    }]);
    sqlite.close();
});

test('una asistente no entra en la sala VIP y no se registra nada', async () => {
    const { deps, logs, sqlite, published } = setup(readerReturning('04A1B2C3D4E5F6'));

    const result = await processDoorScan(deps, ZONE_VIP, 'ENTRY');

    assert.equal(result.kind, 'ENTRY_DENIED');
    assert.equal(result.user.name, 'Ana Gómez');
    assert.equal(logs().length, 0);
    assert.deepEqual(published, [], 'ENTRY_DENIED no publica ZoneEntryRegistered');
    sqlite.close();
});

test('cualquiera entra en una zona sin rol requerido', async () => {
    const { deps, sqlite } = setup(readerReturning('04A1B2C3D4E5F6'));

    assert.equal((await processDoorScan(deps, ZONE_PUBLIC, 'ENTRY')).kind, 'ENTRY_GRANTED');
    sqlite.close();
});

test('entrar dos veces seguidas devuelve ALREADY_INSIDE y no duplica', async () => {
    const { deps, logs, sqlite } = setup(readerReturning('04B1B2C3D4E5F6'));

    await processDoorScan(deps, ZONE_VIP, 'ENTRY');
    const second = await processDoorScan(deps, ZONE_VIP, 'ENTRY');

    assert.equal(second.kind, 'ALREADY_INSIDE');
    assert.equal(logs().length, 1);
    sqlite.close();
});

test('registra la salida tras la entrada y rechaza salir sin haber entrado', async () => {
    const { deps, logs, sqlite, published } = setup(readerReturning('04B1B2C3D4E5F6'));

    assert.equal((await processDoorScan(deps, ZONE_VIP, 'EXIT')).kind, 'NOT_INSIDE');
    await processDoorScan(deps, ZONE_VIP, 'ENTRY');
    const exit = await processDoorScan(deps, ZONE_VIP, 'EXIT');

    assert.equal(exit.kind, 'EXIT_REGISTERED');
    assert.deepEqual(logs().map((row) => row.action), ['ENTRY', 'EXIT']);
    assert.equal(published.length, 1, 'solo la entrada publica; la salida y NOT_INSIDE no');
    sqlite.close();
});

test('la salida no depende del rol', async () => {
    const { deps, sqlite } = setup(readerReturning('04A1B2C3D4E5F6'));

    await processDoorScan(deps, ZONE_PUBLIC, 'ENTRY');
    assert.equal((await processDoorScan(deps, ZONE_PUBLIC, 'EXIT')).kind, 'EXIT_REGISTERED');
    sqlite.close();
});

test('etiquetas que no son una pulsera válida', async () => {
    const stand = setup(readerReturning('04C1B2C3D4E5F6'));
    assert.equal((await processDoorScan(stand.deps, ZONE_PUBLIC, 'ENTRY')).kind, 'NOT_A_WRISTBAND');

    const unknown = setup(readerReturning('04FFFFFFFFFFFF'));
    assert.equal((await processDoorScan(unknown.deps, ZONE_PUBLIC, 'ENTRY')).kind, 'UNKNOWN_WRISTBAND');

    const orphan = setup(readerReturning('04D1B2C3D4E5F6'));
    assert.equal((await processDoorScan(orphan.deps, ZONE_PUBLIC, 'ENTRY')).kind, 'UNKNOWN_WRISTBAND');

    for (const { sqlite, logs } of [stand, unknown, orphan]) {
        assert.equal(logs().length, 0);
        sqlite.close();
    }
});

test('lectura cancelada o fallida no registra nada', async () => {
    const cancelled = setup(readerFailing('CANCELLED'));
    assert.deepEqual(await processDoorScan(cancelled.deps, ZONE_PUBLIC, 'ENTRY'), { kind: 'CANCELLED' });

    const failed = setup(readerFailing('TIMEOUT'));
    assert.deepEqual(await processDoorScan(failed.deps, ZONE_PUBLIC, 'ENTRY'), { kind: 'READ_FAILED', reason: 'TIMEOUT' });

    for (const { sqlite, logs } of [cancelled, failed]) {
        assert.equal(logs().length, 0);
        sqlite.close();
    }
});


test('describeDoorResult: verde, rojo o naranja con texto e icono propios', () => {
    const granted = describeDoorResult({ kind: 'ENTRY_GRANTED', user: MARIA }, 'Sala VIP');
    assert.equal(granted.tone, 'granted');
    assert.equal(granted.icon, '✓');
    assert.equal(granted.nfcFeedback, 'SUCCESS');
    assert.match(granted.message, /María López puede entrar en Sala VIP/);
    assert.equal(granted.announcement, `${granted.title}. ${granted.message}`);

    const denied = describeDoorResult({ kind: 'ENTRY_DENIED', user: ANA }, 'Sala VIP');
    assert.deepEqual([denied.tone, denied.icon, denied.nfcFeedback, denied.haptic], ['denied', '✕', 'ACCESS_DENIED', 'error']);

    const exit = describeDoorResult({ kind: 'EXIT_REGISTERED', user: ANA }, 'Hall');
    assert.deepEqual([exit.tone, exit.nfcFeedback], ['granted', 'SUCCESS']);

    assert.equal(describeDoorResult({ kind: 'READ_FAILED', reason: 'TIMEOUT' }, 'Hall').nfcFeedback, 'READ_ERROR');
    assert.equal(describeDoorResult({ kind: 'CANCELLED' }, 'Hall'), null);
});

test('describeDoorResult: los avisos naranjas no usan textos de useNfcFeedback', () => {
    const warnings = [
        { kind: 'ALREADY_INSIDE', user: MARIA },
        { kind: 'NOT_INSIDE', user: MARIA },
        { kind: 'NOT_A_WRISTBAND' },
        { kind: 'UNKNOWN_WRISTBAND' },
    ].map((result) => describeDoorResult(result, 'Sala VIP'));

    for (const warning of warnings) {
        assert.deepEqual([warning.tone, warning.icon, warning.nfcFeedback, warning.haptic], ['warning', '!', null, 'warning']);
    }
    assert.match(warnings[0].message, /ya consta dentro de Sala VIP/);
});