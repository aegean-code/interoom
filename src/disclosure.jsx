import React, { useLayoutEffect, useRef, useState } from 'react';

// Close access to the branch immediately. Keep the last layout only until
// the grid transition ends, then release the branch's requests and listeners.
export function Disclosure({ open, id, children }) {
  const panel = useRef(null);
  const [retained, setRetained] = useState(open);
  useLayoutEffect(() => {
    if (open || !retained) {
      setRetained(open);
      return;
    }
    const transitions = panel.current.getAnimations?.() ?? [];
    if (!transitions.length) {
      setRetained(false);
      return;
    }
    let current = true;
    Promise.allSettled(transitions.map(item => item.finished)).then(() => {
      if (current) setRetained(false);
    });
    return () => { current = false; };
  }, [open, retained]);

  return <div id={id} ref={panel} className="discussion-disclosure" data-open={open} inert={!open} aria-hidden={!open}>
    <div>{(open || retained) && children}</div>
  </div>;
}
