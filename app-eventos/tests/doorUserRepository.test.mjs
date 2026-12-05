import assert from 'node:assert/strict';
import test from 'node:test';
import { AccessLogRepository } from '../src/database/AccessLogRepository.ts';
import { DoorUserRepository } from '../src/database/DoorUserRepository.ts';
import { DEMO_NFC_TAGS, DEMO_USERS, DEMO_ZONES } from '../src/database/demoSeedData.ts';
import { initializeAppDatabase } from '../src/database/initializeDatabase.ts';
import { NfcTagRepository } from '../src/database/NfcTagRepository.ts';
import { processDoorScan } from '../src/domain/b2b/doorAccess.ts';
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

function readerFor(uid) {
    return {
        kind: 'SIMULATED',
        getAvailability: async () => 'READY',
        readTag: async () => ({ uid, source: 'SIMULATED', techTypes: [], ndefTexts: [] }),
        cancel: async () => { },
        openSettings: async () => { },
    };
}

test('findUserById devuelve nombre y rol en el evento, o null si no existe', async () => {
    const temp = await seededDatabase();
    try {
        const repository = new DoorUserRepository(temp.database);
        const vip = userByRole('VIP');

        assert.deepEqual({ ...(await repository.findUserById(vip.id)) }, { id: vip.id, name: vip.name, role: 'VIP' });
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
            tags: new NfcTagRepository(temp.database),
            users: new DoorUserRepository(temp.database),
            accessLogs: new AccessLogRepository(temp.database),
            events: { publish: () => {} },
        });
        const entriesOf = (userId) =>
            temp.sqlite
                .prepare("SELECT COUNT(*) AS n FROM access_logs WHERE user_id = ? AND zone_id = ? AND action = 'ENTRY'")
                .get(userId, zone.id).n;

        const granted = await processDoorScan(deps(wristbandOf(vip.id)), zone, 'ENTRY');
        const denied = await processDoorScan(deps(wristbandOf(attendee.id)), zone, 'ENTRY');

        assert.equal(granted.kind, 'ENTRY_GRANTED');
        assert.equal(denied.kind, 'ENTRY_DENIED');
        assert.equal(entriesOf(vip.id), 1);
        assert.equal(entriesOf(attendee.id), 0);
    } finally {
        temp.cleanup();
    }
});