import assert from 'node:assert/strict';
import test from 'node:test';
import { evaluateCapacityThresholdCrossing } from '../src/domain/map/evaluateCapacityThresholdCrossing.ts';

const capacity = (currentCapacity, maxCapacity = 100) => ({
  currentCapacity,
  maxCapacity,
});

test('emits CAPACITY_CLOSE only when occupancy crosses from below 95% to 95% or more', () => {
  assert.equal(
    evaluateCapacityThresholdCrossing(capacity(94), capacity(95)),
    'CAPACITY_CLOSE',
  );
  assert.equal(
    evaluateCapacityThresholdCrossing(capacity(94), capacity(98)),
    'CAPACITY_CLOSE',
  );
});

test('emits CAPACITY_OPEN only when occupancy crosses from 95% or more to below 95%', () => {
  assert.equal(
    evaluateCapacityThresholdCrossing(capacity(95), capacity(94)),
    'CAPACITY_OPEN',
  );
  assert.equal(
    evaluateCapacityThresholdCrossing(capacity(99), capacity(94)),
    'CAPACITY_OPEN',
  );
});

test('does not emit repeatedly while both occupancies remain on the same side of 95%', () => {
  for (const [previous, current] of [[95, 96], [96, 95], [98, 96], [40, 60], [94, 94]]) {
    assert.equal(
      evaluateCapacityThresholdCrossing(capacity(previous), capacity(current)),
      null,
    );
  }
});

test('uses the exact 95.0% boundary and each snapshot capacity', () => {
  assert.equal(
    evaluateCapacityThresholdCrossing(capacity(18, 20), capacity(19, 20)),
    'CAPACITY_CLOSE',
  );
  assert.equal(
    evaluateCapacityThresholdCrossing(capacity(19, 20), capacity(18, 20)),
    'CAPACITY_OPEN',
  );
});

test('ignores null/invalid capacities and negative occupancies', () => {
  const invalid = [
    [capacity(94, 0), capacity(95, 100)],
    [capacity(94, -1), capacity(95, 100)],
    [capacity(94, null), capacity(95, 100)],
    [capacity(-1), capacity(95)],
    [capacity(94), capacity(-1)],
    [capacity(Number.NaN), capacity(95)],
  ];

  for (const [previous, current] of invalid) {
    assert.equal(evaluateCapacityThresholdCrossing(previous, current), null);
  }
});
