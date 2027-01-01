import { TestBed } from '@angular/core/testing';
import { KeyboardFocusService } from '@services/core/keyboard-focus.service';
import type { OpenBook } from '@services/publish/typst.service';
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  type Mock,
  vi,
} from 'vitest';

import { translocoTestProvider } from '../../../testing/transloco-test-provider';
import { createOpenBook } from '../../../testing/typst.mock';
import { stubViewObservers } from '../../../testing/view-observers';
import { BookPagesComponent } from './book-pages.component';

describe('BookPagesComponent', () => {
  let observers: ReturnType<typeof stubViewObservers>;

  beforeEach(() => {
    vi.useFakeTimers();
    observers = stubViewObservers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  function show(book: OpenBook) {
    TestBed.configureTestingModule({
      imports: [translocoTestProvider(), BookPagesComponent],
    });
    const fixture = TestBed.createComponent(BookPagesComponent);
    const open = (shown: OpenBook) => {
      fixture.componentRef.setInput('book', shown);
      fixture.detectChanges();
    };
    open(book);

    const host = fixture.nativeElement as HTMLElement;
    const places = () => [
      ...host.querySelectorAll<HTMLElement>('[data-testid="book-page"]'),
    ];
    /** Pages come near, and others are left behind. */
    const pass = (seen: number[], gone: number[] = []) =>
      observers.at(-1)!.tell(
        seen.map(page => places()[page]),
        gone.map(page => places()[page])
      );
    /** This much time goes by. */
    const wait = async (time: number) => {
      await vi.advanceTimersByTimeAsync(time);
      fixture.detectChanges();
    };
    const stopAt = async (seen: number[], gone: number[] = []) => {
      pass(seen, gone);
      await wait(100);
    };
    /** The pages that are drawn, by their number. */
    const drawn = () =>
      places().flatMap((place, page) =>
        place.querySelector('svg') ? [page] : []
      );
    return { fixture, host, open, places, pass, wait, stopAt, drawn };
  }

  const asked = ({ draw }: { draw: Mock<OpenBook['draw']> }) =>
    draw.mock.calls.map(([page]) => page);

  it('has a place for every page, as large as the page', () => {
    const book = {
      ...createOpenBook(3),
      letters: '<defs><path id="a"></path></defs>',
    };
    book.sizes[1] = { width: 500, height: 250 };

    const { host, places } = show(book);

    expect(
      places().map(({ style }) => [style.width, style.aspectRatio])
    ).toEqual([
      ['300px', '0.75 / 1'],
      ['500px', '2 / 1'],
      ['300px', '0.75 / 1'],
    ]);
    expect(places().map(place => place.getAttribute('aria-label'))).toEqual([
      'Page 1',
      'Page 2',
      'Page 3',
    ]);
    expect(places()[2].textContent?.trim()).toBe('Page 3');
    expect(host.querySelector('svg.letters path')!.id).toBe('a');
    expect(book.draw).not.toHaveBeenCalled();
  });

  it('draws the pages in sight and beside it, the one in the middle first', async () => {
    const book = createOpenBook(9);
    const { places, stopAt, drawn } = show(book);
    expect(observers[0].observed).toEqual(places());
    expect(observers[0].options).toEqual({
      rootMargin: '100% 0px',
      scrollMargin: '100% 0px',
    });

    await stopAt([4, 2, 3]);

    expect(asked(book)).toEqual([3, 2, 4]);
    expect(drawn()).toEqual([2, 3, 4]);
    expect(places()[3].querySelector('svg')!.textContent).toBe('4');

    await stopAt([5], [2]);

    expect(asked(book)).toEqual([3, 2, 4, 5]);
    expect(drawn()).toEqual([3, 4, 5]);
  });

  it('draws nothing that is only passed by', async () => {
    const book = createOpenBook(100);
    const { pass, wait, drawn } = show(book);

    for (let page = 0; page < 60; page += 3) {
      pass(
        [page, page + 1, page + 2],
        page ? [page - 3, page - 2, page - 1] : []
      );
      await wait(20);
    }
    expect(book.draw).not.toHaveBeenCalled();
    await wait(80);

    expect(drawn()).toEqual([57, 58, 59]);
  });

  it('keeps a page with the focus when it is left behind', async () => {
    const book = createOpenBook(9);
    book.draw.mockImplementation(page =>
      Promise.resolve(`<svg><a href="#" data-page="${page + 3}"></a></svg>`)
    );
    const { fixture, places, stopAt, drawn } = show(book);
    document.body.append(fixture.nativeElement as HTMLElement);
    await stopAt([0, 1]);
    places()[1].querySelector('a')!.focus();

    await stopAt([7], [0, 1]);
    expect(drawn()).toEqual([1, 7]);

    places()[7].querySelector('a')!.focus();
    await stopAt([8]);
    expect(drawn()).toEqual([7, 8]);
  });

  describe('that is drawn when the reader has gone on', () => {
    /** A book that the reader has left the first page of, and that page. */
    async function goOn(before: (place: HTMLElement) => void = () => {}) {
      const book = createOpenBook(9);
      let arrive!: (svg: string) => void;
      book.draw.mockReturnValueOnce(new Promise(resolve => (arrive = resolve)));
      const view = show(book);
      document.body.append(view.host);
      await view.stopAt([0]);
      before(view.places()[0]);
      await view.stopAt([5], [0]);
      arrive('<svg>late</svg>');
      await view.wait(0);
      return { book, ...view };
    }

    it('is left out, and drawn again when it is back', async () => {
      const { book, places, stopAt, drawn } = await goOn();
      expect(drawn()).toEqual([5]);

      await stopAt([0], [5]);

      expect(asked(book)).toEqual([0, 5, 0]);
      expect(places()[0].textContent).toBe('1');
    });

    it('is shown if it has the focus', async () => {
      const { places, drawn } = await goOn(place => place.focus());

      expect(drawn()).toEqual([0, 5]);
      expect(places()[0].textContent).toBe('late');
    });
  });

  it('says which page could not be drawn, and tries it again later', async () => {
    const book = createOpenBook(9);
    book.draw.mockRejectedValueOnce(new Error('out of memory'));
    const { places, stopAt, drawn } = show(book);

    await stopAt([0, 1]);

    expect(asked(book)).toEqual([1, 0]);
    expect(places()[1].textContent?.trim()).toBe("Page 2 couldn't be drawn.");
    expect(drawn()).toEqual([0]);

    await stopAt([5], [0, 1]);
    await stopAt([1], [5]);
    expect(drawn()).toEqual([1]);
  });

  it('goes to the page that an entry of the contents leads to', async () => {
    const book = createOpenBook(9);
    book.draw.mockResolvedValue(
      '<svg><a href="#" data-page="7"><rect></rect></a>' +
        '<a href="#elsewhere"><rect></rect></a></svg>'
    );
    const { fixture, places, stopAt } = show(book);
    document.body.append(fixture.nativeElement as HTMLElement);
    const moved = vi.spyOn(TestBed.inject(KeyboardFocusService), 'move');
    places()[6].scrollIntoView = vi.fn();
    await stopAt([0]);
    const [inside, outside] = places()[0].querySelectorAll('a');
    const press = (link: Element) => {
      const click = new MouseEvent('click', {
        bubbles: true,
        cancelable: true,
      });
      link.firstElementChild!.dispatchEvent(click);
      return click;
    };
    expect(inside.getAttribute('aria-label')).toBe('Go to page 7');
    expect(outside.hasAttribute('aria-label')).toBe(false);

    expect(press(inside).defaultPrevented).toBe(true);
    expect(places()[6].scrollIntoView).toHaveBeenCalledOnce();
    expect(document.activeElement).toBe(places()[6]);
    expect(moved).toHaveBeenCalledOnce();

    expect(press(outside).defaultPrevented).toBe(false);
    expect(moved).toHaveBeenCalledOnce();
  });

  it('shows nothing of the last book in the next one', async () => {
    const last = createOpenBook(3);
    let answer!: (svg: string) => void;
    last.draw
      .mockResolvedValueOnce('<svg>of the last book</svg>')
      .mockReturnValueOnce(new Promise(resolve => (answer = resolve)));
    const { host, open, stopAt, wait, drawn } = show(last);
    await stopAt([0, 1]);
    expect(host.textContent).toContain('of the last book');

    open(createOpenBook(3));
    expect(drawn()).toEqual([]);
    await wait(0);
    answer('<svg>of the last book</svg>');
    await wait(0);

    expect(drawn()).toEqual([0, 1]);
    expect(host.textContent).not.toContain('of the last book');
  });

  it('asks a shorter book for none of the pages that it lacks', async () => {
    const { open, pass, wait, stopAt } = show(createOpenBook(9));
    await stopAt([7, 8]);
    pass([5, 6], [8]);
    const shorter = createOpenBook(2);

    open(shorter);
    await wait(100);
    await stopAt([0]);

    expect(asked(shorter)).toEqual([0]);
  });

  it('stops looking when it is closed', async () => {
    const book = createOpenBook(3);
    const { fixture, pass } = show(book);
    pass([0]);

    fixture.destroy();
    await vi.advanceTimersByTimeAsync(100);

    expect(observers.map(({ disconnected }) => disconnected)).toEqual([true]);
    expect(book.draw).not.toHaveBeenCalled();
  });
});
