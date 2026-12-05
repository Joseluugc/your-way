import assert from 'node:assert/strict';
import test from 'node:test';
import {
  calcularProgreso,
  construirPasaporte,
  etiquetaAccesibleSello,
  formatearEstrellas,
  formatearFechaSello,
  textoProgreso,
  textoSiguienteTramo,
} from '../src/domain/gamification/passportView.ts';

// Fecha construida en hora local: el resultado no depende de la zona horaria del equipo.
const FECHA_LOCAL = new Date(2026, 10, 27, 10, 32).toISOString();

function bloqueado(n) {
  return { estado: 'BLOQUEADO', standId: `stand-${n}` };
}

function desbloqueado(n, extra = {}) {
  return {
    estado: 'DESBLOQUEADO',
    standId: `stand-${n}`,
    standName: 'Estand Café',
    scannedAt: FECHA_LOCAL,
    xpGanada: 100,
    estrellas: 4,
    ...extra,
  };
}

const SIN_TRAMO = { tramoActual: null, siguienteTramo: null };

function tramo(porcentaje_minimo, premio) {
  return { id: `tramo-${porcentaje_minimo}`, evento_id: 'evento-1', porcentaje_minimo, premio };
}

const TRAMOS = [tramo(100, 'Camiseta'), tramo(0, 'Pegatina'), tramo(50, 'Taza')];

test('calcularProgreso con 0 estands da 0 % y ningún tramo, aunque haya uno del 0 %', () => {
  assert.deepEqual(calcularProgreso([]), { conseguidos: 0, total: 0, porcentaje: 0, ...SIN_TRAMO });
  assert.deepEqual(calcularProgreso([], TRAMOS).tramoActual, null);
  assert.equal(textoProgreso(calcularProgreso([], TRAMOS)), 'Aún no hay stands');
});

test('calcularProgreso con 3 de 8 redondea hacia abajo: 37 %', () => {
  const sellos = [
    ...[1, 2, 3].map((n) => desbloqueado(n)),
    ...[4, 5, 6, 7, 8].map(bloqueado),
  ];
  assert.deepEqual(calcularProgreso(sellos), { conseguidos: 3, total: 8, porcentaje: 37, ...SIN_TRAMO });
});

test('calcularProgreso con 2 de 3 da 66 % y su texto', () => {
  const progreso = calcularProgreso([desbloqueado(1), desbloqueado(2), bloqueado(3)], TRAMOS);
  assert.equal(progreso.porcentaje, 66);
  assert.equal(textoProgreso(progreso), '66 % completado (2 de 3 stands)');
  assert.equal(progreso.tramoActual?.premio, 'Taza');
  assert.equal(textoSiguienteTramo(progreso), 'Al 100 %: Camiseta');
});

test('calcularProgreso con 8 de 8 da 100 % y el premio máximo', () => {
  const sellos = [1, 2, 3, 4, 5, 6, 7, 8].map((n) => desbloqueado(n));
  const progreso = calcularProgreso(sellos, TRAMOS);
  assert.equal(progreso.porcentaje, 100);
  assert.equal(progreso.tramoActual?.premio, 'Camiseta');
  assert.equal(progreso.siguienteTramo, null);
  assert.equal(textoSiguienteTramo(progreso), 'Has alcanzado el premio máximo');
});

test('calcularProgreso sin tramos no anuncia premio; por debajo del primero no hay tramo actual', () => {
  const progreso = calcularProgreso([desbloqueado(1), bloqueado(2)]);
  assert.equal(textoSiguienteTramo(progreso), null);
  const bajo = calcularProgreso([bloqueado(1), bloqueado(2)], [tramo(50, 'Taza')]);
  assert.equal(bajo.tramoActual, null);
  assert.equal(textoSiguienteTramo(bajo), 'Al 50 %: Taza');
});

test('textoProgreso usa el singular con un solo estand', () => {
  assert.equal(textoProgreso(calcularProgreso([desbloqueado(1)])), '100 % completado (1 de 1 stand)');
});

test('construirPasaporte cuenta los estands de salas, ignora los borrados y une sello, XP y estrellas', () => {
  const stands = [
    { id: 's1', name: 'Café', evento_id: 'evento-1', deleted_at: null },
    { id: 's2', name: 'Juegos (en sala)', evento_id: 'evento-1', deleted_at: null },
    { id: 's3', name: 'Borrado', evento_id: 'evento-1', deleted_at: '2026-12-01T10:00:00Z' },
  ];
  const sello = (id, stand_id) => ({
    id, user_id: 'u1', stand_id, evento_id: 'evento-1', scanned_at: FECHA_LOCAL,
    zone_level_at_scan: null, applied_multiplier: 1, trivia_result: 'SKIPPED', trivia_answered_at: null,
  });
  const datos = construirPasaporte({
    stands,
    sellos: [sello('sello-1', 's1'), sello('sello-3', 's3')],
    valoraciones: [{ id: 'r1', user_id: 'u1', stand_id: 's1', stars: 4, created_at: FECHA_LOCAL }],
    xpPorSello: new Map([['sello-1', 150]]),
    xpTotal: 250,
    tramos: [],
  });
  assert.equal(datos.xpTotal, 250);
  assert.deepEqual(datos.sellos, [
    { estado: 'DESBLOQUEADO', standId: 's1', standName: 'Café', scannedAt: FECHA_LOCAL, xpGanada: 150, estrellas: 4 },
    { estado: 'BLOQUEADO', standId: 's2' },
  ]);
  assert.equal(textoProgreso(calcularProgreso(datos.sellos)), '50 % completado (1 de 2 stands)');
});

test('formatearFechaSello usa dd/MM HH:mm en hora local', () => {
  assert.equal(formatearFechaSello(FECHA_LOCAL), '27/11 10:32');
  assert.equal(formatearFechaSello(new Date(2026, 0, 5, 7, 4).toISOString()), '05/01 07:04');
});

test('formatearEstrellas pinta estrellas llenas y vacías', () => {
  assert.equal(formatearEstrellas(4), '★★★★☆');
  assert.equal(formatearEstrellas(1), '★☆☆☆☆');
});

test('etiquetaAccesibleSello de una tarjeta bloqueada no revela el estand', () => {
  const etiqueta = etiquetaAccesibleSello(bloqueado(2), 1, 8);
  assert.equal(etiqueta, 'Sello 2 de 8, bloqueado');
  assert.ok(!etiqueta.includes('Estand Café'));
});

test('etiquetaAccesibleSello de una tarjeta desbloqueada', () => {
  assert.equal(
    etiquetaAccesibleSello(desbloqueado(1), 0, 8),
    'Sello 1 de 8, Estand Café, conseguido el 27/11 a las 10:32, 100 XP, 4 de 5 estrellas',
  );
  assert.equal(
    etiquetaAccesibleSello(desbloqueado(1, { estrellas: null }), 0, 8),
    'Sello 1 de 8, Estand Café, conseguido el 27/11 a las 10:32, 100 XP, sin valorar',
  );
});
