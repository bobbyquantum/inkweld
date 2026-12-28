import { TestBed } from '@angular/core/testing';
import { type CanvasObject } from '@models/canvas.model';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { translocoTestProvider } from '../../../../../../testing/transloco-test-provider';
import { CanvasObjectListComponent } from './canvas-object-list.component';

const placed = {
  layerId: 'l1',
  x: 0,
  y: 0,
  rotation: 0,
  scaleX: 1,
  scaleY: 1,
  visible: true,
  locked: false,
};

const stroke = (id: string): CanvasObject => ({
  ...placed,
  id,
  type: 'path',
  points: [0, 0, 10, 10],
  stroke: '#000',
  strokeWidth: 2,
  closed: false,
  tension: 0,
});

const map: CanvasObject = {
  ...placed,
  id: 'map',
  type: 'image',
  src: 'media://map.png',
  width: 100,
  height: 100,
};

const title: CanvasObject = {
  ...placed,
  id: 'title',
  type: 'text',
  text: 'The Silver Vales',
  fontSize: 16,
  fontFamily: 'Arial',
  fontStyle: 'normal',
  fill: '#000',
  width: 0,
  align: 'left',
};

const lake: CanvasObject = {
  ...placed,
  id: 'lake',
  type: 'shape',
  shapeType: 'ellipse',
  width: 50,
  height: 50,
  fill: '#fff',
  stroke: '#000',
  strokeWidth: 1,
};

/** This many strokes, s1 at the bottom of the layer. */
const strokes = (count: number) =>
  Array.from({ length: count }, (_, i) => stroke(`s${i + 1}`));

/** Every observer that was made, the last one is the one in use. */
const observers: {
  tell: (seen: Element[], gone?: Element[]) => void;
  observed: Element[];
  options?: IntersectionObserverInit;
  disconnected: boolean;
}[] = [];

function create(objects: CanvasObject[], selected: string[] = []) {
  TestBed.configureTestingModule({
    imports: [translocoTestProvider(), CanvasObjectListComponent],
  });
  const scroller = document.createElement('aside');
  const fixture = TestBed.createComponent(CanvasObjectListComponent);
  const show = (shown: CanvasObject[]) => {
    fixture.componentRef.setInput('objects', shown);
    fixture.detectChanges();
  };
  fixture.componentRef.setInput('scroller', scroller);
  fixture.componentRef.setInput('selectedIds', new Set(selected));
  show(objects);

  const host = fixture.nativeElement as HTMLElement;
  const find = <T extends HTMLElement>(id: string, within = host) => [
    ...within.querySelectorAll<T>(`[data-testid="${id}"]`),
  ];
  const rows = () => find('object-item');
  /** The place of each drawn row in the whole list. */
  const places = () =>
    rows().map(row => Number(row.getAttribute('aria-posinset')));
  /** The panel is scrolled: these blocks come near, those are left behind. */
  const scroll = (seen: Element[], gone: Element[] = []) => {
    observers.at(-1)!.tell(seen, gone);
    fixture.detectChanges();
  };
  return { fixture, scroller, host, find, rows, places, show, scroll };
}

/** The numbers from one to the other. */
const range = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => from + i);

describe('CanvasObjectListComponent', () => {
  beforeEach(() => {
    observers.length = 0;
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        private readonly record;

        constructor(
          callback: (entries: Partial<IntersectionObserverEntry>[]) => void,
          options?: IntersectionObserverInit
        ) {
          this.record = {
            tell: (seen: Element[], gone: Element[] = []) =>
              callback([
                ...seen.map(target => ({ target, isIntersecting: true })),
                ...gone.map(target => ({ target, isIntersecting: false })),
              ]),
            observed: [] as Element[],
            options,
            disconnected: false,
          };
          observers.push(this.record);
        }

        observe(element: Element) {
          this.record.observed.push(element);
        }

        disconnect() {
          this.record.disconnected = true;
        }
      }
    );
  });

  afterEach(() => vi.unstubAllGlobals());

  it('shows what each object is, and its name if it has one', () => {
    const { rows, find } = create([
      { ...map, isBackground: true },
      map,
      title,
      stroke('s1'),
      lake,
      { ...lake, name: 'Mirror Lake' },
    ]);
    expect(
      rows().map(row => [
        row.querySelector('.object-icon')!.textContent,
        row.querySelector('.object-name')!.textContent,
      ])
    ).toEqual([
      ['wallpaper', 'Background'],
      ['image', 'Image'],
      ['title', 'The Silver Vales'],
      ['draw', 'Drawing'],
      ['crop_square', 'Ellipse'],
      ['crop_square', 'Mirror Lake'],
    ]);
    expect(find('objects-empty')).toHaveLength(0);
  });

  it('says that there is nothing on the layer', () => {
    const { host, find, rows } = create([]);
    expect(find('objects-empty')).toHaveLength(1);
    expect(rows()).toHaveLength(0);
    expect(host.querySelector('[role="listbox"]')).toBeNull();
  });

  it('marks what is selected and what is locked', () => {
    const { rows, find } = create(
      [title, { ...lake, locked: true }, stroke('s1')],
      ['title', 's1']
    );
    expect(rows().map(row => row.getAttribute('aria-selected'))).toEqual([
      'true',
      'false',
      'true',
    ]);
    expect(rows().map(row => row.classList.contains('selected'))).toEqual([
      true,
      false,
      true,
    ]);
    expect(rows().map(row => find('object-locked', row).length)).toEqual([
      0, 1, 0,
    ]);
  });

  it('reports a click, the bin and the background button, each by itself', () => {
    const { fixture, rows, find } = create([map, title]);
    const said: string[] = [];
    const { picked, deleted, backgroundToggled } = fixture.componentInstance;
    picked.subscribe(id => said.push(`picked ${id}`));
    deleted.subscribe(id => said.push(`deleted ${id}`));
    backgroundToggled.subscribe(id => said.push(`toggled ${id}`));

    rows()[1].click();
    rows()[0].dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    find('object-delete-button')[1].click();
    // Only a picture can be a background.
    expect(find('object-background-toggle')).toHaveLength(1);
    find('object-background-toggle')[0].click();

    expect(said).toEqual([
      'picked title',
      'picked map',
      'deleted title',
      'toggled map',
    ]);
  });

  it('draws a list of a hundred from end to end', () => {
    const { places } = create(strokes(100));
    expect(places()).toEqual(range(1, 100));
    expect(observers).toHaveLength(0);
  });

  it('draws only the rows of a long list that are near', () => {
    const { rows, places, scroll, scroller } = create(strokes(1010));
    const { observed, options } = observers[0];
    expect(options?.root).toBe(scroller);
    // Each block has the height of its rows, so the panel scrolls all the way.
    expect(observed).toHaveLength(41);
    expect((observed[0] as HTMLElement).style.height).toBe('900px');
    expect((observed[40] as HTMLElement).style.height).toBe('360px');
    expect(rows()).toHaveLength(0);

    scroll([observed[0], observed[1]]);
    expect(places()).toEqual(range(1, 50));
    expect(rows()[0].getAttribute('aria-setsize')).toBe('1010');

    scroll([observed[2]], [observed[0]]);
    expect(places()).toEqual(range(26, 75));
    scroll([observed[40]], [observed[1], observed[2]]);
    expect(places()).toEqual(range(1001, 1010));
  });

  it('keeps the row with the keyboard, and the rows that Tab goes to next', () => {
    const { fixture, rows, places, scroll } = create(strokes(200));
    const { observed } = observers[0];
    scroll([observed[3]]);
    rows()[5].dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
    fixture.detectChanges();
    expect(places()).toEqual(range(51, 125));

    scroll([observed[7]], [observed[3]]);
    expect(places()).toEqual([...range(51, 125), ...range(176, 200)]);
  });

  it('keeps the rows that stay when a stroke is added', () => {
    const drawn = strokes(125);
    const { rows, places, show, scroll } = create(drawn);
    scroll([observers[0].observed[4]]);
    const before = rows();
    expect(before).toHaveLength(25);

    // The new stroke starts a block of its own.
    show([...drawn, stroke('s126')]);
    expect(rows()).toEqual(before);
    expect(observers).toHaveLength(2);
    expect(observers[0].disconnected).toBe(true);
    expect(observers[1].observed).toHaveLength(6);

    scroll([observers[1].observed[5]]);
    expect(rows().slice(0, 25)).toEqual(before);
    expect(places()).toEqual(range(101, 126));
  });

  it('draws all of a list that has become short', () => {
    const { places, show } = create(strokes(101));
    expect(places()).toEqual([]);
    show(strokes(99));
    expect(places()).toEqual(range(1, 99));
    expect(observers.map(observer => observer.disconnected)).toEqual([true]);
  });
});
