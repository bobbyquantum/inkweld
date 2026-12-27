import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';

import {
  PLAN_TEXTS_MAP_KEY,
  readPlanRows,
  withPlanTexts,
  writePlanRows,
} from '../src/plan-texts';

interface Page {
  id: string;
  type: string;
  customTitle?: string;
  customContent?: string;
}

interface Plan {
  id: string;
  author: string;
  updatedAt: string;
  items: Page[];
}

const thanks = (customContent?: string): Page => ({
  id: 'thanks',
  type: 'backmatter',
  ...(customContent === undefined ? {} : { customContent }),
});

const plan = (patch: Partial<Plan> = {}): Plan => ({
  id: 'epub',
  author: 'Ann',
  updatedAt: 'monday',
  items: [{ id: 'chapter', type: 'element' }, thanks()],
  ...patch,
});

const rowsOf = (doc: Y.Doc) => doc.getArray<Plan>('publishPlans');
const textsOf = (doc: Y.Doc) => doc.getMap<string>(PLAN_TEXTS_MAP_KEY);
const read = (doc: Y.Doc): Plan[] => readPlanRows(rowsOf(doc), textsOf(doc));

function write(doc: Y.Doc, plans: Plan[]): void {
  doc.transact(() => writePlanRows(rowsOf(doc), textsOf(doc), plans));
}

/** Change the only plan, as the app does: read it, and hand all of it back. */
function change(doc: Y.Doc, patch: Partial<Plan>): void {
  write(doc, [{ ...read(doc)[0], updatedAt: 'tuesday', ...patch }]);
}

const typeThanks = (doc: Y.Doc, text: string): void =>
  change(doc, {
    items: read(doc)[0].items.map((page) =>
      page.id === 'thanks' ? { ...page, customContent: text } : page,
    ),
  });

const thanksIn = (doc: Y.Doc): string | undefined =>
  read(doc)[0].items.find((page) => page.id === 'thanks')?.customContent;

function sync(...docs: Y.Doc[]): void {
  for (const from of docs) {
    for (const to of docs) {
      if (from !== to) Y.applyUpdate(to, Y.encodeStateAsUpdate(from));
    }
  }
}

/** Two synced devices with one plan. Yjs breaks ties by their client ids. */
function twoDevices(clients: number[]): [Y.Doc, Y.Doc] {
  const [a, b] = clients.map((clientID) => {
    const doc = new Y.Doc();
    doc.clientID = clientID;
    return doc;
  });
  write(a, [plan()]);
  sync(a, b);
  return [a, b];
}

describe('plans with texts', () => {
  it('hands out what was handed in', () => {
    const doc = new Y.Doc();
    const plans = [
      plan({ items: [{ ...thanks('To Mira.'), customTitle: 'Thanks' }] }),
      plan({ id: 'pdf', items: [thanks('')] }),
    ];
    write(doc, plans);
    expect(read(doc)).toEqual(plans);
    expect(rowsOf(doc).toArray()[0].items).toEqual([thanks()]);
  });

  for (const clients of [
    [1, 2],
    [2, 1],
  ]) {
    describe(`on devices with client ids ${clients.join(' and ')}`, () => {
      it('keeps a text and a setting that were changed at the same moment', () => {
        const [a, b] = twoDevices(clients);
        typeThanks(a, 'To Mira, who counted the lighthouses.');
        change(b, { author: 'Anna Lindqvist' });
        sync(a, b);
        for (const doc of [a, b]) {
          expect(thanksIn(doc)).toBe('To Mira, who counted the lighthouses.');
          expect(read(doc)[0].author).toBe('Anna Lindqvist');
        }
      });

      it('keeps a longer text that was there before', () => {
        const [a, b] = twoDevices(clients);
        typeThanks(a, 'To Mira.');
        sync(a, b);
        typeThanks(a, 'To Mira and Tom.');
        change(b, { items: [...read(b)[0].items].reverse() });
        sync(a, b);
        expect(thanksIn(b)).toBe('To Mira and Tom.');
        expect(read(a)[0].items.map((page) => page.id)).toEqual([
          'thanks',
          'chapter',
        ]);
      });

      it.each([
        ['the plan', () => []],
        ['the page', ([epub]: Plan[]) => [{ ...epub, items: [epub.items[0]] }]],
      ])(
        'keeps the text if %s is deleted while the plan is changed elsewhere',
        (_what, without) => {
          const [a, b] = twoDevices(clients);
          typeThanks(a, 'To Mira.');
          sync(a, b);
          write(a, without(read(a)));
          change(b, { author: 'Anna' });
          sync(a, b);
          expect(read(a)).toEqual(read(b));
          const [epub] = read(a);
          // Either row may win, but the page never comes back empty.
          const page = epub.items.find(({ id }) => id === 'thanks');
          if (epub.author === 'Anna') {
            expect(page?.customContent).toBe('To Mira.');
          } else {
            expect(page).toBeUndefined();
          }
        },
      );
    });
  }

  it('leaves the row alone while somebody types', () => {
    const doc = new Y.Doc();
    write(doc, [plan()]);
    let changes = 0;
    rowsOf(doc).observe(() => changes++);
    typeThanks(doc, 'T');
    typeThanks(doc, 'To');
    expect(changes).toBe(0);
    expect(thanksIn(doc)).toBe('To');
  });

  it('writes nothing when nothing changed', () => {
    const doc = new Y.Doc();
    write(doc, [plan({ items: [thanks('To Mira.')] })]);
    let updates = 0;
    doc.on('update', () => updates++);
    write(doc, read(doc));
    expect(updates).toBe(0);
  });

  it('keeps an emptied text empty', () => {
    const doc = new Y.Doc();
    write(doc, [plan({ items: [thanks('To Mira.')] })]);
    typeThanks(doc, '');
    expect(thanksIn(doc)).toBe('');
  });

  it('no longer shows the texts of a page or a plan that is deleted', () => {
    const doc = new Y.Doc();
    write(doc, [
      plan({ items: [thanks('One'), { ...thanks('Two'), id: 'about' }] }),
      plan({ id: 'pdf', items: [thanks('Three')] }),
    ]);
    const [epub, pdf] = read(doc);
    write(doc, [{ ...epub, items: [epub.items[1]] }, pdf]);
    expect(read(doc)).toEqual([{ ...epub, items: [epub.items[1]] }, pdf]);
    write(doc, [read(doc)[0]]);
    expect(read(doc)).toEqual([{ ...epub, items: [epub.items[1]] }]);
  });

  it('keeps a text that a page is handed in without', () => {
    const doc = new Y.Doc();
    write(doc, [plan({ items: [thanks('To Mira.')] })]);
    change(doc, { items: [thanks()] });
    expect(thanksIn(doc)).toBe('To Mira.');
  });
});

describe('a text that was typed before the texts were stored apart', () => {
  function oldPlan(doc: Y.Doc): void {
    rowsOf(doc).insert(0, [plan({ items: [thanks('To Mira.')] })]);
  }

  it('counts, and stays where it is while other things change', () => {
    const doc = new Y.Doc();
    oldPlan(doc);
    change(doc, { author: 'Anna' });
    expect(thanksIn(doc)).toBe('To Mira.');
    expect(textsOf(doc).size).toBe(0);
  });

  it('is replaced by what is typed now', () => {
    const doc = new Y.Doc();
    oldPlan(doc);
    typeThanks(doc, 'To Tom.');
    expect(thanksIn(doc)).toBe('To Tom.');
    expect(rowsOf(doc).toArray()[0].items).toEqual([thanks()]);
  });
});

it('takes plans as they come', () => {
  const doc = new Y.Doc();
  const odd = [
    { id: 'no-items' },
    { id: 'no-list', items: 'three' },
    { items: [thanks('A plan without an id')] },
    {
      id: 'no-page-id',
      items: [{ customContent: 'One' }, { customContent: 'Two' }],
    },
  ] as unknown as Plan[];
  write(doc, odd);
  expect(read(doc)).toEqual(odd);
  expect(textsOf(doc).size).toBe(0);
  expect(withPlanTexts(null, textsOf(doc))).toBeNull();
});
