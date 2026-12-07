import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { AccessLogRepository } from '../src/database/AccessLogRepository.ts';
import { describeDoorResult, processDoorScan, readWristband } from '../src/domain/b2b/doorAccess.ts';
import { mensajeLecturaSalida } from '../src/domain/gamification/premios.ts';
import { NfcReadError } from '../src/domain/nfc/nfcReader.ts';
import { normalizeTagUid } from '../src/domain/nfc/nfcTag.ts';
import { buscarRegistroPulsera, codificarRegistroPulsera } from '../src/domain/nfc/pulseraNdef.ts';

const EVENTO = 'e0000000-0000-4000-8000-000000000001';
const OTRO_EVENTO = 'e0000000-0000-4000-8000-000000000002';

const ZONE_VIP = { id: 'a0000000-0000-4000-8000-000000000001', name: 'Sala VIP', required_role: 'VIP' };
const ZONE_PUBLIC = { id: 'a0000000-0000-4000-8000-000000000002', name: 'Hall', required_role: null };

const ANA = { id: 'b0000000-0000-4000-8000-000000000001', name: 'Ana Gómez', role: 'ATTENDEE' };
const MARIA = { id: 'b0000000-0000-4000-8000-000000000002', name: 'María López', role: 'VIP' };
/** Abandonó el evento: la sincronización deja su `users.evento_id` a NULL. */
const PEDRO = { id: 'b0000000-0000-4000-8000-000000000003', name: 'Pedro Ruiz', role: 'VIP' };

/** `nfc_tags` activas del evento, por UID normalizado. */
const TAGS = {
    '04A1B2C3D4E5F6': { type: 'USER_WRISTBAND', userId: ANA.id },
    '04B1B2C3D4E5F6': { type: 'USER_WRISTBAND', userId: MARIA.id },
    '04C1B2C3D4E5F6': { type: 'STAND_POINT', userId: null },
    '04D1B2C3D4E5F6': { type: 'USER_WRISTBAND', userId: 'b0000000-0000-4000-8000-0000000000ff' },
    '04E1B2C3D4E5F6': { type: 'USER_WRISTBAND', userId: PEDRO.id },
};

/** `users` local: el rol en el evento y el evento del que es miembro activo. */
function usuariosLocales() {
    return [
        { ...ANA, eventoId: EVENTO },
        { ...MARIA, eventoId: EVENTO },
        { ...PEDRO, eventoId: null },
    ];
}

const registro = (userId, eventoId = EVENTO) => [codificarRegistroPulsera({ userId, eventoId })];

function readerReturning(uid, ndefTexts = [], source = 'SIMULATED') {
    return {
        kind: 'SIMULATED',
        getAvailability: async () => 'READY',
        readTag: async () => ({ uid, source, techTypes: [], ndefTexts, pulsera: buscarRegistroPulsera(ndefTexts) }),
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
function setup(reader, usuarios = usuariosLocales()) {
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
        tags: {
            buscarEtiquetaActiva: async (eventoId, uid) => (eventoId === EVENTO ? TAGS[normalizeTagUid(uid)] ?? null : null),
        },
        users: { findUserById: async (id) => usuarios.find((user) => user.id === id) ?? null },
        accessLogs: new AccessLogRepository(database, {
            now: () => new Date(Date.UTC(2026, 11, 2, 10, tick++)),
        }),
    };
    const logs = () => sqlite.prepare('SELECT user_id, zone_id, action FROM access_logs ORDER BY timestamp').all();
    return { deps, logs, sqlite, published };
}

test('una VIP entra en la sala VIP: se registra ENTRY', async () => {
    const { deps, logs, sqlite, published } = setup(readerReturning('04B1B2C3D4E5F6'));

    const result = await processDoorScan(deps, EVENTO, ZONE_VIP, 'ENTRY');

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

    const result = await processDoorScan(deps, EVENTO, ZONE_VIP, 'ENTRY');

    assert.equal(result.kind, 'ENTRY_DENIED');
    assert.equal(result.user.name, 'Ana Gómez');
    assert.equal(logs().length, 0);
    assert.deepEqual(published, [], 'ENTRY_DENIED no publica ZoneEntryRegistered');
    sqlite.close();
});

test('cualquiera entra en una zona sin rol requerido', async () => {
    const { deps, sqlite } = setup(readerReturning('04A1B2C3D4E5F6'));

    assert.equal((await processDoorScan(deps, EVENTO, ZONE_PUBLIC, 'ENTRY')).kind, 'ENTRY_GRANTED');
    sqlite.close();
});

test('entrar dos veces seguidas devuelve ALREADY_INSIDE y no duplica', async () => {
    const { deps, logs, sqlite } = setup(readerReturning('04B1B2C3D4E5F6'));

    await processDoorScan(deps, EVENTO, ZONE_VIP, 'ENTRY');
    const second = await processDoorScan(deps, EVENTO, ZONE_VIP, 'ENTRY');

    assert.equal(second.kind, 'ALREADY_INSIDE');
    assert.equal(logs().length, 1);
    sqlite.close();
});

test('registra la salida tras la entrada y rechaza salir sin haber entrado', async () => {
    const { deps, logs, sqlite, published } = setup(readerReturning('04B1B2C3D4E5F6'));

    assert.equal((await processDoorScan(deps, EVENTO, ZONE_VIP, 'EXIT')).kind, 'NOT_INSIDE');
    await processDoorScan(deps, EVENTO, ZONE_VIP, 'ENTRY');
    const exit = await processDoorScan(deps, EVENTO, ZONE_VIP, 'EXIT');

    assert.equal(exit.kind, 'EXIT_REGISTERED');
    assert.deepEqual(logs().map((row) => row.action), ['ENTRY', 'EXIT']);
    assert.equal(published.length, 1, 'solo la entrada publica; la salida y NOT_INSIDE no');
    sqlite.close();
});

test('la salida no depende del rol', async () => {
    const { deps, sqlite } = setup(readerReturning('04A1B2C3D4E5F6'));

    await processDoorScan(deps, EVENTO, ZONE_PUBLIC, 'ENTRY');
    assert.equal((await processDoorScan(deps, EVENTO, ZONE_PUBLIC, 'EXIT')).kind, 'EXIT_REGISTERED');
    sqlite.close();
});

test('etiquetas que no son una pulsera válida (sin registro p1: se resuelven por nfc_tags)', async () => {
    const stand = setup(readerReturning('04C1B2C3D4E5F6'));
    assert.equal((await processDoorScan(stand.deps, EVENTO, ZONE_PUBLIC, 'ENTRY')).kind, 'NOT_A_WRISTBAND');

    const unknown = setup(readerReturning('04FFFFFFFFFFFF'));
    assert.equal((await processDoorScan(unknown.deps, EVENTO, ZONE_PUBLIC, 'ENTRY')).kind, 'UNLINKED_WRISTBAND');

    const orphan = setup(readerReturning('04D1B2C3D4E5F6'));
    assert.equal((await processDoorScan(orphan.deps, EVENTO, ZONE_PUBLIC, 'ENTRY')).kind, 'UNKNOWN_WRISTBAND');

    for (const { sqlite, logs } of [stand, unknown, orphan]) {
        assert.equal(logs().length, 0);
        sqlite.close();
    }
});

test('lectura cancelada o fallida no registra nada', async () => {
    const cancelled = setup(readerFailing('CANCELLED'));
    assert.deepEqual(await processDoorScan(cancelled.deps, EVENTO, ZONE_PUBLIC, 'ENTRY'), { kind: 'CANCELLED' });

    const failed = setup(readerFailing('TIMEOUT'));
    assert.deepEqual(await processDoorScan(failed.deps, EVENTO, ZONE_PUBLIC, 'ENTRY'), { kind: 'READ_FAILED', reason: 'TIMEOUT' });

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
        { kind: 'UNLINKED_WRISTBAND' },
        { kind: 'UNKNOWN_WRISTBAND' },
    ].map((result) => describeDoorResult(result, 'Sala VIP'));

    for (const warning of warnings) {
        assert.deepEqual([warning.tone, warning.icon, warning.nfcFeedback, warning.haptic], ['warning', '!', null, 'warning']);
    }
    assert.match(warnings[0].message, /ya consta dentro de Sala VIP/);
});
// ── Spec 15, US-15.6 (US-5.2): puerta con la pulsera vinculada (registro p1) ─────────────

test('[US-15.6] la persona sale del registro p1 cruzado con el UID y se registra en access_logs', async () => {
    const { deps, logs, sqlite, published } = setup(readerReturning('04:B1:B2:C3:D4:E5:F6', registro(MARIA.id)));

    const result = await processDoorScan(deps, EVENTO, ZONE_VIP, 'ENTRY');

    assert.deepEqual(result, { kind: 'ENTRY_GRANTED', user: MARIA });
    assert.deepEqual(logs().map((row) => ({ ...row })), [{ user_id: MARIA.id, zone_id: ZONE_VIP.id, action: 'ENTRY' }]);
    assert.equal(published.length, 1);
    assert.equal((await processDoorScan(deps, EVENTO, ZONE_VIP, 'EXIT')).kind, 'EXIT_REGISTERED');
    assert.deepEqual(logs().map((row) => row.action), ['ENTRY', 'EXIT']);
    sqlite.close();
});

test('[US-15.6] el permiso sale del rol del users local, nunca de la pulsera', async () => {
    // Misma pulsera de Ana (ATTENDEE): no entra en la sala VIP…
    const antes = setup(readerReturning('04A1B2C3D4E5F6', registro(ANA.id)));
    assert.equal((await processDoorScan(antes.deps, EVENTO, ZONE_VIP, 'ENTRY')).kind, 'ENTRY_DENIED');
    assert.equal(antes.logs().length, 0);
    antes.sqlite.close();

    // …y entra en cuanto su rol local en el evento pasa a VIP, sin tocar la pulsera.
    const usuarios = usuariosLocales().map((user) => (user.id === ANA.id ? { ...user, role: 'VIP' } : user));
    const despues = setup(readerReturning('04A1B2C3D4E5F6', registro(ANA.id)), usuarios);
    const result = await processDoorScan(despues.deps, EVENTO, ZONE_VIP, 'ENTRY');
    assert.equal(result.kind, 'ENTRY_GRANTED');
    assert.equal(result.user.role, 'VIP');
    despues.sqlite.close();
});

test('[US-15.6] rechaza una pulsera de otro evento sin registrar nada', async () => {
    const { deps, logs, sqlite } = setup(readerReturning('04B1B2C3D4E5F6', registro(MARIA.id, OTRO_EVENTO)));

    assert.deepEqual(await processDoorScan(deps, EVENTO, ZONE_PUBLIC, 'ENTRY'), { kind: 'OTHER_EVENT' });
    assert.equal(logs().length, 0);
    sqlite.close();
});

test('[US-15.6] rechaza a quien ya no es miembro activo del evento', async () => {
    // Su pulsera sigue en el nfc_tags del móvil, pero su users.evento_id ya no es el evento.
    const { deps, logs, sqlite, published } = setup(readerReturning('04E1B2C3D4E5F6', registro(PEDRO.id)));

    assert.deepEqual(await processDoorScan(deps, EVENTO, ZONE_PUBLIC, 'ENTRY'), { kind: 'NOT_A_MEMBER', user: PEDRO });
    assert.deepEqual(await processDoorScan(deps, EVENTO, ZONE_PUBLIC, 'EXIT'), { kind: 'NOT_A_MEMBER', user: PEDRO });
    assert.equal(logs().length, 0);
    assert.deepEqual(published, []);
    sqlite.close();
});

test('[US-15.6] una pulsera regrabada con el user_id de otra persona no da acceso', async () => {
    // El UID es la pulsera de Ana, pero alguien grabó el registro de María (VIP).
    const { deps, logs, sqlite } = setup(readerReturning('04A1B2C3D4E5F6', registro(MARIA.id)));

    assert.deepEqual(await processDoorScan(deps, EVENTO, ZONE_VIP, 'ENTRY'), { kind: 'UNKNOWN_WRISTBAND' });
    assert.equal(logs().length, 0);
    sqlite.close();
});

test('[US-15.6] una pulsera sustituida, liberada o sin sincronizar no se reconoce', async () => {
    // El registro dice María, pero ese UID no es una pulsera activa del evento en este móvil.
    const { deps, logs, sqlite } = setup(readerReturning('04FFFFFFFFFFFF', registro(MARIA.id)));

    const result = await processDoorScan(deps, EVENTO, ZONE_PUBLIC, 'ENTRY');

    assert.deepEqual(result, { kind: 'UNKNOWN_WRISTBAND' });
    assert.equal(describeDoorResult(result, 'Hall').title, 'Pulsera no reconocida');
    assert.match(describeDoorResult(result, 'Hall').message, /sustituida o sin sincronizar/);
    assert.equal(logs().length, 0);
    sqlite.close();
});

test('[US-15.6] un punto fijo con un registro p1 grabado encima sigue sin ser una pulsera', async () => {
    const { deps, sqlite } = setup(readerReturning('04C1B2C3D4E5F6', registro(MARIA.id)));

    assert.deepEqual(await processDoorScan(deps, EVENTO, ZONE_PUBLIC, 'ENTRY'), { kind: 'NOT_A_WRISTBAND' });
    sqlite.close();
});

test('[US-15.6] sin UID de hardware la lectura se rechaza', async () => {
    // El uid sale de un texto NDEF (`yourway:w:`), que se puede copiar a cualquier etiqueta.
    const { deps, logs, sqlite } = setup(readerReturning('04B1B2C3D4E5F6', registro(MARIA.id), 'NDEF'));

    assert.deepEqual(await processDoorScan(deps, EVENTO, ZONE_PUBLIC, 'ENTRY'), { kind: 'READ_FAILED', reason: 'UNREADABLE' });
    assert.equal(logs().length, 0);
    sqlite.close();
});

test('[US-15.6] la salida de premios hereda las mismas reglas (readWristband)', async () => {
    const lee = (reader, usuarios) => readWristband(setup(reader, usuarios).deps, EVENTO);

    assert.deepEqual(await lee(readerReturning('04B1B2C3D4E5F6', registro(MARIA.id))), { kind: 'WRISTBAND', user: MARIA });
    // Pulseras demo sin registro: por nfc_tags, como hasta ahora.
    assert.deepEqual(await lee(readerReturning('04B1B2C3D4E5F6')), { kind: 'WRISTBAND', user: MARIA });
    for (const [lectura, kind] of [
        [await lee(readerReturning('04B1B2C3D4E5F6', registro(MARIA.id, OTRO_EVENTO))), 'OTHER_EVENT'],
        [await lee(readerReturning('04E1B2C3D4E5F6', registro(PEDRO.id))), 'NOT_A_MEMBER'],
        [await lee(readerReturning('04A1B2C3D4E5F6', registro(MARIA.id))), 'UNKNOWN_WRISTBAND'],
        [await lee(readerReturning('04FFFFFFFFFFFF')), 'UNLINKED_WRISTBAND'],
    ]) {
        assert.equal(lectura.kind, kind);
        assert.ok(mensajeLecturaSalida(lectura), kind);
    }
});

test('[US-15.6] describeDoorResult: texto, color y anuncio propios para los rechazos nuevos', () => {
    const otro = describeDoorResult({ kind: 'OTHER_EVENT' }, 'Hall');
    assert.deepEqual([otro.tone, otro.title, otro.nfcFeedback, otro.haptic], ['denied', 'Pulsera de otro evento', null, 'error']);
    assert.equal(otro.announcement, `${otro.title}. ${otro.message}`);

    const exMiembro = describeDoorResult({ kind: 'NOT_A_MEMBER', user: PEDRO }, 'Hall');
    assert.deepEqual([exMiembro.tone, exMiembro.title], ['denied', 'Ya no es miembro']);
    assert.match(exMiembro.message, /Pedro Ruiz ya no es miembro activo/);

    const sinVincular = describeDoorResult({ kind: 'UNLINKED_WRISTBAND' }, 'Hall');
    assert.deepEqual([sinVincular.tone, sinVincular.title], ['warning', 'Pulsera sin vincular']);
});
