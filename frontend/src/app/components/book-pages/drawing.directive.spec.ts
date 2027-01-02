import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it } from 'vitest';

import { DrawingDirective } from './drawing.directive';

const SVG = 'http://www.w3.org/2000/svg';

@Component({
  imports: [DrawingDirective],
  template: `
    <div [appDrawing]="page()"></div>
    <svg [appDrawing]="letters()"></svg>
  `,
})
class HostComponent {
  readonly page = signal('');
  readonly letters = signal('');
}

describe('DrawingDirective', () => {
  let show: (page: string, letters?: string) => void;
  let page: HTMLElement;
  let letters: SVGSVGElement;

  beforeEach(() => {
    const fixture = TestBed.createComponent(HostComponent);
    const host = fixture.nativeElement as HTMLElement;
    page = host.querySelector('div')!;
    letters = host.querySelector('svg')!;
    show = (drawing, shapes = '') => {
      fixture.componentInstance.page.set(drawing);
      fixture.componentInstance.letters.set(shapes);
      fixture.detectChanges();
    };
  });

  it('shows a page as the program has drawn it', () => {
    const drawing =
      '<svg viewBox="0 0 300 400" class="typst-page"><g transform="translate(2,3)">' +
      '<use xlink:href="#g1" x="0" fill="#000"></use><path d="M 0 0 L 9 0"></path>' +
      '<image xlink:href="data:image/png;base64,AAAA" width="9"></image>' +
      '<foreignObject width="50"><h5:div class="tsel" style="font-size: 11px">Rain</h5:div></foreignObject>' +
      '<a xlink:href="https://example.com/?a=1&amp;b=2" target="_blank"><rect></rect></a>' +
      '<a href="#" data-page="7" aria-label="Go to page 7"><rect></rect></a>' +
      '</g></svg>';

    show(drawing);

    expect(page.innerHTML).toBe(drawing);
    expect(page.textContent).toBe('Rain');
    expect(page.querySelector('path')!.namespaceURI).toBe(SVG);
  });

  it('puts shapes into an SVG that is there', () => {
    show('', '<defs class="glyph"><path id="g1" d="M 0 0"></path></defs>');

    const shape = letters.querySelector('defs > path')!;
    expect([shape.id, shape.namespaceURI]).toEqual(['g1', SVG]);
  });

  it('puts the next drawing in the place of the last one', () => {
    show('<svg>one</svg>');
    show('<svg>two</svg>');

    expect(page.innerHTML).toBe('<svg>two</svg>');
  });

  it.each([
    ['a script', '<script>alert(1)</script>'],
    ['a style sheet', '<style>@import "https://example.com/alert"</style>'],
    ['a picture of a page', '<img src="x" onerror="alert(1)">'],
    ['another page', '<iframe srcdoc="<script>alert(1)</script>"></iframe>'],
    [
      'a page in a drawing',
      '<foreignObject><body onload="alert(1)"><form action="/alert"><input></form></foreignObject>',
    ],
    [
      'an address that changes',
      '<a><set attributeName="href" to="javascript:alert(1)"></set></a>',
    ],
    ['what comes behind the drawing', '</svg></svg><b>alert</b><svg>'],
  ])('leaves out %s', (_, foreign) => {
    show(`<svg><path d="M 0 0"></path>${foreign}</svg>`);

    expect(page.querySelector('path')).not.toBeNull();
    expect(page.innerHTML).not.toMatch(
      /alert|script|style|img|iframe|body|form\b|input|set/
    );
  });

  it.each([
    ['a handler', '<rect onclick="alert(1)" width="9"></rect>'],
    [
      'a script as an address',
      '<rect href="javascript:alert(1)" width="9"></rect>',
    ],
    [
      'one that hides behind a space',
      '<rect xlink:href=" JavaScript:alert(1)" width="9"></rect>',
    ],
  ])('takes %s off', (_, shape) => {
    show(`<svg>${shape}</svg>`);

    expect(page.innerHTML).toBe('<svg><rect width="9"></rect></svg>');
  });
});
