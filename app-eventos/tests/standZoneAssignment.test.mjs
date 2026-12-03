import assert from 'node:assert/strict';
import test from 'node:test';
import { asignarSalaDeStand, isPointInPolygon } from '../src/domain/map/standZoneAssignment.ts';

const square = [
  { x: 10, y: 10 },
  { x: 40, y: 10 },
  { x: 40, y: 40 },
  { x: 10, y: 40 },
];
const concave = [
  { x: 10, y: 10 },
  { x: 50, y: 10 },
  { x: 50, y: 20 },
  { x: 25, y: 20 },
  { x: 25, y: 50 },
  { x: 10, y: 50 },
];

test('detects interior, exterior, and concave polygon regions', () => {
  assert.equal(isPointInPolygon({ x: 20, y: 20 }, square), true);
  assert.equal(isPointInPolygon({ x: 50, y: 20 }, square), false);
  assert.equal(isPointInPolygon({ x: 20, y: 40 }, concave), true);
  assert.equal(isPointInPolygon({ x: 40, y: 40 }, concave), false);
});

test('includes exact vertices and horizontal, vertical, and inclined edges', () => {
  const triangle = [
    { x: 10, y: 10 },
    { x: 40, y: 10 },
    { x: 20, y: 40 },
  ];
  assert.equal(isPointInPolygon({ x: 10, y: 10 }, triangle), true);
  assert.equal(isPointInPolygon({ x: 25, y: 10 }, triangle), true);
  assert.equal(isPointInPolygon({ x: 10, y: 25 }, square), true);
  assert.equal(isPointInPolygon({ x: 30, y: 25 }, triangle), true);
});

test('rejects invalid coordinates and polygons too small to enclose an area', () => {
  assert.equal(isPointInPolygon({ x: Number.NaN, y: 1 }, square), false);
  assert.equal(isPointInPolygon({ x: 1, y: 1 }, [{ x: 0, y: 0 }, { x: 1, y: 1 }]), false);
});

test('assigns a stand to its active event room, or null when it is loose', () => {
  const stand = { evento_id: 'event-a', map_x: 20, map_y: 20 };
  const zone = {
    id: 'zone-a',
    evento_id: 'event-a',
    area: square,
    deleted_at: null,
  };
  assert.equal(asignarSalaDeStand(stand, [zone]), 'zone-a');
  assert.equal(asignarSalaDeStand({ ...stand, map_x: 50 }, [zone]), null);
  assert.equal(asignarSalaDeStand(stand, [{ ...zone, deleted_at: '2026-12-01T10:00:00Z' }]), null);
  assert.equal(asignarSalaDeStand(stand, [{ ...zone, evento_id: 'event-b' }]), null);
  assert.equal(asignarSalaDeStand(stand, [{ ...zone, area: null }]), null);
});
