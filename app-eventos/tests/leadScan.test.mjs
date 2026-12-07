import assert from 'node:assert/strict';
import test from 'node:test';
import { initializeDatabase, runMigrations } from '../src/database/initializeDatabase.ts';
import { LeadRepository } from '../src/database/LeadRepository.ts';
import { OrganizerDashboardRepository } from '../src/database/OrganizerDashboardRepository.ts';
import { PulseraRepository } from '../src/database/PulseraRepository.ts';
import {
  describeLeadScan,
  MENSAJE_DATOS_AL_SINCRONIZAR,
  processLeadScan,
} from '../src/domain/b2b/leadScan.ts';
import { NfcReadError } from '../src/domain/nfc/nfcReader.ts';
import { buscarRegistroPulsera, codificarRegistroPulsera } from '../src/domain/nfc/pulseraNdef.ts';
import { createSimulatedNfcReader } from '../src/nfc/SimulatedNfcReader.ts';
import { createTempDatabase } from './sqliteHarness.mjs';

// Spec 15, US-15.4 (US-5.1): guardar el contacto de otra persona leyendo su pulsera, sin red.

const EVENTO = 'f1540000-0000-4000-8000-000000000001';
const OTRO_EVENTO = 'f1540000-0000-4000-8000-000000000002';
const ANA = 'f1540000-0000-4000-8000-000000000101';
const LUIS = 'f1540000-0000-4000-8000-000000000102';
const MARTA = 'f1540000-0000-4000-8000-000000000103';
const STAND = 'f1540000-0000-4000-8000-000000000201';
const UID_LUIS = '04:AA:00:00:00:00:01';
const UID_ANA = '04:AA:00:00:00:00:02';
const UID_STAND = '04:BB:00:00:00:00:01';
const UID_SUELTA = '04CC0000000001';
const AHORA = new Date('2026-12-07T11:00:00.000Z');

const registro = (userId, eventoId = EVENTO) => [codificarRegistroPulsera({ userId, eventoId })];

async function conBase(prueba) {
  const temp = createTempDatabase('your-way-lead-scan-');
  try {
    await initializeDatabase(temp.database);
    await runMigrations(temp.database);
    temp.sqlite.exec(`
      DELETE FROM leads;
      INSERT INTO eventos (id, titulo, fecha_inicio, fecha_fin, ubicacion, updated_at, sync_status)
        VALUES ('${EVENTO}', 'Evento', '2026-12-07T09:00:00Z', '2026-12-07T20:00:00Z', 'Sala',
                '2026-12-07T09:00:00Z', 'synced');
      INSERT INTO stands (id, name, map_x, map_y, evento_id) VALUES ('${STAND}', 'Estand', 1, 1, '${EVENTO}');
      INSERT INTO nfc_tags (id, uid, type, user_id, stand_id, evento_id) VALUES
        ('f1540000-0000-4000-8000-000000000401', '${UID_LUIS}', 'USER_WRISTBAND', '${LUIS}', NULL, '${EVENTO}'),
        ('f1540000-0000-4000-8000-000000000402', '${UID_ANA}', 'USER_WRISTBAND', '${ANA}', NULL, '${EVENTO}'),
        ('f1540000-0000-4000-8000-000000000403', '${UID_STAND}', 'STAND_POINT', NULL, '${STAND}', '${EVENTO}');
    `);
    const leads = new LeadRepository(temp.database);
    await prueba({ ...temp, leads, etiquetas: new PulseraRepository(temp.database) });
  } finally {
    temp.cleanup();
  }
}

let contador = 0;
const newId = () => `f1540000-0000-4000-8000-${String(900 + (contador += 1)).padStart(12, '0')}`;

/** Lee con el lector simulado eligiendo `uid` (con sus textos NDEF) cuando la lectura espere. */
async function escanear({ leads, etiquetas }, uid, ndefTexts = [], { userId = ANA } = {}) {
  const reader = createSimulatedNfcReader();
  const promesa = processLeadScan(
    { reader, etiquetas, leads, now: () => AHORA, newId },
    { userId, eventoId: EVENTO },
  );
  while (!reader.isWaiting()) await new Promise((resolve) => setImmediate(resolve));
  reader.choose(uid, ndefTexts);
  return promesa;
}

/** Lector falso que devuelve una lectura fija o lanza un error de lectura. */
function lectorFijo(lectura) {
  return {
    kind: 'REAL',
    getAvailability: async () => 'READY',
    readTag: async () => {
      if (lectura instanceof Error) throw lectura;
      return lectura;
    },
    writeWristband: async () => {
      throw new Error('no se usa');
    },
    cancel: async () => {},
    openSettings: async () => {},
  };
}

const filasLeads = (sqlite) =>
  sqlite
    .prepare(
      `SELECT id, evento_id, scanner_user_id, scanned_user_id, tag_uid, scanned_at, sync_status,
              contacto_nombre, contacto_empresa, contacto_linkedin_url, deleted_at
       FROM leads ORDER BY rowid`,
    )
    .all()
    .map((fila) => ({ ...fila }));

test('[US-15.4] la pulsera de otra persona del evento crea un lead pendiente, sin red', async () => {
  await conBase(async (base) => {
    const resultado = await escanear(base, UID_LUIS, registro(LUIS));

    assert.deepEqual(resultado, { kind: 'NEW_CONTACT', scannedUserId: LUIS, nombre: null });
    const [lead, ...resto] = filasLeads(base.sqlite);
    assert.equal(resto.length, 0);
    assert.match(lead.id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    assert.deepEqual(
      { ...lead, id: undefined },
      {
        id: undefined,
        evento_id: EVENTO,
        scanner_user_id: ANA,
        scanned_user_id: LUIS,
        tag_uid: '04AA0000000001',
        scanned_at: AHORA.toISOString(),
        sync_status: 'pending',
        contacto_nombre: null,
        contacto_empresa: null,
        contacto_linkedin_url: null,
        deleted_at: null,
      },
    );
    // Queda en la cola de subida de `syncLeads`.
    assert.deepEqual((await base.leads.pendientes(ANA)).map((pendiente) => pendiente.scannedUserId), [LUIS]);
  });
});

test('[US-15.4] sin los datos del contacto en el móvil, avisa de que llegarán al sincronizar', async () => {
  await conBase(async (base) => {
    const vista = describeLeadScan(await escanear(base, UID_LUIS, registro(LUIS)));

    assert.equal(vista.tone, 'success');
    assert.equal(vista.haptic, 'success');
    assert.equal(vista.title, 'Contacto guardado');
    assert.equal(vista.message, MENSAJE_DATOS_AL_SINCRONIZAR);
    assert.equal(vista.announcement, `Contacto guardado. ${MENSAJE_DATOS_AL_SINCRONIZAR}`);
  });
});

test('[US-15.4] si el nombre ya está en el móvil, lo muestra', async () => {
  await conBase(async (base) => {
    base.sqlite.exec(`
      INSERT INTO users (id, name, email, role, evento_id)
        VALUES ('${LUIS}', 'Luis Pérez', 'luis-lead@t.com', 'ATTENDEE', '${EVENTO}');
    `);
    const resultado = await escanear(base, UID_LUIS, registro(LUIS));

    assert.deepEqual(resultado, { kind: 'NEW_CONTACT', scannedUserId: LUIS, nombre: 'Luis Pérez' });
    assert.equal(describeLeadScan(resultado).message, 'Has guardado el contacto de Luis Pérez.');
    // Los datos de contacto del lead siguen vacíos: los da `contactos_de_mis_leads`.
    assert.equal(filasLeads(base.sqlite)[0].contacto_nombre, null);
  });
});

test('[US-15.4] no duplica un contacto ya capturado en el evento', async () => {
  await conBase(async (base) => {
    await escanear(base, UID_LUIS, registro(LUIS));
    const segundo = await escanear(base, UID_LUIS, registro(LUIS));

    assert.equal(segundo.kind, 'ALREADY_CONTACT');
    assert.equal(filasLeads(base.sqlite).length, 1);
    const vista = describeLeadScan(segundo);
    assert.equal(vista.title, 'Ya tenías este contacto');
    assert.equal(vista.haptic, 'warning');
  });
});

test('[US-15.4] un contacto descartado por el servidor se puede volver a capturar', async () => {
  await conBase(async (base) => {
    await escanear(base, UID_LUIS, registro(LUIS));
    await base.leads.descartar(filasLeads(base.sqlite)[0].id, AHORA.toISOString());

    const otraVez = await escanear(base, UID_LUIS, registro(LUIS));

    assert.equal(otraVez.kind, 'NEW_CONTACT');
    assert.deepEqual(
      filasLeads(base.sqlite).map((fila) => [fila.deleted_at === null, fila.sync_status]),
      [
        [false, 'synced'],
        [true, 'pending'],
      ],
    );
  });
});

test('[US-15.4] guardarLeadNuevo no escribe si ya hay un lead activo de la pareja', async () => {
  await conBase(async (base) => {
    const lead = { eventoId: EVENTO, scannerUserId: ANA, scannedUserId: LUIS, tagUid: UID_LUIS, scannedAt: AHORA.toISOString() };
    assert.equal(await base.leads.guardarLeadNuevo({ ...lead, id: newId() }), true);
    assert.equal(await base.leads.guardarLeadNuevo({ ...lead, id: newId() }), false);
    // El mismo contacto en otro evento sí es un lead distinto.
    assert.equal(await base.leads.guardarLeadNuevo({ ...lead, id: newId(), eventoId: OTRO_EVENTO }), true);
    assert.equal(filasLeads(base.sqlite).length, 2);
  });
});

test('[US-15.4] rechaza la propia pulsera sin crear el lead', async () => {
  await conBase(async (base) => {
    // Por el registro…
    assert.deepEqual(await escanear(base, UID_SUELTA, registro(ANA)), { kind: 'OWN_WRISTBAND' });
    // …y por el `nfc_tags` local, aunque el registro grabado sea de otra persona.
    assert.deepEqual(await escanear(base, UID_ANA, registro(MARTA)), { kind: 'OWN_WRISTBAND' });
    assert.equal(filasLeads(base.sqlite).length, 0);
  });
});

test('[US-15.4] rechaza una pulsera de otro evento', async () => {
  await conBase(async (base) => {
    const resultado = await escanear(base, UID_SUELTA, registro(MARTA, OTRO_EVENTO));

    assert.deepEqual(resultado, { kind: 'OTHER_EVENT' });
    assert.equal(describeLeadScan(resultado).title, 'Pulsera de otro evento');
    assert.equal(filasLeads(base.sqlite).length, 0);
  });
});

test('[US-15.4] rechaza una etiqueta sin registro de Your Way', async () => {
  await conBase(async (base) => {
    assert.deepEqual(await escanear(base, UID_SUELTA, []), { kind: 'UNLINKED_WRISTBAND' });
    assert.deepEqual(await escanear(base, UID_SUELTA, ['https://example.com']), { kind: 'UNLINKED_WRISTBAND' });
    assert.deepEqual(
      await escanear(base, UID_SUELTA, ['yourway:p2:f1540000-0000-4000-8000-000000000102']),
      { kind: 'UNSUPPORTED_VERSION' },
    );
    assert.equal(filasLeads(base.sqlite).length, 0);
  });
});

test('[US-15.4] un punto fijo del evento no es una pulsera', async () => {
  await conBase(async (base) => {
    // Aunque alguien haya grabado un registro `p1` encima.
    const resultado = await escanear(base, UID_STAND, registro(LUIS));

    assert.deepEqual(resultado, { kind: 'NOT_A_WRISTBAND' });
    assert.equal(filasLeads(base.sqlite).length, 0);
  });
});

test('[US-15.4] sin UID de hardware no se crea el lead', async () => {
  await conBase(async (base) => {
    const lectura = {
      uid: '04CC0000000001',
      source: 'NDEF',
      techTypes: [],
      ndefTexts: registro(LUIS),
      pulsera: buscarRegistroPulsera(registro(LUIS)),
    };
    const resultado = await processLeadScan(
      { reader: lectorFijo(lectura), etiquetas: base.etiquetas, leads: base.leads, now: () => AHORA, newId },
      { userId: ANA, eventoId: EVENTO },
    );

    assert.deepEqual(resultado, { kind: 'READ_FAILED', reason: 'UNREADABLE' });
    assert.equal(filasLeads(base.sqlite).length, 0);
  });
});

test('[US-15.4] los fallos de lectura y la cancelación no escriben nada', async () => {
  await conBase(async (base) => {
    const leer = (error) =>
      processLeadScan(
        { reader: lectorFijo(error), etiquetas: base.etiquetas, leads: base.leads, now: () => AHORA, newId },
        { userId: ANA, eventoId: EVENTO },
      );

    assert.deepEqual(await leer(new NfcReadError('CANCELLED', 'x')), { kind: 'CANCELLED' });
    assert.deepEqual(await leer(new NfcReadError('TIMEOUT', 'x')), { kind: 'READ_FAILED', reason: 'TIMEOUT' });
    assert.deepEqual(await leer(new Error('nativo')), { kind: 'READ_FAILED', reason: 'FAILED' });
    assert.equal(filasLeads(base.sqlite).length, 0);
  });
});

test('[US-15.4] cada resultado tiene texto, vibración y anuncio; cancelar no muestra nada', () => {
  const resultados = [
    { kind: 'ALREADY_CONTACT', scannedUserId: LUIS, nombre: null },
    { kind: 'OWN_WRISTBAND' },
    { kind: 'OTHER_EVENT' },
    { kind: 'UNLINKED_WRISTBAND' },
    { kind: 'NOT_A_WRISTBAND' },
    { kind: 'UNSUPPORTED_VERSION' },
    { kind: 'READ_FAILED', reason: 'TIMEOUT' },
  ];
  for (const resultado of resultados) {
    const vista = describeLeadScan(resultado);
    assert.equal(vista.haptic, 'warning', resultado.kind);
    assert.ok(vista.title && vista.message, resultado.kind);
    assert.ok(vista.announcement.startsWith(vista.title), resultado.kind);
  }
  assert.equal(describeLeadScan({ kind: 'NEW_CONTACT', scannedUserId: LUIS, nombre: null }).haptic, 'success');
  assert.equal(describeLeadScan({ kind: 'CANCELLED' }), null);
});

test('[US-15.4] la lista del evento muestra el contacto nuevo como pendiente', async () => {
  await conBase(async (base) => {
    await escanear(base, UID_LUIS, registro(LUIS));

    const lista = await base.leads.contactosDelEvento(EVENTO, ANA);

    assert.equal(lista.length, 1);
    assert.equal(lista[0].scannedUserId, LUIS);
    assert.equal(lista[0].nombre, null);
    assert.equal(lista[0].pendiente, true);
    assert.deepEqual(await base.leads.contactosDelEvento(EVENTO, LUIS), []);
  });
});

test('[US-15.4] el contador de leads del Resumen refleja el lead nuevo', async () => {
  await conBase(async (base) => {
    const resumen = new OrganizerDashboardRepository(base.database);
    assert.equal((await resumen.getStats(EVENTO)).totalLeads, 0);

    await escanear(base, UID_LUIS, registro(LUIS));

    assert.equal((await resumen.getStats(EVENTO)).totalLeads, 1);
    assert.equal((await resumen.getStats(OTRO_EVENTO)).totalLeads, 0);
  });
});
