import assert from 'node:assert/strict';
import test from 'node:test';
import { AccessLogRepository } from '../src/database/AccessLogRepository.ts';
import { DoorUserRepository } from '../src/database/DoorUserRepository.ts';
import { DEMO_EVENTO, DEMO_NFC_TAGS, DEMO_USERS, DEMO_ZONES } from '../src/database/demoSeedData.ts';
import { initializeAppDatabase } from '../src/database/initializeDatabase.ts';
import { PulseraRepository } from '../src/database/PulseraRepository.ts';
import { processDoorScan } from '../src/domain/b2b/doorAccess.ts';
import { buscarRegistroPulsera, codificarRegistroPulsera } from '../src/domain/nfc/pulseraNdef.ts';
import { createTempDatabase } from './sqliteHarness.mjs';

async function seededDatabase() {
    const temp = createTempDatabase('your-way-door-');
    const wasDev = globalThis.__DEV__;
    globalThis.__DEV__ = true;
    try {
        await initializeAppDatabase(temp.database);
    } finally {
        globalThis.__DEV__ = wasDev;
    }
    return temp;
}

const userByRole = (role) => DEMO_USERS.find((user) => user.role === role);
const wristbandOf = (userId) =>
    DEMO_NFC_TAGS.find((tag) => tag.type === 'USER_WRISTBAND' && tag.user_id === userId).uid;
const zoneByRole = (role) => DEMO_ZONES.find((zone) => zone.required_role === role);

function readerFor(uid, ndefTexts = []) {
    return {
        kind: 'SIMULATED',
        getAvailability: async () => 'READY',
        readTag: async () => ({ uid, source: 'SIMULATED', techTypes: [], ndefTexts, pulsera: buscarRegistroPulsera(ndefTexts) }),
        cancel: async () => { },
        openSettings: async () => { },
    };
}

test('findUserById devuelve nombre, rol y evento del users local, o null si no existe', async () => {
    const temp = await seededDatabase();
    try {
        const repository = new DoorUserRepository(temp.database);
        const vip = userByRole('VIP');

        assert.deepEqual({ ...(await repository.findUserById(vip.id)) }, { id: vip.id, name: vip.name, role: 'VIP', eventoId: DEMO_EVENTO.id });
        assert.equal(await repository.findUserById('00000000-0000-4000-8000-000000000000'), null);
    } finally {
        temp.cleanup();
    }
});

test('con la demo: una VIP entra en la Zona VIP y una asistente no', async () => {
    const temp = await seededDatabase();
    try {
        const vip = userByRole('VIP');
        const attendee = userByRole('ATTENDEE');
        const zone = zoneByRole('VIP');
        const deps = (uid) => ({
            reader: readerFor(uid),
            tags: new PulseraRepository(temp.database),
            users: new DoorUserRepository(temp.database),
            accessLogs: new AccessLogRepository(temp.database),
            events: { publish: () => {} },
        });
        const entriesOf = (userId) =>
            temp.sqlite
                .prepare("SELECT COUNT(*) AS n FROM access_logs WHERE user_id = ? AND zone_id = ? AND action = 'ENTRY'")
                .get(userId, zone.id).n;

        const granted = await processDoorScan(deps(wristbandOf(vip.id)), DEMO_EVENTO.id, zone, 'ENTRY');
        const denied = await processDoorScan(deps(wristbandOf(attendee.id)), DEMO_EVENTO.id, zone, 'ENTRY');

        assert.equal(granted.kind, 'ENTRY_GRANTED');
        assert.equal(denied.kind, 'ENTRY_DENIED');
        assert.equal(entriesOf(vip.id), 1);
        assert.equal(entriesOf(attendee.id), 0);
    } finally {
        temp.cleanup();
    }
});
test('[US-15.6] con SQLite: pulsera vinculada desde el móvil, regrabada y de alguien que abandonó', async () => {
    const temp = await seededDatabase();
    try {
        const vip = userByRole('VIP');
        const attendee = userByRole('ATTENDEE');
        const zone = zoneByRole('VIP');
        const uidNueva = '04:77:66:55:44:33:22';
        // La VIP vinculó una pulsera nueva desde su móvil (la anterior queda liberada).
        temp.sqlite.prepare(`UPDATE nfc_tags SET deleted_at = '2026-12-07T09:00:00Z' WHERE type = 'USER_WRISTBAND' AND user_id = ?`).run(vip.id);
        temp.sqlite
            .prepare(`INSERT INTO nfc_tags (id, uid, type, user_id, evento_id) VALUES ('f1560000-0000-4000-8000-000000000001', '04776655443322', 'USER_WRISTBAND', ?, ?)`)
            .run(vip.id, DEMO_EVENTO.id);
        const registro = (userId) => [codificarRegistroPulsera({ userId, eventoId: DEMO_EVENTO.id })];
        const escanear = (uid, textos) =>
            processDoorScan(
                {
                    reader: readerFor(uid, textos),
                    tags: new PulseraRepository(temp.database),
                    users: new DoorUserRepository(temp.database),
                    accessLogs: new AccessLogRepository(temp.database),
                    events: { publish: () => {} },
                },
                DEMO_EVENTO.id,
                zone,
                'ENTRY',
            );
        const entradas = () =>
            temp.sqlite.prepare("SELECT user_id FROM access_logs WHERE zone_id = ? AND action = 'ENTRY'").all(zone.id).map((row) => row.user_id);

        assert.equal((await escanear(uidNueva, registro(vip.id))).kind, 'ENTRY_GRANTED');
        // La pulsera anterior, aunque siga diciendo su user_id, ya no vale.
        assert.equal((await escanear(wristbandOf(vip.id), registro(vip.id))).kind, 'UNKNOWN_WRISTBAND');
        // La pulsera de la asistente regrabada con el registro de la VIP no da acceso.
        assert.equal((await escanear(wristbandOf(attendee.id), registro(vip.id))).kind, 'UNKNOWN_WRISTBAND');

        // La VIP abandona: la sincronización deja su users.evento_id a NULL.
        temp.sqlite.prepare('UPDATE users SET evento_id = NULL WHERE id = ?').run(vip.id);
        temp.sqlite.prepare("DELETE FROM access_logs WHERE zone_id = ?").run(zone.id);
        assert.equal((await escanear(uidNueva, registro(vip.id))).kind, 'NOT_A_MEMBER');
        assert.deepEqual(entradas(), []);
    } finally {
        temp.cleanup();
    }
});
