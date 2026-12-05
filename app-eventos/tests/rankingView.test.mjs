import assert from 'node:assert/strict';
import test from 'node:test';
import {
  TOP_RANKING,
  etiquetaAccesibleRanking,
  formatearMedia,
  textoActualizacion,
  textoValoraciones,
  topRanking,
} from '../src/domain/gamification/rankingView.ts';

// Spec 14b, US-14b.4 y US-14b.7: textos del bloque «Stands mejor valorados».

const entrada = (position, standName, averageStars, ratingCount) => ({
  standId: `s${position}`,
  standName,
  position,
  bayesianScore: averageStars ?? 0,
  averageStars,
  ratingCount,
  stampCount: 0,
});

test('[US-14b.4] el pasaporte muestra los 3 primeros', () => {
  const ranking = [1, 2, 3, 4, 5].map((n) => entrada(n, `Stand ${n}`, 4, 1));
  assert.equal(TOP_RANKING, 3);
  assert.deepEqual(topRanking(ranking).map((e) => e.position), [1, 2, 3]);
  assert.deepEqual(topRanking(ranking.slice(0, 2)).map((e) => e.position), [1, 2]);
});

test('[US-14b.4] la media lleva un decimal con coma y «—» sin valoraciones', () => {
  assert.equal(formatearMedia(4.333), '4,3');
  assert.equal(formatearMedia(4.25), '4,3');
  assert.equal(formatearMedia(5), '5,0');
  assert.equal(formatearMedia(null), '—');
});

test('[US-14b.4] número de valoraciones en singular y plural', () => {
  assert.equal(textoValoraciones(0), '0 valoraciones');
  assert.equal(textoValoraciones(1), '1 valoración');
  assert.equal(textoValoraciones(12), '12 valoraciones');
});

test('[US-14b.4] pie: «Actualizado a las HH:MM» en hora local o «Sin sincronizar»', () => {
  const local = new Date(2026, 11, 5, 9, 7).toISOString();
  assert.equal(textoActualizacion(local), 'Actualizado a las 09:07');
  assert.equal(textoActualizacion(null), 'Sin sincronizar');
});

test('[US-14b.7] etiqueta accesible con posición, nombre, media y valoraciones', () => {
  assert.equal(
    etiquetaAccesibleRanking(entrada(1, 'Estand Café', 4.33, 12)),
    'Posición 1, Estand Café, media 4,3 de 5, 12 valoraciones',
  );
  assert.equal(etiquetaAccesibleRanking(entrada(3, 'Nuevo', null, 0)), 'Posición 3, Nuevo, sin valoraciones');
});
