import React, { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { geoArea, geoBounds, geoCentroid, geoContains, geoDistance, geoGraticule, geoOrthographic, geoPath } from 'd3-geo';
import { Minus, Plus, RotateCcw } from 'lucide-react';
import { feature, mesh } from 'topojson-client';
import topology from 'world-atlas/countries-110m.json';
import regionalTopologyUrl from 'world-atlas/countries-50m.json?url';
import isoCodes from 'i18n-iso-countries/codes.json';
import { globeScale, wheelPixels, zoomGlobe } from './globe-camera';
import { useGlobeCamera } from './use-globe-camera';
import './globe-map.css';

const worldView = { center: [18, 21], zoom: 1 };
const worldZoomLimit = 1.9;
const regionalZoomLimit = 72;
const noPlaces = [];
const campusZoomLimit = 600;
const sphere = { type: 'Sphere' };
const graticule = geoGraticule().step([30, 30])();
const land = feature(topology, topology.objects.land.geometries[0]);
const borders = mesh(topology, topology.objects.countries, (a, b) => a !== b);
// Use the same Natural Earth outlines throughout a flight. During the
// wide-angle portion, skip vertices closer than about one screen pixel.
function simplifyLine(points) {
  const line = [points[0]];
  for (let i = 1; i < points.length - 1; i++) {
    const [x, y] = points[i];
    const [u, v] = line[line.length - 1];
    if ((x - u) ** 2 + (y - v) ** 2 >= 1) line.push(points[i]);
  }
  line.push(points[points.length - 1]);
  return line.length >= 4 ? line : points;
}
const flightLand = {
  ...land, geometry: { ...land.geometry,
    coordinates: land.geometry.coordinates.map(polygon => polygon.map(simplifyLine)) },
};
const flightBorders = { ...borders, coordinates: borders.coordinates.map(simplifyLine) };
const countryCodes = new Map(isoCodes.map(([code, , numeric]) => [numeric, code]));
const countryShapes = new Map(feature(topology, topology.objects.countries).features.flatMap(shape => {
  const code = countryCode(shape);
  return code ? [[code, shape]] : [];
}));
let regionalDetailRequest;

function countryCode(shape) {
  return countryCodes.get(shape.id) || (shape.properties.name === 'Kosovo' ? 'XK' : null);
}

function longitudeIntervals(west, east) {
  if (west < -180) return [[west + 360, 180], [-180, east]];
  if (east > 180) return [[west, 180], [-180, east - 360]];
  if (west > east) return [[west, 180], [-180, east]];
  return [[west, east]];
}

function indexPolygons(shapes) {
  return shapes.flatMap(shape => {
    const code = countryCode(shape);
    const { geometry } = shape;
    const polygons = geometry.type === 'Polygon' ? [geometry]
      : geometry.coordinates.map(coordinates => ({ type: 'Polygon', coordinates }));
    return polygons.map(polygon => {
      const [[west, south], [east, north]] = geoBounds(polygon);
      return { code, polygon, south, north, longitudes: longitudeIntervals(west, east) };
    });
  });
}
const regionalOutlines = indexPolygons([...countryShapes.values()]);

async function loadRegionalDetail() {
  if (!regionalDetailRequest) {
    regionalDetailRequest = fetch(regionalTopologyUrl).then(async response => {
      if (!response.ok) throw new Error('Regional coastline data is unavailable');
      const detail = await response.json();
      const shapes = detail.objects.countries.geometries;
      const polygons = [];
      let start = performance.now();
      for (const shape of shapes) {
        polygons.push(...indexPolygons([feature(detail, shape)]));
        if (performance.now() - start > 8) {
          // Yield between countries so gestures and text entry stay responsive.
          await new Promise(resolve => setTimeout(resolve, 0));
          start = performance.now();
        }
      }
      return polygons;
    }).catch(error => {
      regionalDetailRequest = undefined;
      throw error;
    });
  }
  return regionalDetailRequest;
}

function visibleRegionalPolygons(polygons, [longitude, latitude], size, radius) {
  const radians = Math.PI / 180;
  // The viewport corners define a spherical cap. Compare its latitude/longitude
  // bounds against each polygon and let the projection clip at the canvas edge.
  const angle = Math.asin(Math.min(1, Math.SQRT1_2 * (size + 6) / radius));
  const latitudeSpan = angle / radians;
  const south = latitude - latitudeSpan;
  const north = latitude + latitudeSpan;
  const longitudeSpan = south <= -90 || north >= 90
    ? 180
    : Math.asin(Math.sin(angle) / Math.cos(latitude * radians)) / radians;
  const longitudes = longitudeSpan === 180
    ? [[-180, 180]]
    : longitudeIntervals(longitude - longitudeSpan, longitude + longitudeSpan);
  return polygons.filter(item => item.north >= south && item.south <= north
    && item.longitudes.some(([west, east]) => longitudes.some(([left, right]) => east >= left && west <= right)));
}

// Natural Earth centroids and representative points for regions missing from the
// 110m outlines or whose centroids would place a marker over water.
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

function orthographic([longitude, latitude]) {
  return geoOrthographic().rotate([-longitude, -latitude]);
}

function cityCoordinates(city) {
  const [longitude, latitude] = city?.coordinates ?? [];
  return Number.isFinite(longitude) && Math.abs(longitude) <= 180
    && Number.isFinite(latitude) && Math.abs(latitude) <= 90 ? [longitude, latitude] : null;
}

function regionalView(code, cities, selectedCityId, selectedSchool) {
  const center = countryCenters.get(code);
  if (!center) return worldView;

  const selectedCity = cities.find(city => city.id === selectedCityId);
  const cityCenter = cityCoordinates(selectedCity);
  const campusCenter = cityCoordinates(selectedSchool);
  const projection = orthographic(center).scale(1).translate([0, 0]);
  const outline = countryShapes.get(code)?.geometry;
  let extent = .1;
  if (outline) {
    let focusOutline = outline;
    // Frame the mainland unless a city farther away also needs to fit.
    if ((code === 'FR' || code === 'US') && outline.type === 'MultiPolygon') {
      const polygons = outline.coordinates.map(coordinates => ({ type: 'Polygon', coordinates }));
      focusOutline = polygons.reduce((largest, polygon) => geoArea(polygon) > geoArea(largest) ? polygon : largest);
    }
    const bounds = geoPath(projection).bounds(focusOutline).flat();
    if (bounds.every(Number.isFinite)) extent = Math.max(.025, ...bounds.map(Math.abs));
  }
  for (const city of cities) {
    const point = cityCoordinates(city);
    if (point && geoDistance(center, point) < Math.PI / 2) {
      const [x, y] = projection(point);
      extent = Math.max(extent, Math.abs(x), Math.abs(y));
    }
  }

  const countryZoom = Math.max(1, Math.min(30, .415 / (globeScale * extent)));
  if (cityCenter || campusCenter) return { center: campusCenter ?? cityCenter, zoom: Math.min(55, Math.max(18, countryZoom * 2.25)) };
  return { center, zoom: countryZoom };
}

function shiftCenter([longitude, latitude], deltaLongitude, deltaLatitude) {
  return [
    (((longitude + deltaLongitude + 180) % 360) + 360) % 360 - 180,
    Math.max(-89, Math.min(89, latitude + deltaLatitude)),
  ];
}

function visibleGraticule([longitude, latitude], zoom) {
  if (zoom < 3) return graticule;
  const latitudeSpan = 85 / zoom;
  const longitudeSpan = latitudeSpan * 1.4 / Math.max(.25, Math.cos(latitude * Math.PI / 180));
  const step = zoom < 10 ? 5 : zoom < 28 ? 2 : 1;
  return geoGraticule().extent([
    [longitude - longitudeSpan, Math.max(-89.99, latitude - latitudeSpan)],
    [longitude + longitudeSpan, Math.min(89.99, latitude + latitudeSpan)],
  ]).step([step, step]).precision(step)();
}

function drawGlobe(canvas, { size, center, zoom, projection, pins, selectedCode, selectedPin, regional, regionalDetail, interacting }) {
  const radius = projection.scale();
  const pixelSize = Math.round(size * Math.min(window.devicePixelRatio || 1, 2));
  if (canvas.width !== pixelSize || canvas.height !== pixelSize) {
    canvas.width = pixelSize;
    canvas.height = pixelSize;
  }
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const dark = document.documentElement.dataset.theme === 'dark';
  const colors = dark ? {
    orbit: '#637c6a', seaStart: '#2b4237', seaEnd: '#1d3028', land: '#546b56',
    border: '#9ab19c', selected: '#a36c50', selectedEdge: '#edb798', grid: '#8da29555',
    shade: '#15261c55', edge: '#78927c', campus: '#294b3a', catalog: '#395345', student: '#a05237', pinEdge: '#eee7d9',
  } : {
    orbit: '#b5b8a5', seaStart: '#edf0df', seaEnd: '#dce6d2', land: '#afbfa3',
    border: '#fafbedd6', selected: '#d5b79b', selectedEdge: '#a68166', grid: '#4d68514f',
    shade: '#3c554024', edge: '#82977d', campus: '#345744', catalog: '#526555', student: '#9c4b31', pinEdge: '#fff6e6',
  };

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

  if (radius < size * .72) {
    ctx.beginPath();
    ctx.arc(midpoint, midpoint, radius + 8, 0, 2 * Math.PI);
    ctx.setLineDash([2, 5]);
    ctx.strokeStyle = colors.orbit;
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.setLineDash([]);
  }

  const ocean = ctx.createLinearGradient(0, midpoint - radius, size, midpoint + radius);
  ocean.addColorStop(0, colors.seaStart);
  ocean.addColorStop(1, colors.seaEnd);
  draw(sphere, ocean);
  let selectedShape = countryShapes.get(selectedCode);
  if (zoom >= 2.5) {
    const nearbyLand = [];
    const selectedLand = [];
    for (const item of visibleRegionalPolygons(regionalDetail || regionalOutlines, center, size, radius)) {
      const group = item.code === selectedCode ? selectedLand : nearbyLand;
      group.push(item.polygon);
    }
    draw({ type: 'GeometryCollection', geometries: nearbyLand }, colors.land, colors.border, .65);
    selectedShape = { type: 'GeometryCollection', geometries: selectedLand };
  } else {
    draw(interacting ? flightLand : land, colors.land);
    draw(interacting ? flightBorders : borders, null, colors.border, .8);
  }
  if (selectedShape) draw(selectedShape, colors.selected, colors.selectedEdge, 1);
  draw(visibleGraticule(center, zoom), null, colors.grid, .55);

  if (radius < size * 1.08) {
    const edge = ctx.createRadialGradient(midpoint, midpoint, radius * .66, midpoint, midpoint, radius);
    edge.addColorStop(0, 'transparent');
    edge.addColorStop(1, colors.shade);
    draw(sphere, edge, colors.edge);
  }

  for (const pin of pins) {
    const campus = Boolean(pin.campuses);
    const grouped = pin.campuses?.length > 1;
    const catalogLocation = !campus && pin.place.count === 0;
    const markerSize = grouped ? 9 : regional ? 6 : 4.5;
    const color = pin === selectedPin ? colors.student : campus ? colors.campus : catalogLocation ? colors.catalog : colors.student;
    if (pin === selectedPin) {
      ctx.beginPath();
      ctx.arc(pin.x, pin.y, markerSize + 5, 0, 2 * Math.PI);
      ctx.strokeStyle = color;
      ctx.lineWidth = 2.5;
      ctx.stroke();
    }

    ctx.beginPath();
    ctx.arc(pin.x, pin.y, markerSize, 0, 2 * Math.PI);
    ctx.fillStyle = catalogLocation ? colors.pinEdge : color;
    ctx.strokeStyle = catalogLocation ? color : colors.pinEdge;
    ctx.lineWidth = 1.5;
    ctx.fill();
    ctx.stroke();

    if (grouped) {
      ctx.fillStyle = colors.pinEdge;
      ctx.font = 'bold 10px system-ui';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(pin.campuses.length), pin.x, pin.y);
    }
  }
}

export function GlobeMap({
  countries, selectedCode, onSelect, cities = noPlaces, selectedCityId = null, onSelectCity, campuses = noPlaces,
  selectedSchool = null, onSelectCampuses,
}) {
  const canvas = useRef(null);
  const gesture = useRef(null);
  const touchPoints = useRef(new Map());
  const detailTimer = useRef(null);
  const instructions = useId();
  const regional = countryCenters.has(selectedCode);
  const city = cities.find(place => place.id === selectedCityId);
  const showCampuses = campuses.length > 0;
  const focus = useMemo(() => regionalView(selectedCode, cities, selectedCityId, selectedSchool),
    [selectedCode, cities, selectedCityId, selectedSchool]);
  const [size, setSize] = useState(0);
  const [regionalDetail, setRegionalDetail] = useState(null);
  const { view: { center, zoom }, setView, moving, interrupt, resetView } =
    useGlobeCamera(canvas, focus, selectedCode, selectedCityId, selectedSchool?.id);
  const [dragging, setDragging] = useState(false);
  const [adjustingCamera, setAdjustingCamera] = useState(false);
  const [hover, setHover] = useState(null);
  const radius = size * globeScale * zoom;
  const projection = useMemo(() => orthographic(center)
    .scale(radius)
    .translate([size / 2, size / 2])
    .clipExtent([[-3, -3], [size + 3, size + 3]])
    .precision(moving || dragging ? .75 : .25), [center, radius, size, moving, dragging]);
  const pins = useMemo(() => {
    const places = showCampuses ? campuses : regional ? cities : countries;
    const projected = places.flatMap(place => {
      const point = regional ? cityCoordinates(place) : countryCenters.get(place.code);
      if (!point || geoDistance(center, point) >= Math.PI / 2) return [];
      const [x, y] = projection(point);
      if (x < -6 || y < -6 || x > size + 6 || y > size + 6) return [];
      return [{ place, x, y }];
    });
    if (!showCampuses) return projected;
    const groups = [];
    // Keep the representative dot on a real campus point. Nearby dots open a
    // choice list, including when their physical coordinates are identical.
    const chosen = projected.find(pin => pin.place.id === selectedSchool?.id);
    for (const pin of chosen ? [chosen, ...projected.filter(pin => pin !== chosen)] : projected) {
      const group = groups.find(item => Math.hypot(item.x - pin.x, item.y - pin.y) < 14);
      if (group) group.campuses.push(pin.place);
      else groups.push({ ...pin, campuses: [pin.place] });
    }
    return groups;
  }, [campuses, center, cities, countries, projection, regional, showCampuses, size, selectedSchool?.id]);
  const selectedPin = showCampuses ? pins.find(pin => pin.campuses.some(place => place.id === selectedSchool?.id))
    : regional ? pins.find(pin => pin.place.id === selectedCityId) : null;

  useEffect(() => {
    const element = canvas.current;
    const resize = () => setSize(element.clientWidth);
    const observer = new ResizeObserver(resize);
    observer.observe(element);
    resize();
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    setHover(null);
  }, [selectedCode, selectedCityId, selectedSchool?.id]);

  const interacting = moving || dragging || adjustingCamera;
  useEffect(() => {
    if (!regional || regionalDetail || interacting) return;
    let active = true;
    // Let the selection commit before starting the more expensive topology
    // decode. A new flight or gesture cancels this idle window.
    const timer = setTimeout(() => {
      loadRegionalDetail().then(detail => {
        if (active) setRegionalDetail(detail);
      }, () => {});
    }, 120);
    return () => { active = false; clearTimeout(timer); };
  }, [regional, regionalDetail, interacting]);

  useEffect(() => () => clearTimeout(detailTimer.current), []);

  // Use the lighter outlines during continuous input and redraw detail at rest.
  const detailForFrame = interacting ? null : regionalDetail;
  // Animation ticks already run in requestAnimationFrame. Another frame here
  // would cancel intermediate paints when React commits the next camera view.
  useLayoutEffect(() => {
    if (!size) return;
    const redraw = () => drawGlobe(canvas.current, {
      size, center, zoom, projection, pins, selectedCode, selectedPin, regional, regionalDetail: detailForFrame, interacting,
    });
    redraw();
    window.addEventListener('interoom-theme-change', redraw);
    return () => window.removeEventListener('interoom-theme-change', redraw);
  }, [center, detailForFrame, interacting, pins, projection, regional, selectedCode, selectedPin, size, zoom]);

  const deferDetail = useCallback(() => {
    if (!regional || !regionalDetail) return;
    setAdjustingCamera(true);
    clearTimeout(detailTimer.current);
    detailTimer.current = setTimeout(() => setAdjustingCamera(false), 125);
  }, [regional, regionalDetail, interacting]);

  const zoomLimit = city ? campusZoomLimit : regional ? regionalZoomLimit : worldZoomLimit;
  useEffect(() => {
    const element = canvas.current;
    let frame = 0;
    let delta = 0;
    let anchor;
    function onWheel(event) {
      if (!event.deltaY) return;
      interrupt();
      event.preventDefault();
      const bounds = element.getBoundingClientRect();
      anchor = [event.clientX - bounds.left, event.clientY - bounds.top];
      delta += wheelPixels(event.deltaY, event.deltaMode, size);
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        const step = Math.max(-160, Math.min(160, delta));
        delta = 0;
        setHover(null);
        deferDetail();
        setView(current => {
          const nextZoom = Math.max(1, Math.min(zoomLimit, current.zoom * Math.exp(-step * .0017)));
          return zoomGlobe(current, nextZoom, size, anchor);
        });
      });
    }
    element.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      element.removeEventListener('wheel', onWheel);
      cancelAnimationFrame(frame);
    };
  }, [deferDetail, size, zoomLimit, interrupt]);

  function changeZoom(direction) {
    interrupt();
    setHover(null);
    deferDetail();
    setView(current => {
      const nextZoom = regional ? current.zoom * (1.35 ** direction) : current.zoom + direction * .3;
      return { ...current, zoom: Math.max(1, Math.min(zoomLimit, Math.round(nextZoom * 100) / 100)) };
    });
  }

  function reset() {
    setHover(null);
    clearTimeout(detailTimer.current);
    setAdjustingCamera(false);
    resetView();
  }

  function hitTest(event) {
    const bounds = canvas.current.getBoundingClientRect();
    const x = event.clientX - bounds.left;
    const y = event.clientY - bounds.top;
    if (!size || x < 0 || y < 0 || x > size || y > size) return null;

    let closest;
    let minDistance = event.pointerType === 'touch' ? 22 : 12;
    for (const pin of pins) {
      const distance = Math.hypot(pin.x - x, pin.y - y);
      if (distance >= minDistance) continue;
      closest = pin;
      minDistance = distance;
    }

    if (!regional && !closest && Math.hypot(x - size / 2, y - size / 2) <= radius) {
      const point = projection.invert([x, y]);
      const place = countries.find(country => {
        const shape = countryShapes.get(country.code);
        return shape && geoContains(shape, point);
      });
      if (place) closest = { place };
    }
    return closest ? { ...closest, x, y } : null;
  }

  function pinchPoints() {
    const [a, b] = touchPoints.current.values();
    const bounds = canvas.current.getBoundingClientRect();
    return {
      distance: Math.hypot(a.x - b.x, a.y - b.y),
      anchor: [(a.x + b.x) / 2 - bounds.left, (a.y + b.y) / 2 - bounds.top],
    };
  }

  function startPointer(event) {
    if (event.button !== 0) return;
    interrupt();
    if (event.pointerType === 'touch') {
      if (touchPoints.current.size === 2) return;
      touchPoints.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
      event.currentTarget.setPointerCapture(event.pointerId);
      if (touchPoints.current.size === 2) {
        gesture.current = { pinch: pinchPoints(), view: { center, zoom } };
        setDragging(true);
        setHover(null);
        return;
      }
    } else if (gesture.current) return;
    gesture.current = { id: event.pointerId, x: event.clientX, y: event.clientY, center, moved: false };
    event.currentTarget.setPointerCapture(event.pointerId);
    setHover(null);
  }

  function movePointer(event) {
    const active = gesture.current;
    if (touchPoints.current.has(event.pointerId)) {
      touchPoints.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
      if (active?.pinch) {
        const current = pinchPoints();
        const nextZoom = Math.max(1, Math.min(zoomLimit, active.view.zoom * current.distance / Math.max(active.pinch.distance, 1)));
        setView(zoomGlobe(active.view, nextZoom, size, active.pinch.anchor, current.anchor));
        return;
      }
    }
    if (!active) {
      if (!moving && event.pointerType === 'mouse') setHover(hitTest(event));
      return;
    }
    if (active.id !== event.pointerId || !radius) return;
    const dx = event.clientX - active.x;
    const dy = event.clientY - active.y;
    if (!active.moved && Math.hypot(dx, dy) < 5) return;
    active.moved = true;
    setDragging(true);
    const latitudeScale = Math.max(.25, Math.cos(active.center[1] * Math.PI / 180));
    const nextCenter = shiftCenter(active.center, -dx * 85 / (radius * latitudeScale), dy * 85 / radius);
    setView(current => ({ ...current, center: nextCenter }));
  }

  function endPointer(event) {
    const active = gesture.current;
    const removedTouch = touchPoints.current.delete(event.pointerId);
    if (active?.pinch && removedTouch) {
      const [remaining] = touchPoints.current;
      gesture.current = remaining ? { id: remaining[0], ...remaining[1], center, moved: true } : null;
      setDragging(false);
      return;
    }
    if (active?.id !== event.pointerId) return;
    gesture.current = null;
    setDragging(false);
    if (event.type === 'pointerup' && !active.moved) {
      const hit = hitTest(event);
      if (!hit) return;
      if (hit.campuses) onSelectCampuses?.(hit.campuses);
      else if (regional) onSelectCity?.(hit.place.id);
      else onSelect(hit.place.code);
    }
  }

  function handleKey(event) {
    const directions = { ArrowLeft: [-12, 0], ArrowRight: [12, 0], ArrowUp: [0, 12], ArrowDown: [0, -12] };
    if (Object.hasOwn(directions, event.key)) {
      interrupt();
      event.preventDefault();
      setHover(null);
      deferDetail();
      const [dx, dy] = directions[event.key];
      setView(current => {
        const latitudeScale = Math.max(.25, Math.cos(current.center[1] * Math.PI / 180));
        return { ...current, center: shiftCenter(current.center, dx / (current.zoom * latitudeScale), dy / current.zoom) };
      });
    } else if (event.key === 'Home') {
      event.preventDefault();
      reset();
    }
  }

  const tooltipMargin = Math.min(103, size / 2);
  const label = hover || selectedPin;
  const tooltip = hover?.campuses?.length > 1 ? `${hover.campuses.length} nearby campuses`
    : !hover && selectedSchool ? selectedSchool.label : label?.place.label;
  const keyboardSelection = selectedCityId !== null
    ? 'Choose a campus from the list, or return to the country view to choose a different city.'
    : `Choose a ${regional ? 'city' : 'country'} from the list.`;
  return <div className="student-globe-map" data-moving={moving || undefined}>
    <p id={instructions} className="sr-only">Drag or use the arrow keys to rotate. Use the mouse wheel, pinch, or the buttons to zoom. Press Home to reset. {keyboardSelection}</p>
    <canvas ref={canvas} width="300" height="300" role="region" tabIndex={0}
      aria-label="Interactive student globe" aria-describedby={instructions}
      className={dragging ? 'student-globe-dragging' : hover ? 'student-globe-country' : undefined}
      onKeyDown={handleKey} onPointerDown={startPointer} onPointerMove={movePointer}
      onPointerUp={endPointer} onPointerCancel={endPointer} onLostPointerCapture={endPointer}
      onPointerLeave={() => setHover(null)} />
    {label && !dragging && !moving && <span className={['student-globe-tooltip', !hover && 'student-globe-city-label', label.campuses && 'student-globe-campus-label'].filter(Boolean).join(' ')} aria-hidden="true" style={{
      left: Math.max(tooltipMargin, Math.min(size - tooltipMargin, label.x)),
      top: Math.max(label.y - 38, 5),
    }}>{tooltip}</span>}
    <div className="student-globe-map-controls" role="group" aria-label="Globe controls">
      <button type="button" aria-label="Zoom in" title="Zoom in" onClick={() => changeZoom(1)} disabled={zoom >= zoomLimit}><Plus size={17} aria-hidden="true" /></button>
      <button type="button" aria-label="Zoom out" title="Zoom out" onClick={() => changeZoom(-1)} disabled={zoom <= 1}><Minus size={17} aria-hidden="true" /></button>
      <button type="button" aria-label="Reset globe" title="Reset globe" onClick={reset}><RotateCcw size={15} aria-hidden="true" /></button>
    </div>
  </div>;
}
