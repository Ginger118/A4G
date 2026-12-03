import {cloneElement, useLayoutEffect, useRef, useState, type HTMLAttributes, type ReactElement} from 'react';

type Surface = ReactElement<HTMLAttributes<HTMLElement>>;
type Props = {children: Surface | false | null};

// Keep the last rendered surface for its exit, with all interaction disabled immediately.
export function MotionPresence({children}: Props) {
  const last = useRef<Surface | null>(null);
  const [retained, setRetained] = useState(false);
  const open = Boolean(children);
  useLayoutEffect(() => {
    if (children) last.current = children;
  }, [children]);
  useLayoutEffect(() => {
    if (open) {
      setRetained(true);
      return;
    }
    function release() {
      last.current = null;
      setRetained(false);
    }
    if (!last.current || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      release();
      return;
    }
    const timer = window.setTimeout(release, 120);
    return () => window.clearTimeout(timer);
  }, [open]);
  if (children) return children;
  const exiting = retained && last.current;
  return exiting && cloneElement(exiting, {
    inert: true,
    'aria-hidden': true,
    className: (exiting.props.className ?? '') + ' motion-exit',
  });
}
