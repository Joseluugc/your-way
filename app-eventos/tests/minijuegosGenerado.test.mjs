import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { JUEGOS, RUTA_MODULO, generarModulo } from '../scripts/build-minijuegos.mjs';
import { MINIJUEGOS } from '../src/domain/minijuegos/catalogo.ts';

test('el módulo generado está al día con la fuente de los minijuegos', async () => {
  // Con core.autocrlf=true, Git puede dejar el fichero con CRLF en Windows.
  const commiteado = (await readFile(RUTA_MODULO, 'utf8')).replace(/\r\n/g, '\n');
  assert.equal(commiteado, await generarModulo(), 'Ejecuta `npm run minijuegos:build` y commitea el resultado.');
});

test('el script empaqueta exactamente los juegos del catálogo', () => {
  assert.deepEqual([...JUEGOS].sort(), MINIJUEGOS.map((juego) => juego.id).sort());
});

test('cada HTML generado es autónomo: no carga scripts, estilos ni recursos externos', async () => {
  const modulo = await generarModulo();
  assert.doesNotMatch(modulo, /<script[^>]+src=/i);
  assert.doesNotMatch(modulo, /<link[^>]+href=/i);
  assert.doesNotMatch(modulo, /https?:\/\//i);
});
