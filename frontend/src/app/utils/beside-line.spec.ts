import { besideLine, type BesideLineStyle } from './beside-line';

/** A phone held upright, with the keyboard closed. */
const PHONE = { top: 0, height: 780, width: 412 };
const WINDOW = { width: 320, height: 400 };

const lineAt = (y: number, left = 40) => ({ left, top: y, bottom: y + 20 });

/** The first and the last pixel that a window of this height would cover. */
function covers(place: BesideLineStyle, contentHeight: number) {
  const height = Math.min(contentHeight, parseFloat(place['max-height']));
  const top = parseFloat(place.top);
  return place.translate === 'none'
    ? { first: top, last: top + height }
    : { first: top - height, last: top };
}

describe('besideLine', () => {
  it('goes below the line where there is room', () => {
    expect(besideLine(lineAt(100), WINDOW, PHONE)).toEqual({
      left: '40px',
      top: '124px',
      'max-height': '400px',
      translate: 'none',
    });
  });

  it('goes above the line where there is more room', () => {
    expect(besideLine(lineAt(600), WINDOW, PHONE)).toEqual({
      left: '40px',
      top: '596px',
      'max-height': '400px',
      translate: '0px -100%',
    });
  });

  it('stays below when neither side has all the room, but this one more', () => {
    const place = besideLine(lineAt(200), WINDOW, { ...PHONE, height: 480 });
    expect(place.top).toBe('224px');
    expect(place['max-height']).toBe('248px');
  });

  it('stays below a line where it fits, however much room is above', () => {
    const menu = { width: 280, height: 90 };
    expect(besideLine(lineAt(500), menu, PHONE).top).toBe('524px');
  });

  it('uses the room of a page that was moved up for the keyboard', () => {
    const page = { top: 300, height: 328, width: 390 };
    const place = besideLine(lineAt(340), WINDOW, page);
    expect(place.top).toBe('364px');
    expect(place['max-height']).toBe('256px');
  });

  it('keeps the distance it is asked for', () => {
    expect(besideLine(lineAt(100), WINDOW, PHONE, 24).top).toBe('144px');
    expect(besideLine(lineAt(600), WINDOW, PHONE, 24).top).toBe('576px');
  });

  it.each([
    [-50, 8],
    [40, 40],
    [300, 84],
  ])('stays between the sides of the page for a line at %s', (left, at) => {
    expect(besideLine(lineAt(100, left), WINDOW, PHONE).left).toBe(`${at}px`);
  });

  it('begins at the left edge when the page is too narrow for it', () => {
    const page = { ...PHONE, width: 300 };
    expect(besideLine(lineAt(100, 90), WINDOW, page).left).toBe('8px');
  });

  it('goes over the line when a phone held sideways leaves no room', () => {
    const place = besideLine(lineAt(80), WINDOW, { ...PHONE, height: 190 });
    expect(place.top).toBe('8px');
    expect(place['max-height']).toBe('174px');
    expect(place.translate).toBe('none');
  });

  it('needs no more room than its content ever takes', () => {
    const menu = { width: 280, height: 90 };
    const place = besideLine(lineAt(60), menu, { ...PHONE, height: 200 }, 0);
    expect(place.top).toBe('80px');
  });

  it.each([
    ['an open keyboard', { top: 0, height: 480, width: 412 }],
    ['a page moved up for the keyboard', { top: 300, height: 328, width: 390 }],
    ['a phone held sideways', { top: 0, height: 150, width: 800 }],
    ['a laptop', { top: 0, height: 640, width: 1366 }],
  ])('never leaves what can be seen with %s', (_, area) => {
    for (let y = -40; y < 700; y += 7) {
      for (const contentHeight of [60, 200, 400, 900]) {
        const place = besideLine(lineAt(y), WINDOW, area);
        const { first, last } = covers(place, contentHeight);
        expect(first).toBeGreaterThanOrEqual(area.top + 8);
        expect(last).toBeLessThanOrEqual(area.top + area.height - 8);
      }
    }
  });
});
