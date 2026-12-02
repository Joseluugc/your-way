import assert from 'node:assert/strict';
import test from 'node:test';
import {
  MAX_AFORO_GLOBAL,
  MAX_MAPA_IMAGE_BYTES,
  validarAforoGlobal,
  validarImagenMapa,
} from '../src/domain/eventos/validarEventoMapa.ts';

test('valida aforo global como entero positivo dentro del rango permitido', () => {
  assert.equal(validarAforoGlobal('1'), null);
  assert.equal(validarAforoGlobal(1), null);
  assert.equal(validarAforoGlobal(String(MAX_AFORO_GLOBAL)), null);
  assert.equal(validarAforoGlobal(MAX_AFORO_GLOBAL), null);
});

test('rechaza valores de aforo vacíos, inválidos, fraccionarios o fuera de rango', () => {
  for (const value of ['', '   ', null, undefined]) {
    assert.equal(validarAforoGlobal(value), 'El aforo global es obligatorio.');
  }
  for (const value of ['abc', 'Infinity', 'NaN', '1e2', '1.5', 1.5, Number.NaN, Infinity]) {
    assert.equal(
      validarAforoGlobal(value),
      'El aforo global debe ser un número entero.',
      String(value),
    );
  }
  for (const value of ['0', '-1', 0, -1]) {
    assert.equal(validarAforoGlobal(value), 'El aforo global debe ser al menos 1.');
  }
  assert.equal(
    validarAforoGlobal('2147483648'),
    'El aforo global no puede superar 2.147.483.647.',
  );
  assert.equal(
    validarAforoGlobal(MAX_AFORO_GLOBAL + 1),
    'El aforo global no puede superar 2.147.483.647.',
  );
});

test('acepta los tres MIME permitidos y un tamaño de imagen de hasta 5 MiB', () => {
  for (const mimeType of ['image/jpeg', 'image/png', 'image/webp']) {
    assert.equal(validarImagenMapa({ mimeType, sizeBytes: MAX_MAPA_IMAGE_BYTES }), null);
  }
});

test('rechaza MIME desconocidos y tamaños inválidos o superiores a 5 MiB', () => {
  assert.equal(
    validarImagenMapa({ mimeType: 'image/heic', sizeBytes: 100 }),
    'El plano debe estar en formato JPEG, PNG o WebP.',
  );
  assert.equal(
    validarImagenMapa({ mimeType: 'image/png', sizeBytes: MAX_MAPA_IMAGE_BYTES + 1 }),
    'El plano no puede superar los 5 MB.',
  );
  assert.equal(
    validarImagenMapa({ mimeType: 'image/png', sizeBytes: undefined }),
    'No se pudo determinar el tamaño de la imagen del plano.',
  );
});
