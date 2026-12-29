import { describe, expect, it } from 'vitest';

import { wheelZoomFactor } from './wheel-zoom';

const STEP = 1.1;
const pixels = (deltaY: number) =>
  wheelZoomFactor({ deltaY, deltaMode: WheelEvent.DOM_DELTA_PIXEL }, STEP);

describe('wheelZoomFactor', () => {
  it.each([-10, -53, -100, -240])(
    'zooms in one step for a notch of %i px',
    deltaY => expect(pixels(deltaY)).toBeCloseTo(STEP)
  );

  it('zooms back out by the same step', () => {
    expect(pixels(-120) * pixels(120)).toBeCloseTo(1);
  });

  it('counts a notch that is given in lines', () => {
    const lines = { deltaY: 3, deltaMode: WheelEvent.DOM_DELTA_LINE };
    expect(wheelZoomFactor(lines, STEP)).toBeCloseTo(1 / STEP);
  });

  it('follows two fingers that spread by a quarter on a trackpad', () => {
    // Browsers report -100 * ln(change) for every frame of such a pinch.
    const frame = -100 * Math.log(1.25 ** (1 / 24));
    let zoom = 1;
    for (let i = 0; i < 24; i++) zoom *= pixels(frame);
    expect(zoom).toBeGreaterThan(1.22);
    expect(zoom).toBeLessThan(1.27);
  });

  it('stays when the wheel only moves sideways', () => {
    expect(pixels(0)).toBeCloseTo(1);
  });
});
