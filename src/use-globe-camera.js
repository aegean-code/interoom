import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { cameraFrame, comfortablyVisible } from './globe-camera';
import { milliseconds, motionAllowed, useMotionVisible } from './motion';

export function useGlobeCamera(canvas, focus, code, cityId, campusId) {
  const [view, setView] = useState(focus);
  const [moving, setMoving] = useState(false);
  const visible = useMotionVisible(canvas);
  const current = useRef(view);
  const flight = useRef(null);
  const selection = useRef(null);
  useLayoutEffect(() => { current.current = view; }, [view]);

  const interrupt = useCallback(() => {
    if (!flight.current) return;
    cancelAnimationFrame(flight.current.frame);
    flight.current = null;
    setMoving(false);
  }, []);

  const moveTo = useCallback(target => {
    interrupt();
    const start = current.current;
    if (!visible || !motionAllowed() || (start.zoom === target.zoom &&
      start.center.every((v, i) => v === target.center[i]))) {
      setView(target);
      return;
    }
    const duration = milliseconds(getComputedStyle(canvas.current).getPropertyValue('--motion-globe'), 760);
    const began = performance.now();
    const trip = { target };
    flight.current = trip;
    setMoving(true);
    function tick(time) {
      if (flight.current !== trip) return;
      const t = duration ? (time - began) / duration : 1;
      if (t >= 1 || !motionAllowed()) {
        setView(trip.target);
        interrupt();
        return;
      }
      setView(cameraFrame(start, trip.target, t));
      trip.frame = requestAnimationFrame(tick);
    }
    trip.frame = requestAnimationFrame(tick);
  }, [canvas, interrupt, visible]);

  useLayoutEffect(() => {
    if (!visible && flight.current) {
      setView(flight.current.target);
      interrupt();
    }
  }, [visible, interrupt]);
  useLayoutEffect(() => () => cancelAnimationFrame(flight.current?.frame), []);

  useLayoutEffect(() => {
    const last = selection.current;
    selection.current = { code, cityId, campusId };
    if (!last) return;
    // Background refreshes must never undo a drag or a custom zoom.
    if (last.code === code && last.cityId === cityId) {
      if (last.campusId === campusId) {
        // City data can arrive during the country flight. Fit outlying pins
        // without restarting the clock or moving a camera the user took over.
        if (flight.current && code && !cityId) flight.current.target = focus;
        return;
      }
      if (campusId && comfortablyVisible(flight.current?.target ?? current.current, focus.center)) return;
    }
    moveTo(focus);
  }, [code, cityId, campusId, moveTo, focus]);

  return { view, setView, moving, interrupt, resetView: () => moveTo(focus) };
}
