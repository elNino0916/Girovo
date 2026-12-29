// A spring's way from 0 to 1, as the CSS easing linear() takes it: past the
// end and back, the less damped the livelier. For what moves on the iPhone
// (mobile/bridges/press.ts, components/ui/leave.ts); app/ios-controls.css
// has the same curves written out.

/** What is left of the swing once the time is up. */
const REST = 0.004;

export function springPoints(damping: number, steps = 40): number[] {
  const w = Math.log(1 / REST) / damping;
  const wd = w * Math.sqrt(1 - damping * damping);
  return Array.from({ length: steps + 1 }, (_, i) => {
    if (i === steps) return 1;
    const t = i / steps;
    return 1 - Math.exp(-damping * w * t) * (Math.cos(wd * t) + ((damping * w) / wd) * Math.sin(wd * t));
  });
}

export const springCurve = (damping: number): string =>
  `linear(${springPoints(damping).map((v) => Number(v.toFixed(4))).join(', ')})`;

/** The same for WebKit before 17.2, which has no linear(). */
const PLAIN = 'cubic-bezier(0.34, 1.4, 0.64, 1)';

export const springEasing = (damping: number): string =>
  typeof CSS !== 'undefined' && CSS.supports('transition-timing-function', 'linear(0, 1)') ? springCurve(damping) : PLAIN;
