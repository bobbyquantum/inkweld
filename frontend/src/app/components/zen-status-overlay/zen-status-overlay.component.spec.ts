import { provideZonelessChangeDetection, signal } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { DocumentSyncState } from '@models/document-sync-state';
import { SettingsService } from '@services/core/settings.service';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { translocoTestProvider } from '../../../testing/transloco-test-provider';
import { ZenStatusOverlayComponent } from './zen-status-overlay.component';

describe('ZenStatusOverlayComponent', () => {
  let fixture: ComponentFixture<ZenStatusOverlayComponent>;
  let component: ZenStatusOverlayComponent;
  let host: HTMLElement;
  const typewriter = signal(false);
  const focusMode = signal(false);
  const settings = {
    zenTypewriterScrolling: typewriter.asReadonly(),
    zenFocusMode: focusMode.asReadonly(),
    setZenTypewriterScrolling: vi.fn((value: boolean) => typewriter.set(value)),
    setZenFocusMode: vi.fn((value: boolean) => focusMode.set(value)),
  };

  const byTestId = (id: string): HTMLElement =>
    host.querySelector(`[data-testid="${id}"]`)!;

  beforeEach(async () => {
    typewriter.set(false);
    focusMode.set(false);
    vi.clearAllMocks();

    await TestBed.configureTestingModule({
      imports: [translocoTestProvider(), ZenStatusOverlayComponent],
      providers: [
        provideZonelessChangeDetection(),
        { provide: SettingsService, useValue: settings },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(ZenStatusOverlayComponent);
    component = fixture.componentInstance;
    host = fixture.nativeElement as HTMLElement;
    fixture.componentRef.setInput('wordCount', 1234);
    fixture.componentRef.setInput('sessionWords', 56);
    fixture.componentRef.setInput('syncState', DocumentSyncState.Synced);
    fixture.componentRef.setInput('syncLabel', 'Document synced');
    await fixture.whenStable();
  });

  it('shows the word count, session words and sync state', () => {
    expect(byTestId('zen-word-count').textContent).toContain(
      (1234).toLocaleString()
    );
    expect(byTestId('zen-session-words').textContent).toContain(
      `+${(56).toLocaleString()}`
    );
    const sync = byTestId('zen-sync-status');
    // Not a focus stop: the state is read out as text, the dot is decoration.
    expect(sync.hasAttribute('tabindex')).toBe(false);
    expect(sync.textContent?.trim()).toBe('Document synced');
    expect(
      sync.querySelector('.sync-dot.synced')?.getAttribute('aria-hidden')
    ).toBe('true');
  });

  it('signs the session count', () => {
    fixture.componentRef.setInput('sessionWords', -3);
    expect(component.sessionWordsText()).toBe('\u22123');
    fixture.componentRef.setInput('sessionWords', 0);
    expect(component.sessionWordsText()).toBe('0');
  });

  it('labels the group and its switches for assistive technology', () => {
    expect(
      host.querySelector('fieldset.zen-status > legend')?.textContent?.trim()
    ).toBe('Zen mode status');
    const typewriterButton = byTestId('zen-typewriter-toggle');
    expect(typewriterButton.getAttribute('aria-label')).toBeTruthy();
    expect(typewriterButton.getAttribute('aria-pressed')).toBe('false');
  });

  it('toggles typewriter scrolling and focus mode in the settings', async () => {
    byTestId('zen-typewriter-toggle').click();
    expect(settings.setZenTypewriterScrolling).toHaveBeenCalledWith(true);
    byTestId('zen-focus-toggle').click();
    expect(settings.setZenFocusMode).toHaveBeenCalledWith(true);
    await fixture.whenStable();

    expect(byTestId('zen-typewriter-toggle').getAttribute('aria-pressed')).toBe(
      'true'
    );
    expect(byTestId('zen-focus-toggle').getAttribute('aria-pressed')).toBe(
      'true'
    );

    byTestId('zen-focus-toggle').click();
    expect(settings.setZenFocusMode).toHaveBeenLastCalledWith(false);
  });

  describe('fading', () => {
    const keydown = (key: string, target: EventTarget = document.body) => {
      const event = new KeyboardEvent('keydown', { key, bubbles: true });
      target.dispatchEvent(event);
    };

    const mousemove = (movementX: number, movementY: number) => {
      const event = new MouseEvent('mousemove', { bubbles: true });
      Object.defineProperty(event, 'movementX', { value: movementX });
      Object.defineProperty(event, 'movementY', { value: movementY });
      document.dispatchEvent(event);
    };

    const faded = async () => {
      await fixture.whenStable();
      return host.classList.contains('zen-status-overlay--faded');
    };

    it('fades out while typing and comes back on mouse movement', async () => {
      expect(await faded()).toBe(false);
      keydown('a');
      expect(await faded()).toBe(true);
      mousemove(4, 0);
      expect(await faded()).toBe(false);
    });

    it('ignores motionless mouse events from scrolling', async () => {
      keydown('a');
      mousemove(0, 0);
      expect(await faded()).toBe(true);
    });

    it('comes back after a tap on the page, which sends no movement', async () => {
      keydown('a');
      mousemove(0, 0);
      document.body.click();
      expect(await faded()).toBe(false);
    });

    it('stays for modifier keys, Tab and Escape', async () => {
      for (const key of ['Shift', 'Control', 'Alt', 'Meta', 'Tab', 'Escape']) {
        keydown(key);
      }
      expect(await faded()).toBe(false);
    });

    it('stays for keys pressed on its own controls', async () => {
      keydown('Enter', byTestId('zen-focus-toggle'));
      expect(await faded()).toBe(false);
    });

    it('comes back when focus moves into it', async () => {
      keydown('a');
      byTestId('zen-focus-toggle').dispatchEvent(
        new FocusEvent('focusin', { bubbles: true })
      );
      expect(await faded()).toBe(false);
    });
  });
});
