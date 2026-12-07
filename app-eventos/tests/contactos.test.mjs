import assert from 'node:assert/strict';
import test from 'node:test';
import { initializeDatabase, runMigrations } from '../src/database/initializeDatabase.ts';
import { LeadRepository } from '../src/database/LeadRepository.ts';
import { esLinkedinValido, MAX_LINKEDIN_URL, vistaContacto } from '../src/domain/b2b/contacto.ts';
import { createTempDatabase } from './sqliteHarness.mjs';

// Spec 15, US-15.5: lista de contactos del evento, sin conexión, y LinkedIn validado.

const EVENTO = 'f1550000-0000-4000-8000-000000000001';
const OTRO_EVENTO = 'f1550000-0000-4000-8000-000000000002';
const ANA = 'f1550000-0000-4000-8000-000000000101';
const BETO = 'f1550000-0000-4000-8000-000000000102';
const CARMEN = 'f1550000-0000-4000-8000-000000000103';
const DANI = 'f1550000-0000-4000-8000-000000000104';
const id = (n) => `f1550000-0000-4000-8000-${String(n).padStart(12, '0')}`;

test('[US-15.5] el LinkedIn solo es un enlace si es https de linkedin.com y ≤ 255 caracteres', () => {
  for (const valida of [
    'https://linkedin.com/in/ana',
    'https://www.linkedin.com/in/ana-garcia/',
    'https://es.LinkedIn.com/in/ana?trk=x#top',
    '  https://www.linkedin.com/in/ana  ',
    'https://linkedin.com',
  ]) {
    assert.equal(esLinkedinValido(valida), true, valida);
  }
  for (const invalida of [
    null,
    undefined,
    '',
    '   ',
    'http://www.linkedin.com/in/ana',
    'linkedin.com/in/ana',
    'https://linkedin.com.evil.com/in/ana',
    'https://evil.com/linkedin.com',
    'https://notlinkedin.com/in/ana',
    'https://linkedin.com@evil.com/in/ana',
    'https://linkedin.com:8080/in/ana',
    'https://www.linkedin.com/in/ana garcia',
    'javascript:alert(1)//linkedin.com',
    `https://www.linkedin.com/in/${'a'.repeat(MAX_LINKEDIN_URL)}`,
  ]) {
    assert.equal(esLinkedinValido(invalida), false, String(invalida));
  }
  const limite = 'https://www.linkedin.com/in/';
  assert.equal(esLinkedinValido(limite + 'a'.repeat(MAX_LINKEDIN_URL - limite.length)), true);
});

const SIN_DATOS = { nombre: null, apellidos: null, empresa: null, linkedinUrl: null, email: null, telefono: null };
const VISTA_VACIA = { soloNombre: null, apellidos: null, email: null, telefono: null };

test('[US-15.5] vistaContacto: pendiente sin nombre y LinkedIn no válido como texto', () => {
  assert.deepEqual(vistaContacto(SIN_DATOS), {
    ...VISTA_VACIA,
    nombre: null,
    empresa: null,
    linkedinEnlace: null,
    linkedinTexto: null,
    pendienteDeDatos: true,
  });
  assert.deepEqual(
    vistaContacto({ ...SIN_DATOS, nombre: ' Beto ', empresa: ' Acme ', linkedinUrl: 'https://www.linkedin.com/in/beto ' }),
    {
      ...VISTA_VACIA,
      soloNombre: 'Beto',
      nombre: 'Beto',
      empresa: 'Acme',
      linkedinEnlace: 'https://www.linkedin.com/in/beto',
      linkedinTexto: null,
      pendienteDeDatos: false,
    },
  );
  assert.deepEqual(vistaContacto({ ...SIN_DATOS, nombre: 'Beto', empresa: '  ', linkedinUrl: 'linkedin.com/in/beto' }), {
    ...VISTA_VACIA,
    soloNombre: 'Beto',
    nombre: 'Beto',
    empresa: null,
    linkedinEnlace: null,
    linkedinTexto: 'linkedin.com/in/beto',
    pendienteDeDatos: false,
  });
});

test('vistaContacto: nombre completo con apellidos, correo y teléfono para la ficha', () => {
  assert.deepEqual(
    vistaContacto({
      ...SIN_DATOS,
      nombre: ' Beto ',
      apellidos: ' Ruiz Gil ',
      email: 'beto@acme.es',
      telefono: '+34600111222',
    }),
    {
      nombre: 'Beto Ruiz Gil',
      soloNombre: 'Beto',
      apellidos: 'Ruiz Gil',
      empresa: null,
      email: 'beto@acme.es',
      telefono: '+34600111222',
      linkedinEnlace: null,
      linkedinTexto: null,
      pendienteDeDatos: false,
    },
  );
});

test('[US-15.5] la lista sale de SQLite: leads activos propios del evento, del más reciente al más antiguo', async () => {
  const temp = createTempDatabase('your-way-contactos-');
  try {
    await initializeDatabase(temp.database);
    await runMigrations(temp.database);
    temp.sqlite.exec('DELETE FROM leads');
    const insertar = temp.sqlite.prepare(
      `INSERT INTO leads (id, evento_id, scanner_user_id, scanned_user_id, tag_uid, scanned_at,
                          contacto_nombre, contacto_empresa, contacto_linkedin_url, deleted_at, sync_status)
       VALUES (?, ?, ?, ?, '04AA0000000001', ?, ?, ?, ?, ?, ?)`,
    );
    insertar.run(id(1), EVENTO, ANA, BETO, '2026-12-07T10:00:00Z', 'Beto', 'Acme', 'https://linkedin.com/in/beto', null, 'synced');
    insertar.run(id(2), EVENTO, ANA, CARMEN, '2026-12-07T11:00:00Z', null, null, null, null, 'pending');
    insertar.run(id(3), EVENTO, ANA, DANI, '2026-12-07T12:00:00Z', 'Dani', null, null, '2026-12-07T12:30:00Z', 'synced');
    insertar.run(id(4), OTRO_EVENTO, ANA, DANI, '2026-12-07T13:00:00Z', 'Dani', null, null, null, 'synced');
    insertar.run(id(5), EVENTO, BETO, ANA, '2026-12-07T14:00:00Z', 'Ana', null, null, null, 'synced');

    const lista = await new LeadRepository(temp.database).contactosDelEvento(EVENTO, ANA);

    assert.deepEqual(
      lista.map((contacto) => [contacto.id, contacto.nombre, contacto.empresa, contacto.linkedinUrl, contacto.pendiente]),
      [
        [id(2), null, null, null, true],
        [id(1), 'Beto', 'Acme', 'https://linkedin.com/in/beto', false],
      ],
    );
    assert.deepEqual(await new LeadRepository(temp.database).contactosDelEvento(OTRO_EVENTO, BETO), []);
  } finally {
    temp.cleanup();
  }
});
