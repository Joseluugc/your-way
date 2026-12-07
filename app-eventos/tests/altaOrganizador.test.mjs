import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  CORREO_ALTA_ORGANIZADORES,
  enlaceAltaOrganizador,
} from '../src/domain/auth/altaOrganizador.ts';

test('el enlace va al correo de altas e incluye el email de la cuenta', () => {
  const url = enlaceAltaOrganizador(' ana@ejemplo.com ');
  assert.ok(url.startsWith(`mailto:${CORREO_ALTA_ORGANIZADORES}?subject=`));
  const params = new URLSearchParams(url.split('?')[1]);
  assert.equal(params.get('subject'), 'Quiero organizar eventos con Your Way');
  assert.match(params.get('body'), /Email de mi cuenta en la app: ana@ejemplo\.com\n/);
});

test('sin email de cuenta pide que lo escriba', () => {
  const params = new URLSearchParams(enlaceAltaOrganizador(null).split('?')[1]);
  assert.match(params.get('body'), /escribe aquí el email de tu cuenta/);
});
