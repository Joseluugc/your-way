import assert from 'node:assert/strict';
import test from 'node:test';
import {
  CLAVE_VALORAR_EVENTO,
  avisoDesdePerfil,
  debeOfrecerValorarEvento,
  parsearAviso,
  serializarAviso,
} from '../src/domain/gamification/valoracionPendiente.ts';

// Spec 14b, US-14b.5: aviso «Valora [título]» tras la finalización del evento.

const perfil = (evento) => ({ id: 'u-ana', nombre: 'Ana', email: 'ana@ejemplo.com', rol: 'USER', evento });
const FERIA = { id: 'ev-1', titulo: 'Feria Tech', rol: 'ATTENDEE' };
const base = { previo: perfil(FERIA), nuevo: perfil(null), abandonoPropio: false, yaValorado: false };

test('[US-14b.5] al llegar la finalización se ofrece a un ATTENDEE, VIP o EXHIBITOR que no ha valorado', () => {
  for (const rol of ['ATTENDEE', 'VIP', 'EXHIBITOR']) {
    assert.equal(debeOfrecerValorarEvento({ ...base, previo: perfil({ ...FERIA, rol }) }), true);
  }
});

test('[US-14b.5] no se ofrece a quien lo abandonó por su cuenta ni a quien ya lo valoró', () => {
  assert.equal(debeOfrecerValorarEvento({ ...base, abandonoPropio: true }), false);
  assert.equal(debeOfrecerValorarEvento({ ...base, yaValorado: true }), false);
});

test('[US-14b.5] no se ofrece al STAFF, al ADMIN ni si no se ha perdido el evento', () => {
  assert.equal(debeOfrecerValorarEvento({ ...base, previo: perfil({ ...FERIA, rol: 'STAFF' }) }), false);
  const admin = { ...perfil(null), rol: 'ADMIN' };
  assert.equal(debeOfrecerValorarEvento({ ...base, previo: admin, nuevo: admin }), false);
  assert.equal(debeOfrecerValorarEvento({ ...base, previo: null }), false);
  assert.equal(debeOfrecerValorarEvento({ ...base, nuevo: perfil(FERIA) }), false);
  // Cambia a otro evento (p. ej. se une a otro): el previo sí se ha perdido.
  assert.equal(debeOfrecerValorarEvento({ ...base, nuevo: perfil({ ...FERIA, id: 'ev-2' }) }), true);
});

test('[US-14b.5] la clave guarda { eventoId, titulo, rol } y se lee de vuelta', () => {
  assert.equal(CLAVE_VALORAR_EVENTO, 'yourway:valorar-evento');
  const aviso = avisoDesdePerfil(base.previo);
  assert.deepEqual(aviso, { eventoId: 'ev-1', titulo: 'Feria Tech', rol: 'ATTENDEE' });
  assert.deepEqual(parsearAviso(serializarAviso(aviso)), aviso);
  assert.equal(avisoDesdePerfil(perfil(null)), null);
});

test('[US-14b.5] una clave ausente o mal formada no muestra aviso', () => {
  for (const texto of [
    null,
    '',
    'no es json',
    '42',
    JSON.stringify({ eventoId: 'ev-1', titulo: 'Feria' }),
    JSON.stringify({ eventoId: '', titulo: 'Feria', rol: 'VIP' }),
    JSON.stringify({ eventoId: 'ev-1', titulo: 'Feria', rol: 'STAFF' }),
  ]) {
    assert.equal(parsearAviso(texto), null, String(texto));
  }
});
