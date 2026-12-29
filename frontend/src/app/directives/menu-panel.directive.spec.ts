import { InteractivityChecker } from '@angular/cdk/a11y';
import { Component, viewChild } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { MatMenuModule, MatMenuTrigger } from '@angular/material/menu';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { MenuPanelDirective } from './menu-panel.directive';

@Component({
  imports: [MatMenuModule, MenuPanelDirective],
  template: `
    <button data-testid="opener" [matMenuTriggerFor]="menu">Width</button>
    <mat-menu #menu>
      <ng-template matMenuContent>
        <div appMenuPanel>
          <span>Width</span>
          <button data-testid="thin">1</button>
          <input data-testid="slider" type="range" />
        </div>
      </ng-template>
    </mat-menu>
  `,
})
class HostComponent {
  readonly trigger = viewChild.required(MatMenuTrigger);
}

describe('MenuPanelDirective', () => {
  let fixture: ComponentFixture<HostComponent>;

  const byTestId = (id: string) =>
    document.querySelector<HTMLElement>(`[data-testid="${id}"]`)!;

  /** Press a key where the focus is. */
  function press(key: string, keyCode: number): KeyboardEvent {
    const event = new KeyboardEvent('keydown', {
      key,
      keyCode,
      bubbles: true,
      cancelable: true,
    });
    document.activeElement!.dispatchEvent(event);
    return event;
  }

  /** Open the menu with Enter, or with the mouse. */
  async function open(how: 'Enter' | 'mouse'): Promise<void> {
    const opener = byTestId('opener');
    opener.focus();
    if (how === 'Enter') press('Enter', 13);
    else {
      // Without a button it would pass for a click by a screen reader.
      const init = { bubbles: true, buttons: 1, detail: 1 };
      opener.dispatchEvent(new MouseEvent('mousedown', init));
    }
    opener.click();
    await fixture.whenStable();
  }

  beforeEach(() => {
    TestBed.configureTestingModule({ imports: [HostComponent] });
    // jsdom lays nothing out, so everything counts as invisible there.
    vi.spyOn(TestBed.inject(InteractivityChecker), 'isVisible').mockReturnValue(
      true
    );
    fixture = TestBed.createComponent(HostComponent);
    document.body.append(fixture.nativeElement as HTMLElement);
    fixture.detectChanges();
  });

  afterEach(() => {
    fixture.destroy();
  });

  it('gives the first control the focus when a key opened the menu', async () => {
    await open('Enter');
    expect(document.activeElement).toBe(byTestId('thin'));
  });

  it('leaves the focus on the button that was clicked', async () => {
    await open('mouse');
    expect(byTestId('thin')).toBeTruthy();
    expect(document.activeElement).toBe(byTestId('opener'));
  });

  it('keeps the keys of its controls from the menu and the page', async () => {
    const onPage = vi.fn();
    document.addEventListener('keydown', onPage);
    await open('Enter');
    onPage.mockClear();

    // Tab would close the menu, an arrow key would never reach the slider.
    expect(press('Tab', 9).defaultPrevented).toBe(false);
    byTestId('slider').focus();
    expect(press('ArrowDown', 40).defaultPrevented).toBe(false);
    press('d', 68);
    await fixture.whenStable();

    expect(fixture.componentInstance.trigger().menuOpen).toBe(true);
    expect(onPage).not.toHaveBeenCalled();
    document.removeEventListener('keydown', onPage);
  });

  it('stays open for a click in a slider, and closes for one on a button', async () => {
    await open('mouse');
    byTestId('slider').click();
    await fixture.whenStable();
    expect(fixture.componentInstance.trigger().menuOpen).toBe(true);

    byTestId('thin').click();
    await fixture.whenStable();
    expect(fixture.componentInstance.trigger().menuOpen).toBe(false);
  });

  it('closes with Escape and says that the key is answered', async () => {
    await open('Enter');
    byTestId('slider').focus();

    expect(press('Escape', 27).defaultPrevented).toBe(true);
    expect(fixture.componentInstance.trigger().menuOpen).toBe(false);
    expect(document.activeElement).toBe(byTestId('opener'));
  });
});
