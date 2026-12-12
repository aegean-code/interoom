import { useEffect, useState } from 'react';

// A CSS minifier can turn 760ms into .76s without changing its meaning.
export function milliseconds(value, fallback) {
  const match = /^(\d*\.?\d+)(ms|s)$/.exec(value.trim());
  return match ? Number(match[1]) * (match[2] === 's' ? 1000 : 1) : fallback;
}

export function motionAllowed() {
  return !document.hidden && document.documentElement.dataset.motion !== 'reduce'
    && !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

// Offscreen artwork keeps its phase. A hidden page or a preference change also
// interrupts JS motion, even if the element remains in the viewport.
export function useMotionVisible(ref) {
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const media = window.matchMedia('(prefers-reduced-motion: reduce)');
    let inView = true;
    const update = () => setVisible(inView && motionAllowed());
    const observer = new IntersectionObserver(([entry]) => {
      inView = entry.isIntersecting;
      update();
    });
    observer.observe(ref.current);
    update();
    media.addEventListener('change', update);
    window.addEventListener('interoom-motion-change', update);
    document.addEventListener('visibilitychange', update);
    return () => {
      observer.disconnect();
      media.removeEventListener('change', update);
      window.removeEventListener('interoom-motion-change', update);
      document.removeEventListener('visibilitychange', update);
    };
  }, [ref]);
  return visible;
}
