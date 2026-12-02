import assert from 'node:assert/strict';
import test from 'node:test';
import {
  calculateContainFrame,
  framePointToMapCoordinates,
  mapCoordinatesToFramePoint,
} from '../src/domain/map/mapImageProjection.ts';

test('contain projection maps normalized edges to the image, excluding letterboxing', () => {
  const frame = calculateContainFrame(1000, 600, 1600, 900);
  assert.deepEqual(frame, { offsetX: 0, offsetY: 18.75, width: 1000, height: 562.5 });
  assert.deepEqual(mapCoordinatesToFramePoint({ map_x: 0, map_y: 0 }, frame), {
    x: 0,
    y: 18.75,
  });
  assert.deepEqual(mapCoordinatesToFramePoint({ map_x: 100, map_y: 100 }, frame), {
    x: 1000,
    y: 581.25,
  });
});

test('contain projection handles portrait images and wide letterboxed viewports', () => {
  assert.deepEqual(calculateContainFrame(300, 600, 800, 1600), {
    offsetX: 0,
    offsetY: 0,
    width: 300,
    height: 600,
  });
  const wideFrame = calculateContainFrame(1200, 400, 1000, 1000);
  assert.deepEqual(wideFrame, { offsetX: 400, offsetY: 0, width: 400, height: 400 });
  assert.deepEqual(
    mapCoordinatesToFramePoint({ map_x: 0, map_y: 100 }, wideFrame),
    { x: 400, y: 400 },
  );
});

test('projection can reverse points only when they fall inside the image frame', () => {
  const frame = { offsetX: 400, offsetY: 0, width: 400, height: 400 };
  assert.deepEqual(framePointToMapCoordinates({ x: 600, y: 200 }, frame), {
    map_x: 50,
    map_y: 50,
  });
  assert.equal(framePointToMapCoordinates({ x: 399, y: 200 }, frame), null);
});

test('invalid image or viewport dimensions do not produce a render frame', () => {
  assert.equal(calculateContainFrame(0, 400, 1000, 1000), null);
  assert.equal(calculateContainFrame(400, 400, Number.NaN, 1000), null);
});
