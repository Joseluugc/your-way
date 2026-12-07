import assert from 'node:assert/strict';
import test from 'node:test';
import { initializeDatabase, runMigrations } from '../src/database/initializeDatabase.ts';
import { LeadRepository } from '../src/database/LeadRepository.ts';
import { decisionSubidaLead, syncLeads } from '../src/domain/b2b/syncLeads.ts';
import { leerCursor, serializarCursor } from '../src/domain/sync/cursorBajada.ts';
import { createTempDatabase } from './sqliteHarness.mjs';

// Spec 15 (US-15.5): subida de los leads, bajada incremental y datos de contacto.

const EVENTO = 'f1520000-0000-4000-8000-000000000001';
const OTRO_EVENTO = 'f1520000-0000-4000-8000-000000000002';
const ANA = 'f1520000-0000-4000-8000-000000000101';
const BETO = 'f1520000-0000-4000-8000-000000000102';
const CARMEN = 'f1520000-0000-4000-8000-000000000103';
const DANI = 'f1520000-0000-4000-8000-000000000104';
const AHORA = new Date('2026-12-07T12:00:00.000Z');
const id = (n) => `f1520000-0000-4000-8000-${String(n).padStart(12, '0')}`;

async function conBase(prueba) {
  const temp = createTempDatabase('your-way-sync-leads-');
  try {
    await initializeDatabase(temp.database);
    await runMigrations(temp.database);
    temp.sqlite.exec('DELETE FROM leads');
    await prueba({ ...temp, local: new LeadRepository(temp.database) });
  } finally {
    temp.cleanup();
  }
}

function insertarLead(sqlite, n, scanned, { scanner = ANA, evento = EVENTO, sync = 'pending', nombre = null } = {}) {
  sqlite
    .prepare(
      `INSERT INTO leads (id, evento_id, scanner_user_id, scanned_user_id, tag_uid, scanned_at,
                          contacto_nombre, sync_status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(id(n), evento, scanner, scanned, `04C1000000${String(n).padStart(2, '0')}`,
      `2026-12-07T10:00:${String(n % 60).padStart(2, '0')}.000Z`, nombre, sync);
}

const leads = (sqlite) =>
  sqlite
    .prepare(
      `SELECT id, scanned_user_id, deleted_at, sync_status, contacto_nombre, contacto_empresa,
              contacto_linkedin_url
       FROM leads ORDER BY id`,
    )
    .all()
    .map((fila) => ({ ...fila }));

const remoto = (n, scanned, updatedAt, { deletedAt = null, scanner = ANA } = {}) => ({
  id: id(n),
  eventoId: EVENTO,
  scannerUserId: scanner,
  scannedUserId: scanned,
  tagUid: `04:c1:00:00:00:${String(n).padStart(2, '0')}`,
  scannedAt: '2026-12-07T09:00:00.000000+00:00',
  updatedAt,
  deletedAt,
});

/** Servidor falso: errores de subida por id, leads remotos y respuesta de la RPC. */
function servidor({ errores = {}, filas = [], contactos = [], errorContactos = null } = {}) {
  const llamadas = [];
  return {
    llamadas,
    async insertar(lead) {
      llamadas.push({ insertar: lead });
      return errores[lead.id] ?? null;
    },
    async paginaDelEvento(eventoId, desde, limite) {
      llamadas.push({ pagina: desde });
      const clave = (f) => `${f.updatedAt}|${f.id}`;
      const pagina = filas
        .filter((f) => f.eventoId === eventoId)
        .filter((f) => !desde || clave(f) > `${desde.updatedAt}|${desde.id}`)
        .sort((a, b) => (clave(a) < clave(b) ? -1 : 1))
        .slice(0, limite);
      return { filas: pagina, error: null };
    },
    async contactos(eventoId) {
      llamadas.push({ contactos: eventoId });
      return errorContactos ? { contactos: null, error: errorContactos } : { contactos, error: null };
    },
  };
}

function silenciarAvisos() {
  const original = console.warn;
  console.warn = () => {};
  return () => {
    console.warn = original;
  };
}

test('cursor: se serializa y se lee; un valor ilegible equivale a no tener cursor', () => {
  const cursor = { updatedAt: '2026-12-07T10:00:00.123456+00:00', id: id(1) };
  assert.deepEqual(leerCursor(serializarCursor(cursor)), cursor);
  assert.equal(leerCursor(null), null);
  assert.equal(leerCursor('2026-12-07T10:00:00Z'), null);
});

test('subida: decisión por código de error', () => {
  assert.equal(decisionSubidaLead({ code: '23505', message: 'leads_un_contacto_por_evento' }), 'SINCRONIZADO');
  assert.equal(decisionSubidaLead({ code: '42501', message: 'rls' }), 'DESCARTAR');
  assert.equal(decisionSubidaLead({ code: '23514', message: 'check' }), 'DESCARTAR');
  assert.equal(decisionSubidaLead({ code: '23503', message: 'fk' }), 'REINTENTAR');
  assert.equal(decisionSubidaLead({ message: 'Network request failed' }), 'REINTENTAR');
});

test('subida: solo los pendientes propios, sin updated_at; 23505 confirma, 42501/23514 descartan, 23503 espera', async () => {
  await conBase(async ({ sqlite, local }) => {
    insertarLead(sqlite, 1, BETO);
    insertarLead(sqlite, 2, CARMEN);
    insertarLead(sqlite, 3, DANI);
    insertarLead(sqlite, 4, ANA, { scanner: BETO }); // De otra cuenta del dispositivo.
    insertarLead(sqlite, 5, BETO, { evento: OTRO_EVENTO });
    insertarLead(sqlite, 6, CARMEN, { evento: OTRO_EVENTO });
    insertarLead(sqlite, 7, DANI, { evento: OTRO_EVENTO, sync: 'synced' });
    const remote = servidor({
      errores: {
        [id(2)]: { code: '23505', message: 'duplicate key value violates unique constraint "leads_un_contacto_por_evento"' },
        [id(3)]: { code: '42501', message: 'new row violates row-level security policy for table "leads"' },
        [id(5)]: { code: '23514', message: 'leads_activo_completo' },
        [id(6)]: { code: '23503', message: 'fk' },
      },
    });

    const restaurar = silenciarAvisos();
    let resultado;
    try {
      resultado = await syncLeads(ANA, EVENTO, { local, remote, now: () => AHORA });
    } finally {
      restaurar();
    }

    const subidos = remote.llamadas.filter((l) => l.insertar).map((l) => l.insertar);
    assert.deepEqual(subidos.map((l) => l.id), [id(1), id(2), id(3), id(5), id(6)]);
    for (const lead of subidos) {
      assert.deepEqual(Object.keys(lead).sort(), ['eventoId', 'id', 'scannedAt', 'scannedUserId', 'scannerUserId', 'tagUid']);
    }
    assert.deepEqual(
      { subidos: resultado.subidos, descartados: resultado.descartados, pendientes: resultado.pendientes },
      { subidos: 2, descartados: 2, pendientes: 1 },
    );
    const estado = Object.fromEntries(leads(sqlite).map((f) => [f.id, [f.sync_status, f.deleted_at]]));
    assert.deepEqual(estado[id(1)], ['synced', null]);
    assert.deepEqual(estado[id(2)], ['synced', null]);
    assert.deepEqual(estado[id(3)], ['synced', AHORA.toISOString()], 'descartado: borrado en local');
    assert.deepEqual(estado[id(4)], ['pending', null], 'el de otra cuenta no se toca');
    assert.deepEqual(estado[id(5)], ['synced', AHORA.toISOString()]);
    assert.deepEqual(estado[id(6)], ['pending', null], 'un 23503 se reintenta');
  });
});

test('subida: sin red se detiene y no intenta la bajada ni los contactos', async () => {
  await conBase(async ({ sqlite, local }) => {
    insertarLead(sqlite, 1, BETO);
    insertarLead(sqlite, 2, CARMEN);
    const remote = servidor({ errores: { [id(1)]: { message: 'Network request failed' } } });

    const resultado = await syncLeads(ANA, EVENTO, { local, remote, now: () => AHORA });

    assert.deepEqual(remote.llamadas.map((l) => Object.keys(l)[0]), ['insertar']);
    assert.equal(resultado.pendientes, 2);
  });
});

test('bajada: incremental con el cursor leads:<evento>, sin pisar pendientes, y rellena los contactos', async () => {
  await conBase(async ({ sqlite, local }) => {
    // Pendiente que no sube (23503): la bajada no lo pisa aunque el servidor lo tenga.
    insertarLead(sqlite, 9, DANI);
    const filas = [
      remoto(1, BETO, '2026-12-07T10:00:00.000000+00:00'),
      remoto(2, CARMEN, '2026-12-07T10:00:00.000000+00:00'),
      remoto(3, DANI, '2026-12-07T10:00:01.000000+00:00', { deletedAt: '2026-12-07T10:00:01.000000+00:00' }),
      { ...remoto(9, DANI, '2026-12-07T10:00:02.000000+00:00'), tagUid: '04C100000099' },
    ];
    const remote = servidor({
      errores: { [id(9)]: { code: '23503', message: 'fk' } },
      filas,
      contactos: [
        {
          scannedUserId: BETO,
          nombre: 'Beto',
          apellidos: 'Ruiz',
          empresa: 'Beto S.L.',
          linkedinUrl: 'https://linkedin.com/in/beto',
          email: 'beto@acme.es',
          telefono: '+34600111222',
        },
        { scannedUserId: CARMEN, nombre: 'Carmen', apellidos: null, empresa: null, linkedinUrl: null, email: null, telefono: null },
      ],
    });

    const resultado = await syncLeads(ANA, EVENTO, { local, remote, now: () => AHORA, limite: 2 });

    assert.equal(resultado.bajados, 4);
    assert.equal(resultado.contactos, 2);
    assert.deepEqual(
      remote.llamadas.filter((l) => 'pagina' in l).map((l) => l.pagina),
      [null, { updatedAt: '2026-12-07T10:00:00.000000+00:00', id: id(2) }, { updatedAt: '2026-12-07T10:00:02.000000+00:00', id: id(9) }],
    );
    assert.deepEqual(leads(sqlite), [
      { id: id(1), scanned_user_id: BETO, deleted_at: null, sync_status: 'synced', contacto_nombre: 'Beto', contacto_empresa: 'Beto S.L.', contacto_linkedin_url: 'https://linkedin.com/in/beto' },
      { id: id(2), scanned_user_id: CARMEN, deleted_at: null, sync_status: 'synced', contacto_nombre: 'Carmen', contacto_empresa: null, contacto_linkedin_url: null },
      { id: id(3), scanned_user_id: DANI, deleted_at: '2026-12-07T10:00:01.000000+00:00', sync_status: 'synced', contacto_nombre: null, contacto_empresa: null, contacto_linkedin_url: null },
      { id: id(9), scanned_user_id: DANI, deleted_at: null, sync_status: 'pending', contacto_nombre: null, contacto_empresa: null, contacto_linkedin_url: null },
    ]);
    assert.deepEqual(
      { ...sqlite.prepare('SELECT contacto_apellidos, contacto_email, contacto_telefono FROM leads WHERE id = ?').get(id(1)) },
      { contacto_apellidos: 'Ruiz', contacto_email: 'beto@acme.es', contacto_telefono: '+34600111222' },
    );
    const cursor = sqlite.prepare('SELECT last_synced_at FROM local_sync_state WHERE scope = ?').get(`leads:${EVENTO}`);
    assert.equal(cursor.last_synced_at, `2026-12-07T10:00:02.000000+00:00|${id(9)}`);

    // La siguiente sincronización pide solo lo posterior al cursor.
    const otra = servidor({ errores: { [id(9)]: { code: '23503', message: 'fk' } }, filas });
    await syncLeads(ANA, EVENTO, { local, remote: otra, now: () => AHORA });
    assert.deepEqual(
      otra.llamadas.find((l) => 'pagina' in l).pagina,
      { updatedAt: '2026-12-07T10:00:02.000000+00:00', id: id(9) },
    );
  });
});

test('bajada: el lead remoto de la misma pareja sustituye al local con otro id y conserva su contacto', async () => {
  await conBase(async ({ sqlite, local }) => {
    insertarLead(sqlite, 1, BETO, { sync: 'synced', nombre: 'Beto' });
    const remote = servidor({ filas: [remoto(2, BETO, '2026-12-07T10:00:00.000000+00:00')] });

    await syncLeads(ANA, EVENTO, { local, remote, now: () => AHORA });

    const filas = leads(sqlite);
    assert.deepEqual(filas.map((f) => [f.id, f.deleted_at === null]), [[id(1), false], [id(2), true]]);
    assert.equal(filas[1].contacto_nombre, 'Beto');
  });
});

test('sin la RPC remota se omiten los contactos; sin evento activo solo se sube', async () => {
  await conBase(async ({ sqlite, local }) => {
    const sinRpc = servidor({
      filas: [remoto(1, BETO, '2026-12-07T10:00:00.000000+00:00')],
      errorContactos: { code: 'PGRST202', message: 'Could not find the function public.contactos_de_mis_leads' },
    });
    const resultado = await syncLeads(ANA, EVENTO, { local, remote: sinRpc, now: () => AHORA });
    assert.deepEqual(resultado.omitido, { bajada: false, contactos: true });
    assert.equal(resultado.bajados, 1);

    insertarLead(sqlite, 5, CARMEN);
    const sinEvento = servidor();
    const soloSubida = await syncLeads(ANA, null, { local, remote: sinEvento, now: () => AHORA });
    assert.deepEqual(sinEvento.llamadas.map((l) => Object.keys(l)[0]), ['insertar']);
    assert.equal(soloSubida.subidos, 1);
  });
});

test('un error de la RPC distinto de «no existe» se lanza tras dejar aplicada la bajada', async () => {
  await conBase(async ({ sqlite, local }) => {
    const remote = servidor({
      filas: [remoto(1, BETO, '2026-12-07T10:00:00.000000+00:00')],
      errorContactos: { message: 'Network request failed' },
    });
    await assert.rejects(syncLeads(ANA, EVENTO, { local, remote, now: () => AHORA }), /datos de los contactos/);
    assert.equal(leads(sqlite).length, 1);
  });
});
