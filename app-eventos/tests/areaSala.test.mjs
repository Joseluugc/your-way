import assert from 'node:assert/strict';
import test from 'node:test';
import {
  areasSeSolapan,
  calcularCentroideArea,
  puntoEnArea,
  validarAreaSala,
  validarSolapeAreaSala,
} from '../src/domain/map/areaSala.ts';

const TRIANGLE = [{ x: 10, y: 10 }, { x: 40, y: 10 }, { x: 25, y: 40 }];

function polygon(points) {
  return points.map(([x, y]) => ({ x, y }));
}

test('accepts valid areas with 3 and 20 normalized vertices', () => {
  const twentyPoints = Array.from({ length: 20 }, (_, index) => {
    const angle = (2 * Math.PI * index) / 20;
    return { x: 50 + 40 * Math.cos(angle), y: 50 + 40 * Math.sin(angle) };
  });

  assert.equal(validarAreaSala(TRIANGLE), null);
  assert.equal(validarAreaSala(twentyPoints), null);
});

test('rejects areas with too few or too many vertices', () => {
  assert.match(validarAreaSala(TRIANGLE.slice(0, 2)), /al menos 3 puntos/);
  assert.match(validarAreaSala(Array.from({ length: 21 }, (_, index) => ({
    x: index % 10,
    y: Math.floor(index / 10),
  }))), /más de 20 puntos/);
});

test('rejects out-of-range, non-finite, repeated, self-intersecting, and degenerate areas', () => {
  assert.match(validarAreaSala([{ x: -0.01, y: 10 }, { x: 20, y: 10 }, { x: 20, y: 20 }]), /entre 0 y 100/);
  assert.match(validarAreaSala([{ x: 10, y: 10 }, { x: 101, y: 10 }, { x: 20, y: 20 }]), /entre 0 y 100/);
  assert.match(validarAreaSala([{ x: Number.NaN, y: 10 }, { x: 20, y: 10 }, { x: 20, y: 20 }]), /entre 0 y 100/);
  assert.match(validarAreaSala([{ x: 10, y: 10 }, { x: 10, y: 10 }, { x: 20, y: 20 }]), /puntos consecutivos repetidos/);
  assert.match(
    validarAreaSala(polygon([[10, 10], [40, 40], [10, 40], [40, 10]])),
    /cruzarse consigo misma/,
  );
  assert.match(
    validarAreaSala(polygon([[10, 10], [40, 10], [25, 10], [25, 40], [10, 40]])),
    /cruzarse consigo misma/,
  );
  assert.match(
    validarAreaSala(polygon([[10, 10], [20, 20], [30, 30]])),
    /cruzarse consigo misma|superficie válida/,
  );
});

test('calculates the polygon centroid and includes points on its boundary', () => {
  const square = polygon([[10, 10], [30, 10], [30, 30], [10, 30]]);

  assert.deepEqual(calcularCentroideArea(square), { x: 20, y: 20 });
  assert.equal(puntoEnArea({ x: 10, y: 20 }, square), true);
  assert.equal(puntoEnArea({ x: 20, y: 20 }, square), true);
  assert.equal(puntoEnArea({ x: 40, y: 20 }, square), false);
});

test('detects overlapping polygons by crossing edges, containment, and touching boundaries', () => {
  const base = polygon([[10, 10], [50, 10], [50, 50], [10, 50]]);
  const crossing = polygon([[30, 0], [60, 30], [30, 60], [20, 30]]);
  const contained = polygon([[20, 20], [30, 20], [30, 30], [20, 30]]);
  const touching = polygon([[50, 20], [70, 20], [70, 40], [50, 40]]);
  const separate = polygon([[60, 60], [80, 60], [80, 80], [60, 80]]);

  assert.equal(areasSeSolapan(base, crossing), true);
  assert.equal(areasSeSolapan(base, contained), true);
  assert.equal(areasSeSolapan(base, touching), true);
  assert.equal(areasSeSolapan(base, separate), false);
});

test('solapamiento ignora la sala editada y las bajas lógicas', () => {
  const existing = {
    id: '550e8400-e29b-41d4-a716-446655440011',
    name: 'Sala existente',
    max_capacity: 10,
    current_capacity: 0,
    required_role: 'ATTENDEE',
    area: polygon([[10, 10], [40, 10], [40, 40], [10, 40]]),
  };
  const candidate = polygon([[20, 20], [50, 20], [50, 50], [20, 50]]);

  assert.equal(validarSolapeAreaSala(candidate, [existing], existing.id), null);
  assert.equal(validarSolapeAreaSala(candidate, [{ ...existing, deleted_at: '2026-01-01T00:00:00Z' }]), null);
  assert.match(validarSolapeAreaSala(candidate, [existing]), /se solapa con «Sala existente»/);
});
