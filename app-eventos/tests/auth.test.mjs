import assert from 'node:assert/strict';
import test from 'node:test';
import { AuthError } from '../src/domain/auth/authTypes.ts';
import { validarCredenciales } from '../src/domain/auth/credenciales.ts';
import { pestanasPorPerfil, puedeEditarEvento } from '../src/domain/auth/roles.ts';
import {
  decidirTrasFalloRefresco,
  mensajeErrorAuth,
  parsearPerfil,
  serializarPerfil,
} from '../src/domain/auth/sesion.ts';

const ELENA = {
  id: 'd1000000-0000-4000-8000-000000000008',
  nombre: 'Elena Navarro',
  email: 'elena.navarro@yourway.demo',
  rol: 'ADMIN',
  evento: null,
};

const DEMO = { id: '00000000-0000-4000-8000-000000000001', titulo: 'Presentación Your Way' };

const NORA = {
  id: 'd1000000-0000-4000-8000-000000000013',
  nombre: 'Nora Sánchez',
  email: 'nora.sanchez@yourway.demo',
  rol: 'USER',
  evento: null,
};

const conEvento = (rol) => ({ ...NORA, evento: { ...DEMO, rol } });

test('[US-08.1] acepta email válido y contraseña de al menos 6 caracteres', () => {
  assert.equal(validarCredenciales({ email: 'ana@yourway.demo', password: '123456' }), null);
  assert.equal(
    validarCredenciales({ email: ' ana@yourway.demo ', password: 'secreta', nombre: 'Ana' }),
    null,
  );
});

test('[US-08.1] rechaza email mal formado, contraseña corta y nombre vacío en el registro', () => {
  assert.equal(validarCredenciales({ email: 'ana', password: '123456' }), 'Escribe un email válido');
  assert.equal(
    validarCredenciales({ email: 'ana@yourway.demo', password: '12345' }),
    'La contraseña debe tener al menos 6 caracteres',
  );
  assert.equal(
    validarCredenciales({ email: 'ana@yourway.demo', password: '123456', nombre: '   ' }),
    'Escribe tu nombre',
  );
});

test('[US-08.1] los errores de autenticación muestran los textos acordados', () => {
  assert.equal(mensajeErrorAuth('credenciales-invalidas'), 'Email o contraseña incorrectos');
  assert.equal(mensajeErrorAuth('email-registrado'), 'Ese email ya está registrado');
  assert.equal(mensajeErrorAuth('sin-red'), 'Necesitas conexión para iniciar sesión');
  assert.equal(mensajeErrorAuth('sesion-invalida'), 'Tu sesión ha caducado');
  assert.equal(new AuthError('sin-red').tipo, 'sin-red');
});

test('[US-08.2] un fallo de red mantiene la sesión; una sesión inválida la cierra', () => {
  assert.equal(decidirTrasFalloRefresco('sin-red'), 'mantener');
  assert.equal(decidirTrasFalloRefresco('desconocido'), 'mantener');
  assert.equal(decidirTrasFalloRefresco('sesion-invalida'), 'cerrar');
});

test('[US-08.2] [US-09b.2] el perfil guardado se recupera tal cual, con o sin evento', () => {
  assert.deepEqual(parsearPerfil(serializarPerfil(ELENA)), ELENA);
  assert.deepEqual(parsearPerfil(serializarPerfil(NORA)), NORA);
  assert.deepEqual(parsearPerfil(serializarPerfil(conEvento('VIP'))), conEvento('VIP'));
});

test('[US-08.2] un perfil guardado ausente, corrupto o con rol desconocido se ignora', () => {
  assert.equal(parsearPerfil(null), null);
  assert.equal(parsearPerfil(''), null);
  assert.equal(parsearPerfil('{no es json'), null);
  assert.equal(parsearPerfil('null'), null);
  assert.equal(parsearPerfil(JSON.stringify({ ...ELENA, rol: 'ORGANIZER' })), null);
  assert.equal(parsearPerfil(JSON.stringify({ ...ELENA, id: '' })), null);
});

test('[US-09b.2] un perfil anterior a la Spec 09b o con un evento mal formado se ignora', () => {
  const { evento: _evento, ...sinEvento } = ELENA;
  assert.equal(parsearPerfil(JSON.stringify({ ...sinEvento, rol: 'STAFF' })), null);
  assert.equal(parsearPerfil(JSON.stringify(sinEvento)), null);
  assert.equal(parsearPerfil(JSON.stringify({ ...NORA, evento: { ...DEMO, rol: 'ADMIN' } })), null);
  assert.equal(parsearPerfil(JSON.stringify({ ...NORA, evento: { ...DEMO, id: '', rol: 'VIP' } })), null);
  assert.equal(parsearPerfil(JSON.stringify({ ...NORA, evento: 'YWDEMO' })), null);
});

test('[US-09b.1] un ADMIN ve Resumen, Mapa, Puertas, Miembros y Perfil (sin Contactos: no es miembro)', () => {
  assert.deepEqual(pestanasPorPerfil(ELENA), ['index', 'mapa', 'puertas', 'miembros', 'perfil']);
});

test('[US-09b.2][US-15.4] el STAFF del evento ve Resumen, Mapa, Puertas, Contactos y Perfil (sin Miembros)', () => {
  assert.deepEqual(pestanasPorPerfil(conEvento('STAFF')), ['index', 'mapa', 'puertas', 'contactos', 'perfil']);
});

test('[US-09b.2][US-15.4] ATTENDEE y VIP del evento ven Pasaporte, Escáner, Mapa, Contactos y Perfil', () => {
  for (const rol of ['ATTENDEE', 'VIP']) {
    assert.deepEqual(pestanasPorPerfil(conEvento(rol)), ['pasaporte', 'escaner', 'mapa', 'contactos', 'perfil']);
  }
});

test('[US-13.1] el EXHIBITOR del evento ve además «Mi stand»', () => {
  assert.deepEqual(pestanasPorPerfil(conEvento('EXHIBITOR')), ['pasaporte', 'escaner', 'mapa', 'mi-stand', 'contactos', 'perfil']);
});

test('[US-09b.2] un USER sin evento no ve ninguna pestaña', () => {
  assert.deepEqual(pestanasPorPerfil(NORA), []);
});

test('[US-09b.2] el STAFF del evento y el ADMIN organizador pueden editar el evento', () => {
  assert.equal(puedeEditarEvento(conEvento('STAFF')), true);
  assert.equal(puedeEditarEvento(ELENA), true);
});

test('[US-09b.2] asistentes, VIP, expositores, un USER sin evento y sin sesión no editan', () => {
  for (const rol of ['ATTENDEE', 'VIP', 'EXHIBITOR']) {
    assert.equal(puedeEditarEvento(conEvento(rol)), false);
  }
  assert.equal(puedeEditarEvento(NORA), false);
  assert.equal(puedeEditarEvento(null), false);
});
