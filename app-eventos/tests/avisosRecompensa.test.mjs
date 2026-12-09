import assert from 'node:assert/strict';
import test from 'node:test';
import { COLA_VACIA, DURACION_AVISO_MS, cerrarAviso, encolarAviso } from '../src/domain/gamification/colaAvisos.ts';
import {
  anunciarRecompensas,
  recompensaDeNivelCritico,
  recompensasDeSello,
} from '../src/domain/gamification/recompensas.ts';
import { FakeClock, RecordingEventBus } from './gamificationFakes.mjs';

// Spec 17, US-17.5: aviso flotante de sellos, logros e insignias.

test('[US-17.5] un sello anuncia el sello y después cada logro, en orden', () => {
  assert.deepEqual(recompensasDeSello({ name: 'Tech Solutions' }, [{ nombre: 'Curioso' }, { nombre: 'Visitante' }]), [
    { tipo: 'SELLO', titulo: 'Sello conseguido', detalle: 'Tech Solutions' },
    { tipo: 'LOGRO', titulo: 'Logro desbloqueado', detalle: 'Curioso' },
    { tipo: 'LOGRO', titulo: 'Logro desbloqueado', detalle: 'Visitante' },
  ]);
  assert.deepEqual(recompensaDeNivelCritico('PLATA'), {
    tipo: 'INSIGNIA',
    titulo: 'Insignia mejorada',
    detalle: 'Crítico de stands: Plata',
  });
});

test('[US-17.5] anunciarRecompensas publica un RecompensaConseguida por recompensa con la hora del reloj', () => {
  const bus = new RecordingEventBus();
  anunciarRecompensas(bus, new FakeClock('2026-12-08T10:00:00.000Z'), recompensasDeSello({ name: 'Café' }, [{ nombre: 'Curioso' }]));
  assert.deepEqual(bus.payloadsOf('RecompensaConseguida'), [
    { v: 1, tipo: 'SELLO', titulo: 'Sello conseguido', detalle: 'Café', at: '2026-12-08T10:00:00.000Z' },
    { v: 1, tipo: 'LOGRO', titulo: 'Logro desbloqueado', detalle: 'Curioso', at: '2026-12-08T10:00:00.000Z' },
  ]);
  anunciarRecompensas(bus, new FakeClock(), []);
  assert.equal(bus.payloadsOf('RecompensaConseguida').length, 2);
});

test('[US-17.5] la cola muestra un aviso cada vez y encadena los siguientes en orden', () => {
  const sello = { tipo: 'SELLO', titulo: 'Sello conseguido', detalle: 'Café' };
  const logro = { tipo: 'LOGRO', titulo: 'Logro desbloqueado', detalle: 'Curioso' };

  let cola = encolarAviso(COLA_VACIA, sello);
  assert.deepEqual(cola.visible, { ...sello, id: 1 });
  cola = encolarAviso(cola, logro);
  assert.equal(cola.visible.id, 1);
  assert.deepEqual(cola.pendientes, [{ ...logro, id: 2 }]);

  // Un cierre tardío de otro aviso no cambia nada.
  assert.equal(cerrarAviso(cola, 2), cola);
  cola = cerrarAviso(cola, 1);
  assert.deepEqual(cola.visible, { ...logro, id: 2 });
  assert.deepEqual(cola.pendientes, []);
  cola = cerrarAviso(cola, 2);
  assert.equal(cola.visible, null);
  // El mismo aviso repetido lleva otro id.
  assert.equal(encolarAviso(cola, sello).visible.id, 3);
  assert.equal(DURACION_AVISO_MS, 4000);
});
