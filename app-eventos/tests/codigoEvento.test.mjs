import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import test from 'node:test';
import {
  ALFABETO_CODIGO,
  crearContenidoQr,
  esCodigoValido,
  generarCodigoEvento,
  generarCodigosEvento,
  leerContenidoQr,
  normalizarCodigo,
} from '../src/domain/eventos/codigoEvento.ts';

/** Fuente de bytes que devuelve los valores indicados, en orden. */
function bytesFijos(valores) {
  let posicion = 0;
  return (cantidad) => {
    const bytes = Uint8Array.from(valores.slice(posicion, posicion + cantidad));
    posicion += cantidad;
    return bytes;
  };
}

test('[US-09b.1] el alfabeto tiene 31 símbolos y ninguno ambiguo', () => {
  assert.equal(ALFABETO_CODIGO.length, 31);
  assert.equal(new Set(ALFABETO_CODIGO).size, 31);
  for (const ambiguo of ['0', 'O', '1', 'I', 'L']) {
    assert.equal(ALFABETO_CODIGO.includes(ambiguo), false, `contiene ${ambiguo}`);
  }
});

test('[US-09b.1] genera 6 caracteres del alfabeto con bytes aleatorios seguros', () => {
  for (let i = 0; i < 500; i++) {
    const codigo = generarCodigoEvento((cantidad) => randomBytes(cantidad));
    assert.equal(codigo.length, 6);
    assert.ok([...codigo].every((c) => ALFABETO_CODIGO.includes(c)), codigo);
    assert.equal(esCodigoValido(codigo), true);
  }
});

test('[US-09b.1] cada byte se reduce módulo 31', () => {
  assert.equal(generarCodigoEvento(bytesFijos([0, 1, 30, 31, 62, 247])), 'AB9AA9');
});

test('[US-09b.1] descarta los bytes ≥ 248 para no sesgar el código y pide más', () => {
  const pedidos = [];
  const fuente = bytesFijos([248, 0, 255, 1, 2, 3, 4, 250, 5]);
  const codigo = generarCodigoEvento((cantidad) => {
    pedidos.push(cantidad);
    return fuente(cantidad);
  });
  assert.equal(codigo, 'ABCDEF');
  assert.deepEqual(pedidos, [6, 2, 1]);
});

test('[US-09b.1] los dos códigos de un evento son distintos entre sí', () => {
  // Los 6 primeros bytes se repiten: el código de staff se vuelve a generar.
  const codigos = generarCodigosEvento(bytesFijos([0, 1, 2, 3, 4, 5, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]));
  assert.deepEqual(codigos, { codigo: 'ABCDEF', codigoStaff: 'GHJKMN' });

  for (let i = 0; i < 200; i++) {
    const { codigo, codigoStaff } = generarCodigosEvento((cantidad) => randomBytes(cantidad));
    assert.notEqual(codigo, codigoStaff);
  }
});

test('[US-09b.2] normaliza lo que escribe el usuario: sin espacios ni guiones y en mayúsculas', () => {
  assert.equal(normalizarCodigo(' ywdemo '), 'YWDEMO');
  assert.equal(normalizarCodigo('abc-234'), 'ABC234');
  assert.equal(normalizarCodigo('ab c\t2-3 4'), 'ABC234');
});

test('[US-09b.2] un código válido tiene 6 letras o números (sigue valiendo YWDEMO)', () => {
  assert.equal(esCodigoValido('YWDEMO'), true);
  assert.equal(esCodigoValido('ABC234'), true);
  assert.equal(esCodigoValido('ABC10O'), true);
  assert.equal(esCodigoValido('ABC23'), false);
  assert.equal(esCodigoValido('ABC2345'), false);
  assert.equal(esCodigoValido('ABC23!'), false);
  assert.equal(esCodigoValido('abc234'), false);
  assert.equal(esCodigoValido(''), false);
});

test('[US-09b.1] el QR contiene your-way://unirse?codigo=<código>', () => {
  assert.equal(crearContenidoQr('YWSTAF'), 'your-way://unirse?codigo=YWSTAF');
});

test('[US-09b.2] leer un QR de Your Way devuelve su código normalizado', () => {
  assert.equal(leerContenidoQr(crearContenidoQr('ABC234')), 'ABC234');
  assert.equal(leerContenidoQr('your-way://unirse?codigo=ywdemo\n'), 'YWDEMO');
});

test('[US-09b.2] un QR que no empieza por your-way://unirse?codigo= no es de Your Way', () => {
  assert.equal(leerContenidoQr('https://example.com/?codigo=YWDEMO'), null);
  assert.equal(leerContenidoQr('YWDEMO'), null);
  assert.equal(leerContenidoQr('your-way://unirse?rol=STAFF&codigo=YWDEMO'), null);
  assert.equal(leerContenidoQr(''), null);
});

test('[US-09b.2] un QR de Your Way con un código mal formado no pasa la validación', () => {
  const codigo = leerContenidoQr('your-way://unirse?codigo=YWDEMO&rol=STAFF');
  assert.notEqual(codigo, null);
  assert.equal(esCodigoValido(codigo), false);
});
