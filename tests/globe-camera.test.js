import test from 'node:test';
import assert from 'node:assert/strict';
import { geoOrthographic } from 'd3-geo';
import { globeScale, wheelPixels, zoomGlobe } from '../src/globe-camera.js';

const size = 500;
const projection = ({ center, zoom }) => geoOrthographic().rotate(center.map(value => -value))
  .scale(size * globeScale * zoom).translate([size / 2, size / 2]);

test('wheel normalization handles pixel, line, and page deltas', () => {
  assert.equal(wheelPixels(-32, 0, size), -32);
  assert.equal(wheelPixels(-2, 1, size), -32);
  assert.equal(wheelPixels(1, 2, size), size);
});

test('zoom retains a cursor anchor across hemispheres and regional scales', () => {
  for (const view of [{ center: [179, 25], zoom: 1 }, { center: [74, 43], zoom: 28 }, { center: [-10, -35], zoom: 9 }]) {
    const pointer = [307, 203];
    const point = projection(view).invert(pointer);
    for (const zoom of [view.zoom * 1.18, view.zoom * .87]) {
      const next = zoomGlobe(view, zoom, size, pointer);
      const [x, y] = projection(next)(point);
      assert.ok(Math.hypot(x - pointer[0], y - pointer[1]) < .01);
    }
  }
});

test('pinch zoom follows a moving midpoint and outside-globe zoom remains centered', () => {
  const view = { center: [18, 21], zoom: 1 };
  const start = [260, 245], end = [290, 260];
  const next = zoomGlobe(view, 1.5, size, start, end);
  const [x, y] = projection(next)(projection(view).invert(start));
  assert.ok(Math.hypot(x - end[0], y - end[1]) < .01);
  assert.deepEqual(zoomGlobe(view, 1.5, size, [0, 0]), { ...view, zoom: 1.5 });
});
