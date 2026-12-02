import assert from 'node:assert/strict';
import test from 'node:test';
import { generarUuidV4 } from '../src/domain/eventos/uuidV4.ts';

test('generarUuidV4 establece la versión 4 y los bits de variante RFC 4122', () => {
  assert.equal(
    generarUuidV4(() => new Uint8Array(16)),
    '00000000-0000-4000-8000-000000000000',
  );
  assert.match(
    generarUuidV4(() => new Uint8Array(16).fill(255)),
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
  );
});

test('generarUuidV4 falla explícitamente si el generador devuelve una longitud incorrecta', () => {
  assert.throws(() => generarUuidV4(() => new Uint8Array(15)), /exactamente 16 bytes/);
});
