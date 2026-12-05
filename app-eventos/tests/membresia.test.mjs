import assert from 'node:assert/strict';
import test from 'node:test';
import {
  AVISO_EVENTO_ACTIVO,
  eventoActivoDe,
  eventosDelPerfil,
  eventosGestionados,
  puedeCrearEvento,
} from '../src/domain/eventos/eventoActivo.ts';
import {
  MENSAJE_EVENTO_EN_PREPARACION,
  MENSAJE_CODIGO_INVALIDO,
  MENSAJE_EVENTO_AFORO_COMPLETO,
  MENSAJE_QR_AJENO,
  MENSAJE_SIN_RED_UNIRSE,
  mensajeResultadoUnion,
  parsearResultadoAbrirEvento,
  parsearResultadoUnion,
} from '../src/domain/eventos/membresia.ts';

const TITULO = 'Presentación Your Way';
const unido = (rol) => ({ resultado: 'unido', eventoId: 'e1', titulo: TITULO, rol });

test('[US-09b.2] unirse como asistente, VIP o expositor muestra el título del evento', () => {
  for (const rol of ['ATTENDEE', 'VIP', 'EXHIBITOR']) {
    assert.equal(mensajeResultadoUnion(unido(rol)), 'Te has unido a «Presentación Your Way»');
  }
});

test('[US-09b.2] unirse como staff lo indica en el mensaje', () => {
  assert.equal(
    mensajeResultadoUnion(unido('STAFF')),
    'Te has unido a «Presentación Your Way» como staff',
  );
});

test('[US-09b.2] cada resultado de la unión tiene su mensaje', () => {
  assert.equal(
    mensajeResultadoUnion({ resultado: 'ya_miembro', eventoId: 'e1', titulo: TITULO, rol: 'ATTENDEE' }),
    'Ya eres miembro de «Presentación Your Way»',
  );
  assert.equal(
    mensajeResultadoUnion({ resultado: 'en_otro_evento' }),
    'Ya perteneces a otro evento. Abandónalo para unirte a este',
  );
  assert.equal(
    mensajeResultadoUnion({ resultado: 'es_admin' }),
    'Los administradores no se unen a eventos',
  );
  assert.equal(mensajeResultadoUnion({ resultado: 'finalizado' }), 'Este evento ha finalizado');
  assert.equal(mensajeResultadoUnion({ resultado: 'en_preparacion' }), 'El evento aún se está preparando');
  assert.equal(MENSAJE_EVENTO_EN_PREPARACION, 'El evento aún se está preparando');
  assert.equal(
    mensajeResultadoUnion({ resultado: 'no_existe' }),
    'No existe ningún evento con ese código',
  );
  assert.equal(
    mensajeResultadoUnion({
      resultado: 'aforo_completo',
      codigo: 'EVENTO_AFORO_COMPLETO',
    }),
    'Este evento ha alcanzado su aforo máximo y no admite nuevas incorporaciones',
  );
  assert.equal(
    MENSAJE_EVENTO_AFORO_COMPLETO,
    'Este evento ha alcanzado su aforo máximo y no admite nuevas incorporaciones',
  );
});

test('[US-09b.2] mensajes previos a llamar a Supabase', () => {
  assert.equal(MENSAJE_CODIGO_INVALIDO, 'El código tiene 6 letras o números');
  assert.equal(MENSAJE_QR_AJENO, 'Este QR no es de un evento de Your Way');
  assert.equal(MENSAJE_SIN_RED_UNIRSE, 'Necesitas conexión para unirte a un evento');
});

test('[US-09b.1] un ADMIN sin eventos, o con todos finalizados o borrados, puede crear uno', () => {
  assert.equal(puedeCrearEvento([]), true);
  assert.equal(
    puedeCrearEvento([
      { finalizado_at: '2026-11-30T10:00:00.000Z' },
      { finalizado_at: null, deleted_at: '2026-11-29T10:00:00.000Z' },
    ]),
    true,
  );
});

test('[US-09b.1] [US-09b.4] con un evento activo no puede crear otro', () => {
  assert.equal(
    puedeCrearEvento([{ finalizado_at: '2026-11-30T10:00:00.000Z' }, { finalizado_at: null }]),
    false,
  );
  assert.equal(puedeCrearEvento([{ finalizado_at: null, deleted_at: null }]), false);
  assert.equal(AVISO_EVENTO_ACTIVO, 'Finaliza tu evento actual antes de crear otro');
});

test('[US-09b.1] el evento activo de un ADMIN es el suyo sin finalizar ni borrar', () => {
  const irene = 'd1000000-0000-4000-8000-000000000011';
  const eventos = [
    { id: 'finalizado', organizador_id: irene, finalizado_at: '2026-11-30T10:00:00.000Z', deleted_at: null },
    { id: 'borrado', organizador_id: irene, finalizado_at: null, deleted_at: '2026-11-30T10:00:00.000Z' },
    { id: 'ajeno', organizador_id: 'otro', finalizado_at: null, deleted_at: null },
    { id: 'activo', organizador_id: irene, finalizado_at: null, deleted_at: null },
  ];
  assert.equal(eventoActivoDe(eventos, irene)?.id, 'activo');
  assert.equal(eventoActivoDe(eventos.slice(0, 3), irene), null);
});

test('[US-09b.2] lee la respuesta de unirse_a_evento', () => {
  assert.deepEqual(
    parsearResultadoUnion({ resultado: 'unido', evento_id: 'e1', titulo: TITULO, rol: 'STAFF' }),
    { resultado: 'unido', eventoId: 'e1', titulo: TITULO, rol: 'STAFF' },
  );
  assert.deepEqual(
    parsearResultadoUnion({ resultado: 'ya_miembro', evento_id: 'e1', titulo: TITULO, rol: 'VIP' }),
    { resultado: 'ya_miembro', eventoId: 'e1', titulo: TITULO, rol: 'VIP' },
  );
  for (const resultado of ['no_existe', 'finalizado', 'en_otro_evento', 'es_admin', 'en_preparacion']) {
    assert.deepEqual(parsearResultadoUnion({ resultado }), { resultado });
  }
  assert.deepEqual(parsearResultadoUnion({
    resultado: 'aforo_completo',
    codigo: 'EVENTO_AFORO_COMPLETO',
  }), { resultado: 'aforo_completo', codigo: 'EVENTO_AFORO_COMPLETO' });
});

test('[US-12.1] lee la respuesta de abrir_evento y rechaza respuestas mal formadas', () => {
  assert.deepEqual(
    parsearResultadoAbrirEvento({ resultado: 'abierto', abierto_at: '2026-12-03T10:00:00.000Z' }),
    { resultado: 'abierto', abiertoAt: '2026-12-03T10:00:00.000Z' },
  );
  assert.deepEqual(
    parsearResultadoAbrirEvento({ resultado: 'ya_abierto', abierto_at: '2026-12-03T10:00:00.000Z' }),
    { resultado: 'ya_abierto', abiertoAt: '2026-12-03T10:00:00.000Z' },
  );
  assert.deepEqual(parsearResultadoAbrirEvento({ resultado: 'no_autorizado' }), {
    resultado: 'no_autorizado',
  });
  assert.throws(() => parsearResultadoAbrirEvento({ resultado: 'abierto' }), /forma esperada/);
});

test('[US-09b.2] una respuesta de unirse_a_evento mal formada es un error', () => {
  for (const valor of [
    null,
    'unido',
    { resultado: 'otro' },
    { resultado: 'unido', evento_id: 'e1', titulo: TITULO },
    { resultado: 'unido', evento_id: 'e1', titulo: TITULO, rol: 'ADMIN' },
    { resultado: 'aforo_completo' },
    { resultado: 'aforo_completo', codigo: 'OTHER_ERROR' },
  ]) {
    assert.throws(() => parsearResultadoUnion(valor), /forma esperada/);
  }
});

test('[US-01.3] «Eventos programados» solo lista los eventos que gestiona el perfil', () => {
  const irene = 'd1000000-0000-4000-8000-000000000011';
  const eventos = [
    { id: 'demo', organizador_id: 'elena', finalizado_at: null, deleted_at: null },
    { id: 'viejo', organizador_id: irene, finalizado_at: '2026-11-29T10:00:00.000Z', deleted_at: null },
    { id: 'borrado', organizador_id: irene, finalizado_at: null, deleted_at: '2026-12-02T10:00:00.000Z' },
    { id: 'feria', organizador_id: irene, finalizado_at: null, deleted_at: null },
  ];
  const base = { id: 'u', nombre: 'U', email: 'u@t.com' };

  // ADMIN: los suyos (también los finalizados), nunca los de otra organizadora ni los borrados.
  assert.deepEqual(
    eventosGestionados(eventos, { ...base, id: irene, rol: 'ADMIN', evento: null }).map((e) => e.id),
    ['viejo', 'feria'],
  );
  // STAFF: solo su evento.
  assert.deepEqual(
    eventosGestionados(eventos, { ...base, rol: 'USER', evento: { id: 'demo', titulo: 'Demo', rol: 'STAFF' } }).map(
      (e) => e.id,
    ),
    ['demo'],
  );
  assert.deepEqual(eventosGestionados(eventos, null), []);
});

test('[US-09b.2] el mapa solo ofrece el evento del perfil, o el activo del ADMIN', () => {
  const irene = 'd1000000-0000-4000-8000-000000000011';
  const eventos = [
    { id: 'demo', organizador_id: 'elena', finalizado_at: null, deleted_at: null },
    { id: 'viejo', organizador_id: irene, finalizado_at: '2026-11-29T10:00:00.000Z', deleted_at: null },
    { id: 'feria', organizador_id: irene, finalizado_at: null, deleted_at: null },
  ];
  const base = { id: 'u', nombre: 'U', email: 'u@t.com' };

  assert.deepEqual(
    eventosDelPerfil(eventos, { ...base, rol: 'USER', evento: { id: 'demo', titulo: 'Demo', rol: 'VIP' } }).map((e) => e.id),
    ['demo'],
  );
  assert.deepEqual(eventosDelPerfil(eventos, { ...base, id: irene, rol: 'ADMIN', evento: null }).map((e) => e.id), ['feria']);
  assert.deepEqual(eventosDelPerfil(eventos, { ...base, rol: 'USER', evento: null }), []);
  assert.deepEqual(eventosDelPerfil(eventos, null), []);
  // Recién unido: su evento aún no se ha descargado.
  assert.deepEqual(
    eventosDelPerfil(eventos, { ...base, rol: 'USER', evento: { id: 'otro', titulo: 'Otro', rol: 'ATTENDEE' } }),
    [],
  );
});
