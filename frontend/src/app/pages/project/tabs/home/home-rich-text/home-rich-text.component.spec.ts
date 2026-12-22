import { provideZonelessChangeDetection, signal } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { type Element } from '@inkweld/index';
import { ElementNavigationService } from '@services/project/element-navigation.service';
import { ProjectStateService } from '@services/project/project-state.service';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { HomeRichTextComponent } from './home-rich-text.component';

describe('HomeRichTextComponent', () => {
  const ann = { id: 'ann' } as Element;
  const openElement = vi.fn();
  let fixture: ComponentFixture<HomeRichTextComponent>;

  beforeEach(() => {
    openElement.mockClear();
    TestBed.configureTestingModule({
      imports: [HomeRichTextComponent],
      providers: [
        provideZonelessChangeDetection(),
        {
          provide: ProjectStateService,
          useValue: { elements: signal([ann]) },
        },
        { provide: ElementNavigationService, useValue: { openElement } },
      ],
    });
    fixture = TestBed.createComponent(HomeRichTextComponent);
  });

  const render = (html: string) => {
    fixture.componentRef.setInput('html', html);
    fixture.componentRef.setInput(
      'elementLinks',
      new Map([
        ['/a/b/worldbuilding/ann', 'ann'],
        ['/a/b/document/gone', 'gone'],
      ])
    );
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  };

  /** Click the link; returns whether the browser would follow it. */
  const click = (root: HTMLElement, init: MouseEventInit = {}) => {
    let followed = false;
    const stop = (event: Event) => {
      followed = !event.defaultPrevented;
      event.preventDefault();
    };
    document.body.append(root);
    document.addEventListener('click', stop, { once: true });
    root
      .querySelector('a')
      ?.dispatchEvent(
        new MouseEvent('click', { bubbles: true, cancelable: true, ...init })
      );
    root.remove();
    return followed;
  };

  it('drops scripts', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const root = render('<p onclick="x()">Hi</p><script>x()</script>');
    expect(root.innerHTML).toBe('<p>Hi</p>');
  });

  it('opens links to elements in the project', () => {
    const root = render('<a href="/a/b/worldbuilding/ann">Ann</a>');
    expect(click(root)).toBe(false);
    expect(openElement).toHaveBeenCalledWith(ann);
  });

  it('leaves opening in a new tab to the browser', () => {
    const root = render('<a href="/a/b/worldbuilding/ann">Ann</a>');
    expect(click(root, { ctrlKey: true })).toBe(true);
    expect(openElement).not.toHaveBeenCalled();
  });

  it('follows web links but not in-page ones', () => {
    expect(click(render('<a href="https://example.com">x</a>'))).toBe(true);
    expect(click(render('<a href="#chapter">x</a>'))).toBe(false);
    expect(click(render('<a href="/a/b/document/gone">x</a>'))).toBe(false);
    expect(openElement).not.toHaveBeenCalled();
  });
});
