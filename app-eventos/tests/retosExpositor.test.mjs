import assert from 'node:assert/strict';
import test from 'node:test';
import { expositoresDelEvento, resumenReto, standsDelExpositor } from '../src/domain/retos/expositor.ts';

const miembro = (userId, nombre, rol) => ({ userId, nombre, rol });

test('[US-13.1] el selector solo ofrece los EXHIBITOR del evento, por nombre', () => {
  const miembros = [
    miembro('u1', 'Zoe', 'EXHIBITOR'),
    miembro('u2', 'Ana', 'ATTENDEE'),
    miembro('u3', 'Álvaro', 'EXHIBITOR'),
    miembro('u4', 'Diego', 'STAFF'),
  ];
  assert.deepEqual(
    expositoresDelEvento(miembros).map((m) => m.userId),
    ['u3', 'u1'],
  );
  assert.deepEqual(expositoresDelEvento([]), []);
});

const stand = (id, name, owner_id, deleted_at = null) => ({
  id,
  name,
  owner_id,
  map_x: 0,
  map_y: 0,
  evento_id: 'ev',
  zone_id: null,
  deleted_at,
  sync_status: 'SYNCED',
});

test('[US-13.1] «Mi stand» lista los stands activos del expositor', () => {
  const stands = [
    stand('s1', 'Robótica', 'carlos'),
    stand('s2', 'Arte', 'carlos'),
    stand('s3', 'Libros', 'otro'),
    stand('s4', 'Borrado', 'carlos', '2026-12-04T10:00:00.000Z'),
    stand('s5', 'Libre', null),
  ];
  assert.deepEqual(standsDelExpositor(stands, 'carlos').map((s) => s.id), ['s2', 's1']);
  assert.deepEqual(standsDelExpositor(stands, 'nadie'), []);
});

test('[US-13.2] resumen del reto de un stand', () => {
  assert.equal(resumenReto(null), 'Sin reto');
  const pregunta = { enunciado: 'P', opciones: ['a', 'b'], correcta: 0 };
  assert.equal(
    resumenReto({ id: 'r', standId: 's', tipo: 'CUESTIONARIO', preguntas: [pregunta], aciertosMinimos: 1, segundosPorPregunta: null }),
    'Cuestionario: 1 pregunta · mínimo 1 acierto',
  );
  assert.equal(
    resumenReto({ id: 'r', standId: 's', tipo: 'CUESTIONARIO', preguntas: [pregunta, pregunta, pregunta], aciertosMinimos: 2, segundosPorPregunta: 20 }),
    'Cuestionario: 3 preguntas · mínimo 2 aciertos · 20 s por pregunta',
  );
  assert.equal(
    resumenReto({ id: 'r', standId: 's', tipo: 'MINIJUEGO', minijuegoId: 'serpentina', puntuacionMinima: 50, limiteSegundos: 60 }),
    'Minijuego: Serpentina · mínimo 50 puntos · 60 s',
  );
  assert.equal(
    resumenReto({ id: 'r', standId: 's', tipo: 'MINIJUEGO', minijuegoId: 'tetris', puntuacionMinima: 5, limiteSegundos: null }),
    'Minijuego: Juego no disponible · mínimo 5 puntos',
  );
});
