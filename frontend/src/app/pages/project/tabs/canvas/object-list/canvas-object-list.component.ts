import {
  afterRenderEffect,
  ChangeDetectionStrategy,
  Component,
  computed,
  type ElementRef,
  inject,
  input,
  output,
  signal,
  viewChildren,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { TooltipAriaLabelDirective } from '@directives/tooltip-aria-label.directive';
import { TranslocoModule, TranslocoService } from '@jsverse/transloco';
import { type CanvasObject } from '@models/canvas.model';

import { getObjectIcon, getObjectLabel } from '../canvas-utils';

/** The height of a row in the stylesheet, in pixels. */
const ROW_HEIGHT = 36;

/** Rows that are drawn and taken away together. */
const ROWS_PER_BLOCK = 25;

/** A list that is no longer than this is always drawn from end to end. */
const SHORT_LIST = 100;

/** How far above and below the visible part of the panel rows are drawn too. */
const MARGIN = '600px 0px';

/**
 * The objects of a layer, one row each, to pick them where they are hard to
 * hit on the canvas. A detailed map has thousands of strokes, and to draw a row
 * for all of them would hold up the pen after each one. So the rows of a long
 * list come in blocks, and a block stays empty until it is scrolled near.
 */
@Component({
  selector: 'app-canvas-object-list',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    MatButtonModule,
    MatIconModule,
    MatTooltipModule,
    TooltipAriaLabelDirective,
    TranslocoModule,
  ],
  templateUrl: './canvas-object-list.component.html',
  styleUrl: './canvas-object-list.component.scss',
})
export class CanvasObjectListComponent {
  private readonly transloco = inject(TranslocoService);

  readonly objects = input.required<readonly CanvasObject[]>();
  readonly selectedIds = input.required<ReadonlySet<string>>();
  /** The panel that scrolls, with this list somewhere in it. */
  readonly scroller = input.required<HTMLElement>();

  readonly picked = output<string>();
  readonly deleted = output<string>();
  readonly backgroundToggled = output<string>();

  protected readonly rowHeight = ROW_HEIGHT;
  protected readonly rowsPerBlock = ROWS_PER_BLOCK;

  protected readonly blocks = computed(() => {
    const objects = this.objects();
    return Array.from(
      { length: Math.ceil(objects.length / ROWS_PER_BLOCK) },
      (_, block) =>
        objects.slice(block * ROWS_PER_BLOCK, (block + 1) * ROWS_PER_BLOCK)
    );
  });

  private readonly blockElements =
    viewChildren<ElementRef<HTMLElement>>('block');

  private readonly isShort = computed(
    () => this.objects().length <= SHORT_LIST
  );

  /** The blocks in or near the visible part of the panel, by their number. */
  private readonly near = signal<ReadonlySet<number>>(new Set());

  /** The block with the row that got the keyboard last. */
  protected readonly focused = signal<number | null>(null);

  constructor() {
    afterRenderEffect({
      read: onCleanup => {
        if (this.isShort()) return;
        const elements = this.blockElements().map(block => block.nativeElement);
        const observer = new IntersectionObserver(
          entries => this.noteNear(entries, elements),
          { root: this.scroller(), rootMargin: MARGIN }
        );
        for (const element of elements) observer.observe(element);
        onCleanup(() => observer.disconnect());
      },
    });
  }

  private noteNear(
    entries: readonly IntersectionObserverEntry[],
    elements: readonly Element[]
  ): void {
    const near = new Set(this.near());
    for (const { target, isIntersecting } of entries) {
      const block = elements.indexOf(target);
      if (isIntersecting) near.add(block);
      else near.delete(block);
    }
    this.near.set(near);
  }

  /**
   * Whether the rows of a block are drawn. The one with the keyboard stays when
   * it is scrolled away, and the ones beside it are there for the Tab key: held
   * down, it is faster than the browser is to report what comes near.
   */
  protected isDrawn(block: number): boolean {
    const focused = this.focused();
    return (
      this.isShort() ||
      this.near().has(block) ||
      (focused !== null && Math.abs(block - focused) <= 1)
    );
  }

  protected readonly icon = getObjectIcon;

  protected label(object: CanvasObject): string {
    return (
      object.name ||
      getObjectLabel(object, key => this.transloco.translate(key))
    );
  }

  /** Not a click on the row as well, which would pick what is deleted. */
  protected remove(id: string, event: Event): void {
    event.stopPropagation();
    this.deleted.emit(id);
  }

  protected toggleBackground(id: string, event: Event): void {
    event.stopPropagation();
    this.backgroundToggled.emit(id);
  }
}
