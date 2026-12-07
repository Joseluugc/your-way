import assert from 'node:assert/strict';
import test from 'node:test';
import {
  esTelefonoValido,
  limpiarDatosPerfil,
  nombreCompleto,
  normalizarTelefono,
  validarDatosPerfil,
} from '../src/domain/auth/perfilUsuario.ts';
import { filtrarMiembros } from '../src/domain/eventos/membresia.ts';

const VALIDOS = { nombre: 'Ana', apellidos: 'Gómez Ruiz', telefono: '+34 600 12 34 56' };

test('perfil: datos válidos y teléfono normalizado', () => {
  assert.equal(validarDatosPerfil(VALIDOS), null);
  assert.deepEqual(limpiarDatosPerfil({ nombre: ' Ana ', apellidos: ' Gómez ', telefono: '(600) 12-34.56' }), {
    nombre: 'Ana',
    apellidos: 'Gómez',
    telefono: '600123456',
  });
  assert.equal(normalizarTelefono('+34 600-12.34.56'), '+34600123456');
});

test('perfil: el teléfono tiene de 9 a 15 cifras y «+» solo al principio', () => {
  assert.equal(esTelefonoValido('600123456'), true);
  assert.equal(esTelefonoValido('+3460012345678901'), false);
  assert.equal(esTelefonoValido('+34600123456789'), true);
  assert.equal(esTelefonoValido('60012345'), false);
  assert.equal(esTelefonoValido('600+123456'), false);
  assert.equal(esTelefonoValido('600abc456'), false);
});

test('perfil: nombre, apellidos y teléfono son obligatorios', () => {
  assert.equal(validarDatosPerfil({ ...VALIDOS, nombre: '  ' }), 'Escribe tu nombre');
  assert.equal(validarDatosPerfil({ ...VALIDOS, apellidos: '' }), 'Escribe tus apellidos');
  assert.equal(validarDatosPerfil({ ...VALIDOS, telefono: '' }), 'Escribe un teléfono válido, de 9 a 15 cifras');
  assert.match(validarDatosPerfil({ ...VALIDOS, nombre: 'a'.repeat(61) }), /60 caracteres/);
  assert.match(validarDatosPerfil({ ...VALIDOS, apellidos: 'a'.repeat(81) }), /80 caracteres/);
});

test('perfil: nombre completo sin espacios de más', () => {
  assert.equal(nombreCompleto(' Ana ', ' Gómez '), 'Ana Gómez');
  assert.equal(nombreCompleto('Ana', null), 'Ana');
  assert.equal(nombreCompleto(null, '  '), null);
});

test('miembros: busca por nombre, apellidos o correo sin distinguir mayúsculas ni tildes', () => {
  const miembros = [
    { userId: '1', nombre: 'José Pérez', rol: 'ATTENDEE', email: 'jose@uco.es' },
    { userId: '2', nombre: 'Lucía Martín', rol: 'STAFF', email: 'lucia@uco.es' },
    { userId: '3', nombre: 'Ana Gómez', rol: 'VIP' },
  ];
  assert.deepEqual(filtrarMiembros(miembros, '').map((m) => m.userId), ['1', '2', '3']);
  assert.deepEqual(filtrarMiembros(miembros, 'jose').map((m) => m.userId), ['1']);
  assert.deepEqual(filtrarMiembros(miembros, 'MARTIN').map((m) => m.userId), ['2']);
  assert.deepEqual(filtrarMiembros(miembros, 'lucia@').map((m) => m.userId), ['2']);
  assert.deepEqual(filtrarMiembros(miembros, ' ana  gómez ').map((m) => m.userId), ['3']);
  assert.deepEqual(filtrarMiembros(miembros, 'pérez lucía'), []);
});
