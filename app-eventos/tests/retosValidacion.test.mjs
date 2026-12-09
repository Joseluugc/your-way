import assert from 'node:assert/strict';
import test from 'node:test';
import {
  MAX_INTENTOS_POR_TIPO,
  RetoError,
  assertPuedeEditarReto,
  puedeEditarReto,
  validarReto,
} from '../src/domain/retos/reto.ts';

const pregunta = (extra = {}) => ({
  enunciado: '¿De qué color es el cielo?',
  opciones: ['Azul', 'Verde', 'Rojo'],
  correcta: 0,
  ...extra,
});

const cuestionario = (extra = {}) => ({
  id: 'reto-1',
  standId: 'stand-1',
  tipo: 'CUESTIONARIO',
  preguntas: [pregunta()],
  aciertosMinimos: 1,
  segundosPorPregunta: null,
  ...extra,
});

const minijuego = (extra = {}) => ({
  id: 'reto-2',
  standId: 'stand-1',
  tipo: 'MINIJUEGO',
  minijuegoId: 'serpentina',
  puntuacionMinima: 50,
  limiteSegundos: null,
  ...extra,
});

function rechaza(reto, code) {
  assert.throws(
    () => validarReto(reto),
    (error) => error instanceof RetoError && error.code === code,
    code,
  );
}

test('[US-17.2] el quiz tiene 1 intento y el juego 3', () => {
  assert.deepEqual({ ...MAX_INTENTOS_POR_TIPO }, { CUESTIONARIO: 1, MINIJUEGO: 3 });
});

test('acepta un cuestionario y un minijuego válidos [US-13.2]', () => {
  assert.doesNotThrow(() => validarReto(cuestionario()));
  assert.doesNotThrow(() => validarReto(cuestionario({ segundosPorPregunta: 5 })));
  assert.doesNotThrow(() => validarReto(cuestionario({ segundosPorPregunta: 120 })));
  assert.doesNotThrow(() =>
    validarReto(cuestionario({ preguntas: Array.from({ length: 10 }, () => pregunta()), aciertosMinimos: 10 })),
  );
  assert.doesNotThrow(() => validarReto(minijuego()));
  assert.doesNotThrow(() => validarReto(minijuego({ minijuegoId: 'caida', limiteSegundos: 10 })));
  assert.doesNotThrow(() => validarReto(minijuego({ limiteSegundos: 600 })));
});

test('el cuestionario necesita de 1 a 10 preguntas [US-13.2]', () => {
  rechaza(cuestionario({ preguntas: [] }), 'SIN_PREGUNTAS');
  rechaza(
    cuestionario({ preguntas: Array.from({ length: 11 }, () => pregunta()), aciertosMinimos: 1 }),
    'DEMASIADAS_PREGUNTAS',
  );
});

test('el enunciado tiene de 1 a 200 caracteres tras recortar [US-13.2]', () => {
  rechaza(cuestionario({ preguntas: [pregunta({ enunciado: '   ' })] }), 'ENUNCIADO_INVALIDO');
  rechaza(cuestionario({ preguntas: [pregunta({ enunciado: 'a'.repeat(201) })] }), 'ENUNCIADO_INVALIDO');
  assert.doesNotThrow(() => validarReto(cuestionario({ preguntas: [pregunta({ enunciado: 'á'.repeat(200) })] })));
});

test('cada pregunta tiene de 2 a 4 opciones distintas de 1 a 100 caracteres [US-13.2]', () => {
  rechaza(cuestionario({ preguntas: [pregunta({ opciones: ['Sí'] })] }), 'OPCIONES_INVALIDAS');
  rechaza(cuestionario({ preguntas: [pregunta({ opciones: ['a', 'b', 'c', 'd', 'e'] })] }), 'OPCIONES_INVALIDAS');
  rechaza(cuestionario({ preguntas: [pregunta({ opciones: ['Azul', ' '] })] }), 'OPCIONES_INVALIDAS');
  rechaza(cuestionario({ preguntas: [pregunta({ opciones: ['Azul', 'x'.repeat(101)] })] }), 'OPCIONES_INVALIDAS');
  rechaza(cuestionario({ preguntas: [pregunta({ opciones: ['Azul', ' azul '] })] }), 'OPCIONES_INVALIDAS');
  assert.doesNotThrow(() => validarReto(cuestionario({ preguntas: [pregunta({ opciones: ['Sí', 'No'] })] })));
});

test('cada pregunta tiene una sola correcta dentro de sus opciones [US-13.2]', () => {
  rechaza(cuestionario({ preguntas: [pregunta({ correcta: 3 })] }), 'CORRECTA_INVALIDA');
  rechaza(cuestionario({ preguntas: [pregunta({ correcta: -1 })] }), 'CORRECTA_INVALIDA');
  rechaza(cuestionario({ preguntas: [pregunta({ correcta: 0.5 })] }), 'CORRECTA_INVALIDA');
});

test('los aciertos mínimos van de 1 al número de preguntas [US-13.2]', () => {
  rechaza(cuestionario({ aciertosMinimos: 0 }), 'ACIERTOS_MINIMOS_INVALIDOS');
  rechaza(cuestionario({ aciertosMinimos: 2 }), 'ACIERTOS_MINIMOS_INVALIDOS');
  rechaza(cuestionario({ aciertosMinimos: 1.5 }), 'ACIERTOS_MINIMOS_INVALIDOS');
});

test('el tiempo por pregunta es un entero de 5 a 120 s [US-13.2]', () => {
  rechaza(cuestionario({ segundosPorPregunta: 4 }), 'SEGUNDOS_INVALIDOS');
  rechaza(cuestionario({ segundosPorPregunta: 121 }), 'SEGUNDOS_INVALIDOS');
  rechaza(cuestionario({ segundosPorPregunta: 10.5 }), 'SEGUNDOS_INVALIDOS');
});

test('el minijuego debe existir en el catálogo [US-13.2]', () => {
  rechaza(minijuego({ minijuegoId: 'tetris' }), 'MINIJUEGO_DESCONOCIDO');
  rechaza(minijuego({ minijuegoId: '' }), 'MINIJUEGO_DESCONOCIDO');
});

test('la puntuación mínima es un entero mayor que 0 [US-13.2]', () => {
  rechaza(minijuego({ puntuacionMinima: 0 }), 'PUNTUACION_INVALIDA');
  rechaza(minijuego({ puntuacionMinima: -5 }), 'PUNTUACION_INVALIDA');
  rechaza(minijuego({ puntuacionMinima: 2.5 }), 'PUNTUACION_INVALIDA');
  rechaza(minijuego({ puntuacionMinima: Number.NaN }), 'PUNTUACION_INVALIDA');
  rechaza(minijuego({ puntuacionMinima: 2_147_483_648 }), 'PUNTUACION_INVALIDA');
});

test('el límite del minijuego es un entero de 10 a 600 s [US-13.2]', () => {
  rechaza(minijuego({ limiteSegundos: 9 }), 'LIMITE_INVALIDO');
  rechaza(minijuego({ limiteSegundos: 601 }), 'LIMITE_INVALIDO');
  rechaza(minijuego({ limiteSegundos: 30.5 }), 'LIMITE_INVALIDO');
});

test('cada código de RetoError tiene un mensaje en español [US-13.2]', () => {
  const error = new RetoError('NO_AUTORIZADO');
  assert.equal(error.code, 'NO_AUTORIZADO');
  assert.match(error.message, /No puedes editar/);
});

const stand = (extra = {}) => ({
  id: 'stand-1',
  name: 'Stand',
  owner_id: 'expositor-1',
  map_x: 10,
  map_y: 10,
  evento_id: 'evento-1',
  zone_id: null,
  deleted_at: null,
  sync_status: 'SYNCED',
  ...extra,
});

const perfil = (id, rol, eventoId = 'evento-1') => ({
  id,
  nombre: id,
  email: `${id}@ejemplo.com`,
  rol: 'USER',
  evento: { id: eventoId, titulo: 'Evento', rol },
});

test('editan el reto el ADMIN, el STAFF del evento y el EXHIBITOR dueño del stand [US-13.2]', () => {
  const admin = { id: 'admin', nombre: 'Admin', email: 'a@ejemplo.com', rol: 'ADMIN', evento: null };
  assert.equal(puedeEditarReto(admin, stand()), true);
  assert.equal(puedeEditarReto(perfil('staff', 'STAFF'), stand()), true);
  assert.equal(puedeEditarReto(perfil('expositor-1', 'EXHIBITOR'), stand()), true);
});

test('no editan el reto el EXHIBITOR de otro stand, el ATTENDEE ni otro evento [US-13.2]', () => {
  assert.equal(puedeEditarReto(null, stand()), false);
  assert.equal(puedeEditarReto(perfil('expositor-2', 'EXHIBITOR'), stand()), false);
  assert.equal(puedeEditarReto(perfil('expositor-1', 'EXHIBITOR'), stand({ owner_id: null })), false);
  assert.equal(puedeEditarReto(perfil('asistente', 'ATTENDEE'), stand()), false);
  assert.equal(puedeEditarReto(perfil('vip', 'VIP'), stand()), false);
  assert.equal(puedeEditarReto(perfil('staff', 'STAFF', 'evento-2'), stand()), false);
  assert.equal(puedeEditarReto({ ...perfil('usuario', 'ATTENDEE'), evento: null }, stand()), false);
  assert.equal(puedeEditarReto(perfil('staff', 'STAFF'), stand({ deleted_at: '2026-12-04T10:00:00Z' })), false);
  assert.throws(
    () => assertPuedeEditarReto(perfil('asistente', 'ATTENDEE'), stand()),
    (error) => error instanceof RetoError && error.code === 'NO_AUTORIZADO',
  );
});
