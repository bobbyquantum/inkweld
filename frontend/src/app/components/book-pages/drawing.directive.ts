import {
  Directive,
  effect,
  ElementRef,
  inject,
  input,
  SecurityContext,
} from '@angular/core';
import { DomSanitizer } from '@angular/platform-browser';

/**
 * What a drawing consists of: shapes, pictures, links, and the words over the
 * letters, which the program writes as HTML with a prefix.
 */
const PARTS: ReadonlySet<string> = new Set([
  'svg',
  'defs',
  'symbol',
  'clipPath',
  'linearGradient',
  'radialGradient',
  'stop',
  'pattern',
  'g',
  'use',
  'path',
  'rect',
  'text',
  'image',
  'a',
  'foreignObject',
  'h5:div',
]);

/**
 * Shows a drawing of the typesetting program, which is an SVG written as text.
 *
 * Angular's `innerHTML` drops every SVG, unless it is told to trust it. But a
 * book holds what other people have written, so this takes over only what
 * belongs to a drawing, and nothing that could run.
 *
 * ```html
 * <div [appDrawing]="drawing"></div>
 * ```
 */
@Directive({ selector: '[appDrawing]' })
export class DrawingDirective {
  private readonly sanitizer = inject(DomSanitizer);

  /** The SVG, or parts for the SVG that has this directive. */
  readonly appDrawing = input.required<string>();

  constructor() {
    const host = inject<ElementRef<Element>>(ElementRef).nativeElement;
    effect(() => host.replaceChildren(...this.read(this.appDrawing())));
  }

  /** The browser neither loads nor runs anything while it reads the text. */
  private read(drawing: string): ChildNode[] {
    const { body } = new DOMParser().parseFromString(
      `<svg>${drawing}</svg>`,
      'text/html'
    );
    const parts = body.firstElementChild!;
    for (const part of parts.querySelectorAll('*')) {
      if (PARTS.has(part.localName)) this.clean(part);
      else part.remove();
    }
    return [...parts.childNodes];
  }

  private clean(part: Element): void {
    for (const name of part.getAttributeNames()) {
      const value = part.getAttribute(name);
      const isSafe = name.endsWith('href')
        ? this.sanitizer.sanitize(SecurityContext.URL, value) === value
        : !name.startsWith('on');
      if (!isSafe) part.removeAttribute(name);
    }
  }
}
