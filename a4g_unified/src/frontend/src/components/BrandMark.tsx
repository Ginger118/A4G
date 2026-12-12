import { useEffect, useRef } from 'react';
import './brand-mark.css';

export default function BrandMark() {
  const mark = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
    const bars = Array.from(mark.current?.children ?? []);
    let animations: Animation[] = [];

    function updateMotion() {
      animations.forEach(animation => animation.cancel());
      animations = [];
      if (motion.matches) return;
      animations = bars.map((bar, index) => {
        const enter = 0.008 + index * 0.014;
        const leave = 0.9 + (bars.length - 1 - index) * 0.014;
        const hidden = { opacity: 0, translate: '-8px -9px' };
        const resting = { opacity: 1, translate: '0px 0px' };
        const gone = { opacity: 0, translate: '-8px 8px' };
        return bar.animate([
          { ...hidden, offset: 0 },
          { ...hidden, offset: enter, easing: 'ease-out' },
          { opacity: 1, translate: '1px 1px', offset: enter + 0.035 },
          { ...resting, offset: enter + 0.05 },
          { ...resting, offset: leave, easing: 'ease-in' },
          { ...gone, offset: leave + 0.035 },
          { ...gone, offset: 1 }
        ], { duration: 8000, iterations: Infinity });
      });
    }

    updateMotion();
    motion.addEventListener('change', updateMotion);
    return () => {
      motion.removeEventListener('change', updateMotion);
      animations.forEach(animation => animation.cancel());
    };
  }, []);

  return <span className="sequence-mark" ref={mark} aria-hidden="true"><i/><i/><i/></span>;
}
