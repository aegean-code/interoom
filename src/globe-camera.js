import { geoDistance, geoOrthographic } from 'd3-geo';

export const globeScale = .44;
const radians = Math.PI / 180;

export function wheelPixels(delta, mode, size) {
  return delta * (mode === 1 ? 16 : mode === 2 ? size : 1);
}

export function zoomGlobe(view, zoom, size, anchor, target = anchor) {
  const next = { ...view, zoom };
  if (!size || !anchor || (zoom === view.zoom && target === anchor)) return next;
  const origin = size / 2;
  const oldRadius = size * globeScale * view.zoom;
  if (Math.hypot(anchor[0] - origin, anchor[1] - origin) >= oldRadius) return next;
  const [longitude, latitude] = geoOrthographic()
    .scale(oldRadius).translate([origin, origin])
    .rotate(view.center.map(value => -value)).invert(anchor);
  const newRadius = size * globeScale * zoom;
  const x = (target[0] - origin) / newRadius;
  const y = (origin - target[1]) / newRadius;
  const cosLatitude = Math.cos(latitude * radians);
  if (x * x + y * y >= 1 || Math.abs(x) > cosLatitude) return next;

  // Solve the orthographic projection for a center that keeps this geographic
  // point under the pointer, with north kept upright. Pick the nearer solution.
  const longitudeOffset = Math.asin(x / cosLatitude);
  const candidates = [longitudeOffset, Math.PI - longitudeOffset].flatMap(offset => {
    const b = cosLatitude * Math.cos(offset);
    const a = Math.sin(latitude * radians);
    const extent = Math.hypot(a, b);
    if (Math.abs(y) > extent || !extent) return [];
    const nextLatitude = (Math.atan2(a, b) - Math.asin(y / extent)) / radians;
    if (Math.abs(nextLatitude) > 89) return [];
    const nextLongitude = ((longitude - offset / radians + 540) % 360) - 180;
    return [[nextLongitude, nextLatitude]];
  });
  candidates.sort((a, b) => geoDistance(view.center, a) - geoDistance(view.center, b));
  return { ...next, center: candidates[0] ?? view.center };
}

// Keep north upright and cross the date line by the shorter arc. Interpolating
// scale logarithmically gives equal screen time to equal changes of magnification.
export function cameraFrame(start, end, progress) {
  if (progress <= 0) return start;
  if (progress >= 1) return end;
  const t = progress * progress * (3 - 2 * progress);
  const delta = ((end.center[0] - start.center[0] + 540) % 360) - 180;
  const longitude = ((start.center[0] + delta * t + 540) % 360) - 180;
  const latitude = start.center[1] + (end.center[1] - start.center[1]) * t;
  // Rotate first on approach, pull back first on the return trip.
  const scaleTime = end.zoom > start.zoom ? t * t : 1 - (1 - t) ** 2;
  return { center: [longitude, latitude], zoom: start.zoom * (end.zoom / start.zoom) ** scaleTime };
}

export function comfortablyVisible(view, point) {
  if (!point || geoDistance(view.center, point) >= Math.PI / 2) return false;
  const project = geoOrthographic().rotate(view.center.map(value => -value))
    .scale(globeScale * view.zoom).translate([0, 0]);
  return project(point).every(value => Math.abs(value) <= .32);
}
