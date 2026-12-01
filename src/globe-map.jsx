import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { geoCentroid, geoContains, geoDistance, geoGraticule, geoOrthographic, geoPath } from 'd3-geo';
import { Minus, Plus, RotateCcw } from 'lucide-react';
import { feature, mesh } from 'topojson-client';
import topology from 'world-atlas/countries-110m.json';
import isoCodes from 'i18n-iso-countries/codes.json';
import './globe-map.css';

const defaultCenter = [18, 21];
const sphere = { type: 'Sphere' };
const graticule = geoGraticule().step([30, 30])();
const land = feature(topology, topology.objects.land);
const borders = mesh(topology, topology.objects.countries, (a, b) => a !== b);
const countryCodes = new Map(isoCodes.map(([code, , numeric]) => [numeric, code]));
const countryShapes = new Map(feature(topology, topology.objects.countries).features.flatMap(shape => {
  const code = countryCodes.get(shape.id) || (shape.properties.name === 'Kosovo' ? 'XK' : null);
  return code ? [[code, shape]] : [];
}));

// Regional points from Natural Earth at higher detail for islands and small countries
// absent from the 110m outlines. A few mainland points keep the marker over land.
const countryPoints = {
  AD: [1.56, 42.54], AG: [-61.79, 17.28], AI: [-63.07, 18.22], AS: [-170.72, -14.3],
  AW: [-69.98, 12.52], AX: [19.95, 60.22], BB: [-59.56, 13.18], BH: [50.54, 26.04],
  BL: [-62.84, 17.9], BM: [-64.76, 32.31], BQ: [-68.26, 12.18], BV: [3.35, -54.43],
  CC: [96.82, -12.17], CK: [-159.79, -21.22], CV: [-23.96, 15.96], CW: [-68.97, 12.2],
  CX: [105.63, -10.48], DM: [-61.36, 15.44], FM: [158.17, 6.92], FO: [-6.88, 62.05],
  FR: [2.43, 46.6], GD: [-61.68, 12.12], GF: [-53.1, 3.92], GG: [-2.57, 49.47],
  GI: [-5.35, 36.13], GP: [-61.56, 16.2], GS: [-36.49, -54.46], GU: [144.77, 13.44],
  HK: [114.11, 22.4], HM: [73.52, -53.09], IM: [-4.54, 54.22], IO: [72.45, -7.33],
  JE: [-2.13, 49.22], KI: [172.97, 1.45], KM: [43.34, -11.72], KN: [-62.69, 17.26],
  KY: [-80.91, 19.43], LC: [-60.97, 13.89], LI: [9.54, 47.14], MC: [7.41, 43.75],
  MF: [-63.06, 18.09], MH: [171.18, 7.08], MO: [113.51, 22.22], MP: [145.62, 15.83],
  MQ: [-61.02, 14.64], MS: [-62.19, 16.74], MT: [14.41, 35.92], MU: [57.57, -20.28],
  MV: [73.51, 4.18], NF: [167.95, -29.05], NR: [166.93, -0.52], NU: [-169.87, -19.05],
  PF: [-149.42, -17.65], PM: [-56.3, 46.92], PN: [-130.1, -25.07], PW: [134.41, 7.29],
  RE: [55.54, -21.12], SC: [55.48, -4.66], SG: [103.82, 1.36], SH: [-5.71, -15.95],
  SJ: [16, 78.59], SM: [12.46, 43.94], ST: [6.59, 0.25], SX: [-63.06, 18.05],
  TC: [-71.97, 21.83], TK: [-171.85, -9.19], TO: [-175.2, -21.18], TV: [179.2, -8.52],
  UM: [-162.08, 5.88], US: [-99.4, 39.83], VA: [12.45, 41.9], VC: [-61.2, 13.23],
  VG: [-64.47, 18.53], VI: [-64.8, 17.96], WF: [-176.19, -13.27], WS: [-172.16, -13.75],
  YT: [45.15, -12.82],
};
const countryCenters = new Map([...countryShapes].map(([code, shape]) => [code, geoCentroid(shape)]));
Object.entries(countryPoints).forEach(([code, point]) => countryCenters.set(code, point));

function shiftCenter([longitude, latitude], deltaLongitude, deltaLatitude) {
  return [
    (((longitude + deltaLongitude + 180) % 360) + 360) % 360 - 180,
    Math.max(-89, Math.min(89, latitude + deltaLatitude)),
  ];
}

function drawGlobe(canvas, size, radius, projection, pins, selectedCode) {
  const pixelSize = Math.round(size * Math.min(window.devicePixelRatio || 1, 2));
  if (canvas.width !== pixelSize || canvas.height !== pixelSize) {
    canvas.width = pixelSize;
    canvas.height = pixelSize;
  }
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const scale = pixelSize / size;
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  ctx.clearRect(0, 0, size, size);
  const path = geoPath(projection, ctx);
  const midpoint = size / 2;
  const draw = (geometry, fill, stroke, lineWidth = 1) => {
    ctx.beginPath();
    path(geometry);
    if (fill) { ctx.fillStyle = fill; ctx.fill(); }
    if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = lineWidth; ctx.stroke(); }
  };

  ctx.beginPath();
  ctx.arc(midpoint, midpoint, radius + 8, 0, 2 * Math.PI);
  ctx.setLineDash([2, 5]);
  ctx.strokeStyle = '#b5b8a5';
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.setLineDash([]);

  const ocean = ctx.createLinearGradient(0, midpoint - radius, size, midpoint + radius);
  ocean.addColorStop(0, '#edf0df');
  ocean.addColorStop(1, '#dce6d2');
  draw(sphere, ocean);
  draw(land, '#afbfa3');
  draw(graticule, null, 'rgba(77, 104, 81, .31)', .55);
  draw(borders, null, 'rgba(250, 251, 237, .84)', .8);
  const selectedShape = countryShapes.get(selectedCode);
  if (selectedShape) draw(selectedShape, '#bd795d', '#f5eedc', .85);

  const edge = ctx.createRadialGradient(midpoint, midpoint, radius * .66, midpoint, midpoint, radius);
  edge.addColorStop(0, 'rgba(60, 85, 64, 0)');
  edge.addColorStop(1, 'rgba(60, 85, 64, .14)');
  draw(sphere, edge, '#82977d');

  ctx.beginPath();
  for (const { code, x, y } of pins) {
    if (x == null || code === selectedCode) continue;
    ctx.moveTo(x + 4, y);
    ctx.arc(x, y, 4, 0, 2 * Math.PI);
  }
  ctx.strokeStyle = '#fff6e6';
  ctx.lineWidth = 1.5;
  ctx.fillStyle = '#9c4b31';
  ctx.fill();
  ctx.stroke();

  const selectedPin = pins.find(pin => pin.code === selectedCode);
  if (selectedPin?.x == null) return;
  ctx.beginPath();
  ctx.arc(selectedPin.x, selectedPin.y, 10, 0, 2 * Math.PI);
  ctx.fillStyle = 'rgba(150, 60, 39, .22)';
  ctx.fill();
  ctx.beginPath();
  ctx.arc(selectedPin.x, selectedPin.y, 5, 0, 2 * Math.PI);
  ctx.fillStyle = '#82361f';
  ctx.fill();
  ctx.stroke();
}

export function GlobeMap({ countries, selectedCode, onSelect }) {
  const canvas = useRef(null);
  const gesture = useRef(null);
  const instructions = useId();
  const [size, setSize] = useState(0);
  const [center, setCenter] = useState(defaultCenter);
  const [zoom, setZoom] = useState(1);
  const [dragging, setDragging] = useState(false);
  const [hover, setHover] = useState(null);
  const radius = size * .44 * zoom;
  const projection = useMemo(() => geoOrthographic()
    .scale(radius)
    .translate([size / 2, size / 2])
    .rotate([-center[0], -center[1]])
    .precision(.25), [center, radius, size]);
  const pins = useMemo(() => countries.flatMap(country => {
    const point = countryCenters.get(country.code);
    if (!point || geoDistance(center, point) >= Math.PI / 2) return [country];
    const [x, y] = projection(point);
    return [{ ...country, x, y }];
  }), [center, countries, projection]);

  useEffect(() => {
    const element = canvas.current;
    const resize = () => setSize(element.clientWidth);
    const observer = new ResizeObserver(resize);
    observer.observe(element);
    resize();
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const point = countryCenters.get(selectedCode);
    if (point) setCenter(point);
  }, [selectedCode]);

  useEffect(() => {
    if (!size) return;
    const frame = requestAnimationFrame(() => drawGlobe(canvas.current, size, radius, projection, pins, selectedCode));
    return () => cancelAnimationFrame(frame);
  }, [pins, projection, radius, selectedCode, size]);

  function changeZoom(delta) {
    setHover(null);
    setZoom(current => Math.max(1, Math.min(1.9, Math.round((current + delta) * 100) / 100)));
  }

  function reset() {
    setHover(null);
    setCenter(defaultCenter);
    setZoom(1);
  }

  function hitTest(event) {
    const bounds = canvas.current.getBoundingClientRect();
    const x = event.clientX - bounds.left;
    const y = event.clientY - bounds.top;
    if (!size || x < 0 || y < 0 || x > size || y > size) return null;

    let closest;
    let minDistance = event.pointerType === 'touch' ? 17 : 12;
    for (const pin of pins) {
      if (pin.x == null) continue;
      const distance = Math.hypot(pin.x - x, pin.y - y);
      if (distance >= minDistance) continue;
      closest = pin;
      minDistance = distance;
    }

    if (!closest && Math.hypot(x - size / 2, y - size / 2) <= radius) {
      const point = projection.invert([x, y]);
      closest = pins.find(pin => {
        const shape = countryShapes.get(pin.code);
        return shape && geoContains(shape, point);
      });
    }
    return closest ? { country: closest, x, y } : null;
  }

  function startPointer(event) {
    if (event.button !== 0 || gesture.current) return;
    gesture.current = { id: event.pointerId, x: event.clientX, y: event.clientY, center, moved: false };
    event.currentTarget.setPointerCapture(event.pointerId);
    setHover(null);
  }

  function movePointer(event) {
    const active = gesture.current;
    if (!active) {
      if (event.pointerType === 'mouse') setHover(hitTest(event));
      return;
    }
    if (active.id !== event.pointerId || !radius) return;
    const dx = event.clientX - active.x;
    const dy = event.clientY - active.y;
    if (!active.moved && Math.hypot(dx, dy) < 5) return;
    active.moved = true;
    setDragging(true);
    setCenter(shiftCenter(active.center, -dx * 85 / radius, dy * 85 / radius));
  }

  function endPointer(event) {
    const active = gesture.current;
    if (active?.id !== event.pointerId) return;
    gesture.current = null;
    setDragging(false);
    if (event.type === 'pointerup' && !active.moved) {
      const hit = hitTest(event);
      if (hit) onSelect(hit.country.code);
    }
  }

  function handleKey(event) {
    const directions = { ArrowLeft: [-12, 0], ArrowRight: [12, 0], ArrowUp: [0, 12], ArrowDown: [0, -12] };
    if (Object.hasOwn(directions, event.key)) {
      event.preventDefault();
      setHover(null);
      setCenter(current => shiftCenter(current, ...directions[event.key]));
    } else if (event.key === 'Home') {
      event.preventDefault();
      reset();
    }
  }

  const tooltipMargin = Math.min(103, size / 2);
  return <div className="student-globe-map">
    <p id={instructions} className="sr-only">Drag or use the arrow keys to rotate. Press Home to reset, or choose a country from the list.</p>
    <canvas ref={canvas} width="300" height="300" role="region" tabIndex={0}
      aria-label="Interactive student globe" aria-describedby={instructions}
      className={dragging ? 'student-globe-dragging' : hover ? 'student-globe-country' : undefined}
      onKeyDown={handleKey} onPointerDown={startPointer} onPointerMove={movePointer}
      onPointerUp={endPointer} onPointerCancel={endPointer} onLostPointerCapture={endPointer}
      onPointerLeave={() => setHover(null)} />
    {hover && <span className="student-globe-tooltip" aria-hidden="true" style={{
      left: Math.max(tooltipMargin, Math.min(size - tooltipMargin, hover.x)),
      top: Math.max(hover.y - 38, 5),
    }}>{hover.country.label}</span>}
    <div className="student-globe-map-controls" role="group" aria-label="Globe controls">
      <button type="button" aria-label="Zoom in" title="Zoom in" onClick={() => changeZoom(.3)} disabled={zoom === 1.9}><Plus size={17} aria-hidden="true" /></button>
      <button type="button" aria-label="Zoom out" title="Zoom out" onClick={() => changeZoom(-.3)} disabled={zoom === 1}><Minus size={17} aria-hidden="true" /></button>
      <button type="button" aria-label="Reset globe" title="Reset globe" onClick={reset}><RotateCcw size={15} aria-hidden="true" /></button>
    </div>
  </div>;
}
