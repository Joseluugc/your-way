import assert from 'node:assert/strict';
import test from 'node:test';
import { GamificationRepository } from '../src/database/GamificationRepository.ts';
import { LogroEventoRepository } from '../src/database/LogroEventoRepository.ts';
import { StampRepository } from '../src/database/StampRepository.ts';
import { DEMO_EVENTO, DEMO_STANDS, DEMO_USERS, DEMO_ZONES } from '../src/database/demoSeedData.ts';
import {
  initializeAppDatabase,
  initializeDatabase,
  runMigrations,
} from '../src/database/initializeDatabase.ts';
import { createEventBus } from '../src/domain/events/eventBus.ts';
import { logrosDelPasaporte, reconciliarLogrosDeSellos } from '../src/domain/gamification/logrosConseguidos.ts';
import { registerGamificationModule } from '../src/domain/gamification/registerGamificationModule.ts';
import { stampStand } from '../src/domain/gamification/stamp.ts';
import { createSyncGamification } from '../src/domain/gamification/syncGamification.ts';
import { estandEnSalaVip } from '../src/domain/map/salaVip.ts';
import { describeStampScan } from '../src/domain/nfc/stampScan.ts';
import { FakeClock, InMemoryRemote, SequentialIds } from './gamificationFakes.mjs';
import { createTempDatabase } from './sqliteHarness.mjs';

// Spec 12 / TASK-42 (US-12.5): conseguir los logros configurables de stands y salas.

const NOW = '2026-12-05T10:00:00.000Z';
const EVENTO = DEMO_EVENTO.id;
const ANA = DEMO_USERS[0].id;
const STAND = DEMO_STANDS[0]; // «Tech Solutions»: sin reto, se sella al escanear.
const OTRO_STAND = DEMO_STANDS[2];
const SALA = DEMO_ZONES[0];
const logroId = (n) => `e4200000-0000-4000-8000-00000000000${n}`;

async function withSeededDatabase(run) {
  const temp = createTempDatabase('your-way-task42-');
  const wasDev = globalThis.__DEV__;
  globalThis.__DEV__ = true;
  try {
    await initializeAppDatabase(temp.database);
    // El seed trae sellos y logros de la demo: se parte de un pasaporte vacío.
    temp.sqlite.exec(`DELETE FROM user_stamps; DELETE FROM user_achievements; DELETE FROM xp_transactions;
                      DELETE FROM event_achievements;`);
    const insertar = temp.sqlite.prepare(
      `INSERT INTO event_achievements (id, evento_id, stand_id, zone_id, nombre, descripcion, updated_at, deleted_at)
       VALUES (?, ?, ?, ?, ?, NULL, ?, ?)`,
    );
    insertar.run(logroId(1), EVENTO, STAND.id, null, 'Visitante', NOW, null);
    insertar.run(logroId(2), EVENTO, STAND.id, null, 'Curioso', NOW, null);
    insertar.run(logroId(3), EVENTO, STAND.id, null, 'Quitado', NOW, NOW);
    insertar.run(logroId(4), EVENTO, null, SALA.id, 'Explorador', NOW, null);
    insertar.run(logroId(5), EVENTO, OTRO_STAND.id, null, 'Sostenible', NOW, null);
    await run(temp);
  } finally {
    globalThis.__DEV__ = wasDev;
    temp.cleanup();
  }
}

const conseguidos = (sqlite, userId = ANA) =>
  sqlite
    .prepare(
      `SELECT achievement_id, code, evento_id, synced FROM user_achievements
       WHERE user_id = ? ORDER BY achievement_id`,
    )
    .all(userId)
    .map((fila) => ({ ...fila }));

/** Bus real con los handlers del módulo; `esperar()` aguarda a los handlers asíncronos. */
function moduloConBus(database) {
  const bus = createEventBus();
  const pendientes = [];
  const busObservado = {
    publish: bus.publish,
    subscribe: (nombre, handler) =>
      bus.subscribe(nombre, (payload) => {
        const resultado = handler(payload);
        pendientes.push(resultado);
        return resultado;
      }),
  };
  const hapticos = [];
  bus.subscribe('HapticFeedbackRequested', (payload) => hapticos.push(payload));
  const desregistrar = registerGamificationModule({
    bus: busObservado,
    repository: new GamificationRepository(database),
    clock: new FakeClock(NOW),
    random: { next: () => 0 },
    ids: new SequentialIds('a4200000'),
  });
  return {
    bus,
    hapticos,
    desregistrar,
    esperar: async () => {
      await Promise.all(pendientes.splice(0));
    },
  };
}

const entrar = (bus, userId = ANA, zoneId = SALA.id) =>
  bus.publish('ZoneEntryRegistered', { v: 1, userId, zoneId, registeredAt: NOW });

test('[US-12.5] al sellar un stand con dos logros se consiguen los dos, sin XP', async () => {
  await withSeededDatabase(async ({ database, sqlite }) => {
    const sellos = new StampRepository(database, new SequentialIds('a4200000'), new FakeClock(NOW));
    const resultado = await sellos.stampStand({ userId: ANA, standId: STAND.id, eventoId: EVENTO });

    assert.equal(resultado.kind, 'NEW_STAMP');
    assert.deepEqual(resultado.logros.map((logro) => logro.nombre), ['Curioso', 'Visitante']);
    assert.deepEqual(conseguidos(sqlite), [
      { achievement_id: logroId(1), code: null, evento_id: EVENTO, synced: 0 },
      { achievement_id: logroId(2), code: null, evento_id: EVENTO, synced: 0 },
    ]);
    // Ni el sello ni los logros dan XP (Spec 17).
    assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM xp_transactions').get().n, 0);

    const vista = describeStampScan({ kind: 'NEW_STAMP', stand: resultado.stand, logros: resultado.logros });
    assert.match(vista.message, /Logros conseguidos: Curioso, Visitante\./);
  });
});

test('[US-12.5] volver a escanear el stand no crea filas nuevas', async () => {
  await withSeededDatabase(async ({ database, sqlite }) => {
    const sellos = new StampRepository(database, new SequentialIds('a4200000'), new FakeClock(NOW));
    await sellos.stampStand({ userId: ANA, standId: STAND.id, eventoId: EVENTO });
    const otra = await sellos.stampStand({ userId: ANA, standId: STAND.id, eventoId: EVENTO });

    assert.equal(otra.kind, 'ALREADY_STAMPED');
    assert.equal(conseguidos(sqlite).length, 2);
  });
});

test('[US-12.5] si falla el sello no queda ningún logro (misma transacción)', async () => {
  await withSeededDatabase(async ({ database, sqlite }) => {
    const repositorio = new GamificationRepository(database);
    repositorio.insertUserAchievement = async () => {
      throw new Error('fallo simulado');
    };
    await assert.rejects(
      stampStand(
        { repository: repositorio, ids: new SequentialIds('a4200000'), clock: new FakeClock(NOW) },
        { userId: ANA, standId: STAND.id, eventoId: EVENTO },
      ),
    );
    assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM user_stamps').get().n, 0);
    assert.equal(conseguidos(sqlite).length, 0);
  });
});

test('[US-12.5] una entrada válida en la sala da sus logros una sola vez y vibra', async () => {
  await withSeededDatabase(async ({ database, sqlite }) => {
    const modulo = moduloConBus(database);
    entrar(modulo.bus);
    await modulo.esperar();
    assert.deepEqual(conseguidos(sqlite), [
      { achievement_id: logroId(4), code: null, evento_id: EVENTO, synced: 0 },
    ]);
    assert.deepEqual(modulo.hapticos, [{ v: 1, kind: 'ACHIEVEMENT_UNLOCKED', requestedAt: NOW }]);

    // Salir y volver a entrar: ni filas nuevas ni otra vibración.
    entrar(modulo.bus);
    await modulo.esperar();
    assert.equal(conseguidos(sqlite).length, 1);
    assert.equal(modulo.hapticos.length, 1);

    // Una sala sin logros no da nada; desregistrado, el módulo deja de escuchar.
    entrar(modulo.bus, ANA, DEMO_ZONES[1].id);
    modulo.desregistrar();
    entrar(modulo.bus, DEMO_USERS[1].id);
    await modulo.esperar();
    assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM user_achievements').get().n, 1);
    assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM xp_transactions').get().n, 0);
  });
});

test('[US-12.5] los logros de una sala borrada no se consiguen', async () => {
  await withSeededDatabase(async ({ database, sqlite }) => {
    sqlite.prepare('UPDATE zones SET deleted_at = ? WHERE id = ?').run(NOW, SALA.id);
    const modulo = moduloConBus(database);
    entrar(modulo.bus);
    await modulo.esperar();
    assert.equal(conseguidos(sqlite).length, 0);
    assert.equal(modulo.hapticos.length, 0);
  });
});

test('[US-12.5] el pasaporte lista los conseguidos vigentes y los pendientes (Spec 17)', async () => {
  await withSeededDatabase(async ({ database, sqlite }) => {
    const sellos = new StampRepository(database, new SequentialIds('a4200000'), new FakeClock(NOW));
    await sellos.stampStand({ userId: ANA, standId: STAND.id, eventoId: EVENTO });
    // Spec 17: un logro quitado deja de verse aunque ya se tuviera.
    sqlite.prepare('UPDATE event_achievements SET deleted_at = ? WHERE id = ?').run(NOW, logroId(2));

    const repositorio = new LogroEventoRepository(database);
    const vista = logrosDelPasaporte(
      await repositorio.getLogrosDeEvento(EVENTO),
      await repositorio.getLogrosConseguidos(ANA, EVENTO),
    );
    assert.deepEqual(vista.conseguidos.map((logro) => logro.nombre), ['Visitante']);
    assert.deepEqual(vista.pendientes.map((logro) => logro.nombre).sort(), ['Explorador', 'Sostenible']);
  });
});

test('[Spec 17] los logros de una sala VIP no salen ni como conseguidos ni como pendientes', async () => {
  await withSeededDatabase(async ({ database, sqlite }) => {
    const vip = DEMO_ZONES.find((zona) => zona.required_role === 'VIP');
    assert.ok(vip);
    sqlite
      .prepare(
        `INSERT INTO event_achievements (id, evento_id, stand_id, zone_id, nombre, descripcion, updated_at)
         VALUES (?, ?, NULL, ?, 'Lounge', NULL, ?)`,
      )
      .run(logroId(6), EVENTO, vip.id, NOW);
    sqlite
      .prepare(
        `INSERT INTO user_achievements (id, user_id, evento_id, code, achievement_id, unlocked_at, synced)
         VALUES ('a4200000-0000-4000-8000-000000000099', ?, ?, NULL, ?, ?, 1)`,
      )
      .run(ANA, EVENTO, logroId(6), NOW);

    const repositorio = new LogroEventoRepository(database);
    const vista = logrosDelPasaporte(
      await repositorio.getLogrosDeEvento(EVENTO),
      await repositorio.getLogrosConseguidos(ANA, EVENTO),
    );
    const nombres = [...vista.conseguidos, ...vista.pendientes].map((logro) => logro.nombre);
    assert.ok(!nombres.includes('Lounge'));
    const deSala = await new GamificationRepository(database).listLogrosActivosDeOrigen({ tipo: 'SALA', id: vip.id });
    assert.deepEqual(deSala, []);
  });
});

test('[Spec 17] los logros de un estand dentro de una sala VIP tampoco salen ni se consiguen', async () => {
  await withSeededDatabase(async ({ database, sqlite }) => {
    const vip = DEMO_ZONES.find((zona) => zona.required_role === 'VIP');
    const estandVip = DEMO_STANDS.find((estand) => estand.zone_id === vip.id);
    assert.ok(estandVip);
    sqlite
      .prepare(
        `INSERT INTO event_achievements (id, evento_id, stand_id, zone_id, nombre, descripcion, updated_at)
         VALUES (?, ?, ?, NULL, 'Lounge A', NULL, ?)`,
      )
      .run(logroId(7), EVENTO, estandVip.id, NOW);
    sqlite
      .prepare(
        `INSERT INTO user_achievements (id, user_id, evento_id, code, achievement_id, unlocked_at, synced)
         VALUES ('a4200000-0000-4000-8000-000000000098', ?, ?, NULL, ?, ?, 1)`,
      )
      .run(ANA, EVENTO, logroId(7), NOW);

    const repositorio = new LogroEventoRepository(database);
    const vista = logrosDelPasaporte(
      await repositorio.getLogrosDeEvento(EVENTO),
      await repositorio.getLogrosConseguidos(ANA, EVENTO),
    );
    const nombres = [...vista.conseguidos, ...vista.pendientes].map((logro) => logro.nombre);
    assert.ok(!nombres.includes('Lounge A'));
    const delEstand = await new GamificationRepository(database).listLogrosActivosDeOrigen({
      tipo: 'STAND',
      id: estandVip.id,
    });
    assert.deepEqual(delEstand, []);
  });
});

test('[US-12.5] sin conexión queda pendiente; al sincronizar hay una sola fila remota por persona y logro', async () => {
  await withSeededDatabase(async ({ database, sqlite }) => {
    const remote = new InMemoryRemote();
    // Otro móvil (el del STAFF de la puerta) ya subió el mismo logro de sala con otro id.
    remote.tables.user_achievements.set(`${ANA}|${logroId(4)}`, {
      id: 'f4200000-0000-4000-8000-000000000001',
      user_id: ANA,
      evento_id: EVENTO,
      code: null,
      achievement_id: logroId(4),
      unlocked_at: NOW,
    });
    const modulo = moduloConBus(database);
    entrar(modulo.bus);
    await modulo.esperar();
    const sellos = new StampRepository(database, new SequentialIds('b4200000'), new FakeClock(NOW));
    await sellos.stampStand({ userId: ANA, standId: STAND.id, eventoId: EVENTO });

    const sync = createSyncGamification({
      repository: new GamificationRepository(database),
      remote,
      clock: new FakeClock(NOW),
      ensureSession: async () => true,
    });

    remote.connected = false;
    await assert.rejects(sync({ eventoId: EVENTO, esOrganizador: false, userId: ANA, rolEvento: 'ATTENDEE' }));
    assert.ok(conseguidos(sqlite).every((fila) => fila.synced === 0), 'sin red siguen pendientes');

    remote.connected = true;
    await sync({ eventoId: EVENTO, esOrganizador: false, userId: ANA, rolEvento: 'ATTENDEE' });
    assert.ok(conseguidos(sqlite).every((fila) => fila.synced === 1));
    const remotas = remote.rows('user_achievements').filter((fila) => fila.user_id === ANA);
    assert.deepEqual(remotas.map((fila) => fila.achievement_id).sort(), [logroId(1), logroId(2), logroId(4)]);
    for (const fila of remote.calls.find((c) => c.method === 'uploadUserAchievements').argument) {
      assert.ok(!('synced' in fila));
    }
  });
});

test('[US-12.5] el asistente baja el logro de sala que guardó el móvil del STAFF', async () => {
  await withSeededDatabase(async ({ database, sqlite }) => {
    const remote = new InMemoryRemote();
    remote.tables.user_achievements.set(`${ANA}|${logroId(4)}`, {
      id: 'f4200000-0000-4000-8000-000000000002',
      user_id: ANA,
      evento_id: EVENTO,
      code: null,
      achievement_id: logroId(4),
      unlocked_at: NOW,
    });
    const sync = createSyncGamification({
      repository: new GamificationRepository(database),
      remote,
      clock: new FakeClock(NOW),
      ensureSession: async () => true,
    });
    await sync({ eventoId: EVENTO, esOrganizador: false, userId: ANA, rolEvento: 'ATTENDEE' });
    await sync({ eventoId: EVENTO, esOrganizador: false, userId: ANA, rolEvento: 'ATTENDEE' });
    assert.deepEqual(conseguidos(sqlite), [
      { achievement_id: logroId(4), code: null, evento_id: EVENTO, synced: 1 },
    ]);
    // El ADMIN no es miembro: no baja logros.
    await sync({ eventoId: EVENTO, esOrganizador: true, userId: null, rolEvento: null });
    assert.equal(remote.calls.filter((c) => c.method === 'downloadUserAchievements').length, 2);
  });
});

test('[US-12.5] la migración nº 21 conserva las insignias y admite logros configurables únicos', async () => {
  const temp = createTempDatabase('your-way-task42-mig-');
  try {
    await initializeDatabase(temp.database);
    await runMigrations(temp.database, 19);
    temp.sqlite.exec(`
      INSERT INTO user_achievements (id, user_id, evento_id, code, unlocked_at, synced) VALUES
        ('a1000000-0000-4000-8000-000000000001', '${ANA}', '${EVENTO}', 'EARLY_BIRD', '${NOW}', 1),
        ('a1000000-0000-4000-8000-000000000002', '${ANA}', '${EVENTO}', 'CRITICO_ORO', '${NOW}', 0);
    `);
    await runMigrations(temp.database);
    assert.ok(temp.sqlite.prepare('PRAGMA user_version').get().user_version >= 20);
    assert.deepEqual(
      temp.sqlite
        .prepare('SELECT code, achievement_id, synced FROM user_achievements ORDER BY id')
        .all()
        .map((fila) => ({ ...fila })),
      [
        { code: 'EARLY_BIRD', achievement_id: null, synced: 1 },
        { code: 'CRITICO_ORO', achievement_id: null, synced: 0 },
      ],
    );
    const insertar = temp.sqlite.prepare(
      `INSERT INTO user_achievements (id, user_id, evento_id, code, achievement_id, unlocked_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    );
    insertar.run('a1000000-0000-4000-8000-000000000003', ANA, EVENTO, null, logroId(1), NOW);
    assert.throws(() => insertar.run('a1000000-0000-4000-8000-000000000004', ANA, EVENTO, null, logroId(1), NOW), /UNIQUE/);
    assert.throws(() => insertar.run('a1000000-0000-4000-8000-000000000005', ANA, EVENTO, null, null, NOW), /CHECK/);
    assert.throws(
      () => insertar.run('a1000000-0000-4000-8000-000000000006', ANA, EVENTO, 'EARLY_BIRD', logroId(2), NOW),
      /CHECK/,
    );
  } finally {
    temp.cleanup();
  }
});

// Spec 17: logros de estand que faltan a partir de los sellos ya guardados.

let selloN = 0;
const sellar = (sqlite, standId, userId = ANA) =>
  sqlite
    .prepare(
      `INSERT INTO user_stamps (id, user_id, stand_id, evento_id, scanned_at, applied_multiplier, trivia_result, synced)
       VALUES (?, ?, ?, ?, ?, 1.0, 'SKIPPED', 1)`,
    )
    .run(`f7000000-0000-4000-8000-${String(++selloN).padStart(12, '0')}`, userId, standId, EVENTO, NOW);

const reconciliar = (database, ids = new SequentialIds('f8000000')) =>
  reconciliarLogrosDeSellos(
    { repository: new GamificationRepository(database), ids },
    { userId: ANA, eventoId: EVENTO, ahora: NOW },
  );

test('[Spec 17] un logro creado después del sello se consigue al reconciliar', async () => {
  await withSeededDatabase(async ({ database, sqlite }) => {
    sellar(sqlite, STAND.id);
    const nuevos = await reconciliar(database);
    assert.deepEqual(nuevos.map((logro) => logro.nombre).sort(), ['Curioso', 'Visitante']);
    assert.deepEqual(
      conseguidos(sqlite).map((fila) => fila.achievement_id),
      [logroId(1), logroId(2)],
    );
  });
});

test('[Spec 17] reconciliar dos veces no repite logros', async () => {
  await withSeededDatabase(async ({ database, sqlite }) => {
    sellar(sqlite, STAND.id);
    await reconciliar(database);
    const segunda = await reconciliar(database, new SequentialIds('f9000000'));
    assert.deepEqual(segunda, []);
    assert.equal(conseguidos(sqlite).length, 2);
  });
});

test('[Spec 17] no da logros borrados, de salas ni de estands sin sellar', async () => {
  await withSeededDatabase(async ({ database, sqlite }) => {
    sellar(sqlite, STAND.id);
    const nuevos = await reconciliar(database);
    const ids = nuevos.map((logro) => logro.id);
    assert.ok(!ids.includes(logroId(3)), 'logro borrado');
    assert.ok(!ids.includes(logroId(4)), 'logro de sala');
    assert.ok(!ids.includes(logroId(5)), 'estand sin sellar');
  });
});

test('[Spec 17] no da logros de los sellos de otra persona', async () => {
  await withSeededDatabase(async ({ database, sqlite }) => {
    sellar(sqlite, STAND.id, DEMO_USERS[1].id);
    assert.deepEqual(await reconciliar(database), []);
  });
});

test('[Spec 17] sincronizar baja los sellos propios del servidor sin duplicar los locales', async () => {
  await withSeededDatabase(async ({ database, sqlite }) => {
    const remote = new InMemoryRemote();
    await remote.uploadUserStamps([
      { id: 'f6000000-0000-4000-8000-000000000001', user_id: ANA, stand_id: STAND.id, evento_id: EVENTO, scanned_at: NOW },
      { id: 'f6000000-0000-4000-8000-000000000002', user_id: ANA, stand_id: OTRO_STAND.id, evento_id: EVENTO, scanned_at: NOW },
    ]);
    // Sello local del mismo estand con otro id: no se duplica.
    sellar(sqlite, OTRO_STAND.id);
    const sync = createSyncGamification({
      repository: new GamificationRepository(database),
      remote,
      clock: new FakeClock(NOW),
      ensureSession: async () => true,
    });
    await sync({ eventoId: EVENTO, esOrganizador: false, userId: ANA, rolEvento: 'ATTENDEE' });
    const filas = sqlite.prepare('SELECT stand_id FROM user_stamps WHERE user_id = ? ORDER BY stand_id').all(ANA);
    assert.deepEqual(filas.map((fila) => fila.stand_id).sort(), [OTRO_STAND.id, STAND.id].sort());
  });
});

test('[Spec 17] estandEnSalaVip calcula la sala del estand por su posición', () => {
  const salas = DEMO_ZONES.map((zona) => ({ ...zona, evento_id: EVENTO, deleted_at: null }));
  for (const estand of DEMO_STANDS) {
    const vip = salas.find((sala) => sala.id === estand.zone_id)?.required_role === 'VIP';
    assert.equal(estandEnSalaVip(estand, salas), vip, estand.name);
  }
  assert.equal(estandEnSalaVip({ map_x: null, map_y: null }, salas), false);
  assert.equal(estandEnSalaVip({ map_x: 50, map_y: 50 }, []), false);
});
