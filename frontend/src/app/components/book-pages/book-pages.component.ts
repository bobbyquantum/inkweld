import {
  afterRenderEffect,
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  type ElementRef,
  inject,
  input,
  linkedSignal,
  signal,
  viewChildren,
} from '@angular/core';
import { DomSanitizer, type SafeHtml } from '@angular/platform-browser';
import { TranslocoModule, TranslocoService } from '@jsverse/transloco';
import { KeyboardFocusService } from '@services/core/keyboard-focus.service';
import type { OpenBook } from '@services/publish/typst.service';

/** Pages are drawn until they are more than the height of the view away. */
const MARGIN = '100% 0px';

/**
 * How long no other page has to come near before the new ones are drawn, in
 * milliseconds. Somebody who pulls the scroll bar through a novel passes
 * hundreds of them.
 */
const PASSING = 80;

/**
 * The pages of a typeset book, one below the other.
 *
 * On a page every letter is an element, so a novel as a whole would take
 * minutes and gigabytes. Each page has its place from the beginning, but only
 * those in sight and beside it are drawn, one after the other.
 */
@Component({
  selector: 'app-book-pages',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoModule],
  templateUrl: './book-pages.component.html',
  styleUrl: './book-pages.component.scss',
  host: { '(click)': 'followLink($event)' },
})
export class BookPagesComponent {
  private readonly focus = inject(KeyboardFocusService);
  private readonly sanitizer = inject(DomSanitizer);
  private readonly transloco = inject(TranslocoService);

  readonly book = input.required<OpenBook>();

  protected readonly letters = computed(() => this.trust(this.book().letters));

  /** The pages that are drawn, and null for one that couldn't be. */
  protected readonly drawings = linkedSignal<
    OpenBook,
    ReadonlyMap<number, SafeHtml | null>
  >({ source: this.book, computation: () => new Map() });

  private readonly places = viewChildren<ElementRef<HTMLElement>>('place');

  /** The pages in sight and beside it, by their number from 0. */
  private readonly near = signal<readonly number[]>([]);

  /** The page to draw now: of those that are missing, the one in the middle. */
  private readonly next = computed(() => {
    const near = this.near();
    const middle = near[Math.floor(near.length / 2)];
    const [first] = near
      // A shorter book may have taken the place of the last one.
      .filter(page => this.book().sizes[page] && !this.drawings().has(page))
      .sort((a, b) => Math.abs(a - middle) - Math.abs(b - middle));
    return first ?? null;
  });

  constructor() {
    afterRenderEffect({
      read: onCleanup => {
        const places = this.places().map(place => place.nativeElement);
        const near = new Set<number>();
        let passing: ReturnType<typeof setTimeout> | undefined;
        const observer = new IntersectionObserver(
          entries => {
            for (const { target, isIntersecting } of entries) {
              const page = places.indexOf(target as HTMLElement);
              if (isIntersecting) near.add(page);
              else near.delete(page);
            }
            clearTimeout(passing);
            passing = setTimeout(
              () => this.stopAt([...near].sort((a, b) => a - b)),
              PASSING
            );
          },
          // The page or a part of it scrolls, depending on the layout.
          { rootMargin: MARGIN, scrollMargin: MARGIN }
        );
        for (const place of places) observer.observe(place);
        onCleanup(() => {
          clearTimeout(passing);
          observer.disconnect();
        });
      },
    });
    effect(() => {
      const page = this.next();
      if (page !== null) void this.draw(this.book(), page);
    });
  }

  /** Has these pages drawn, and drops the others but the one with the focus. */
  private stopAt(near: readonly number[]): void {
    const hasFocus = (page: number) =>
      this.places()[page].nativeElement.contains(document.activeElement);
    this.near.set(near);
    this.drawings.update(
      drawings =>
        new Map(
          [...drawings].filter(
            ([page]) => near.includes(page) || hasFocus(page)
          )
        )
    );
  }

  private async draw(book: OpenBook, page: number): Promise<void> {
    const drawing = await book.draw(page).then(
      svg => this.trust(this.nameLinks(svg)),
      () => null
    );
    if (book !== this.book()) return;
    this.drawings.update(drawings => new Map(drawings).set(page, drawing));
  }

  /** The program writes the drawings, and escapes the texts in them. */
  private trust(svg: string): SafeHtml {
    return this.sanitizer.bypassSecurityTrustHtml(svg);
  }

  /** A link to another page is only an area over the text. */
  private nameLinks(svg: string): string {
    return svg.replaceAll(/ data-page="(\d+)"/g, (link, page: string) => {
      const name = this.transloco.translate('publish.preview.goToPage', {
        page,
      });
      return `${link} aria-label="${name}"`;
    });
  }

  /** Shows the page that an entry of the contents leads to. */
  protected followLink(event: Event): void {
    const link = (event.target as Element).closest<SVGAElement>('a[data-page]');
    if (!link) return;
    event.preventDefault();
    const page = Number(link.dataset['page']) - 1;
    const place = this.places()[page].nativeElement;
    place.scrollIntoView();
    // The link may be gone when its page is left behind.
    this.focus.move(() => place.focus({ preventScroll: true }));
  }
}
