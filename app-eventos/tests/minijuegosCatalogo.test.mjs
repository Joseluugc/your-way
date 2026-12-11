import assert from 'node:assert/strict';
import test from 'node:test';
import { CODIGOS_TECLA, MINIJUEGOS, esCodigoTecla, obtenerMinijuego } from '../src/domain/minijuegos/catalogo.ts';

test('el catálogo incluye los seis juegos de arcade-vault con ids únicos', () => {
  const ids = MINIJUEGOS.map((juego) => juego.id);
  assert.deepEqual([...ids].sort(), ['bloque-buster', 'caida', 'gloton', 'invasores', 'rocas', 'serpentina']);
  assert.equal(new Set(ids).size, ids.length);
});

test('cada juego tiene título, descripción y al menos un control', () => {
  for (const juego of MINIJUEGOS) {
    assert.ok(juego.titulo.trim().length > 0, juego.id);
    assert.ok(juego.descripcion.trim().length > 0, juego.id);
    assert.ok(juego.controles.length > 0, juego.id);
  }
});

test('los ids de control son únicos dentro de cada juego', () => {
  for (const juego of MINIJUEGOS) {
    const ids = juego.controles.map((control) => control.id);
    assert.equal(new Set(ids).size, ids.length, juego.id);
  }
});

test('todas las teclas de los controles pertenecen a CodigoTecla y tienen etiqueta accesible', () => {
  for (const juego of MINIJUEGOS) {
    for (const control of juego.controles) {
      assert.ok(esCodigoTecla(control.tecla), `${juego.id}/${control.id}`);
      assert.ok(control.accesibilidad.trim().length > 0, `${juego.id}/${control.id}`);
      assert.ok(['izquierda', 'derecha'].includes(control.zona), `${juego.id}/${control.id}`);
    }
  }
});

test('serpentina usa una cruceta de 4 direcciones', () => {
  const teclas = obtenerMinijuego('serpentina').controles.map((control) => control.tecla);
  assert.deepEqual([...teclas].sort(), ['ArrowDown', 'ArrowLeft', 'ArrowRight', 'ArrowUp']);
});

test('caída mapea mover, bajar, rotar y soltar a las teclas que espera el juego', () => {
  const teclaDe = (id) => obtenerMinijuego('caida').controles.find((control) => control.id === id)?.tecla;
  assert.equal(teclaDe('izquierda'), 'ArrowLeft');
  assert.equal(teclaDe('derecha'), 'ArrowRight');
  assert.equal(teclaDe('abajo'), 'ArrowDown');
  assert.equal(teclaDe('rotar'), 'ArrowUp');
  assert.equal(teclaDe('soltar'), 'Space');
});

test('obtenerMinijuego devuelve null con un id desconocido', () => {
  assert.equal(obtenerMinijuego('ranaria'), null);
  assert.equal(obtenerMinijuego(''), null);
  assert.equal(obtenerMinijuego('serpentina')?.id, 'serpentina');
});

test('esCodigoTecla solo acepta las teclas del catálogo', () => {
  for (const code of CODIGOS_TECLA) assert.ok(esCodigoTecla(code));
  assert.equal(esCodigoTecla('KeyX'), false);
  assert.equal(esCodigoTecla(42), false);
});

test('los juegos nuevos tienen los controles que usan', () => {
  const teclas = (id) => obtenerMinijuego(id).controles.map((control) => control.tecla).sort();
  assert.deepEqual(teclas('bloque-buster'), ['ArrowLeft', 'ArrowRight', 'Space']);
  assert.deepEqual(teclas('gloton'), ['ArrowDown', 'ArrowLeft', 'ArrowRight', 'ArrowUp']);
  assert.deepEqual(teclas('invasores'), ['ArrowLeft', 'ArrowRight', 'Space']);
  assert.deepEqual(teclas('rocas'), ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'Space']);
});
