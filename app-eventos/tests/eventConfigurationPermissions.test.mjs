import assert from 'node:assert/strict';
import test from 'node:test';
import { puedeEditarConfiguracionEvento } from '../src/domain/eventos/permisosEvento.ts';

const evento = {
  id: 'evento-1',
  organizador_id: 'admin-1',
  deleted_at: null,
  finalizado_at: null,
};

test('only the active ADMIN organizer can edit map and capacity settings', () => {
  assert.equal(
    puedeEditarConfiguracionEvento({ id: 'admin-1', rol: 'ADMIN' }, evento),
    true,
  );
  for (const perfil of [
    { id: 'staff-1', rol: 'USER', evento: { id: evento.id, rol: 'STAFF' } },
    { id: 'attendee-1', rol: 'USER', evento: { id: evento.id, rol: 'ATTENDEE' } },
    { id: 'vip-1', rol: 'USER', evento: { id: evento.id, rol: 'VIP' } },
    { id: 'exhibitor-1', rol: 'USER', evento: { id: evento.id, rol: 'EXHIBITOR' } },
    { id: 'other-admin', rol: 'ADMIN' },
    null,
  ]) {
    assert.equal(puedeEditarConfiguracionEvento(perfil, evento), false);
  }
});

test('finalized and logically deleted events are read-only', () => {
  const organizer = { id: 'admin-1', rol: 'ADMIN' };
  assert.equal(
    puedeEditarConfiguracionEvento(organizer, { ...evento, finalizado_at: '2026-12-01T10:00:00Z' }),
    false,
  );
  assert.equal(
    puedeEditarConfiguracionEvento(organizer, { ...evento, deleted_at: '2026-12-01T10:00:00Z' }),
    false,
  );
});
