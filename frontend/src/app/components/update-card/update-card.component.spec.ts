import { provideZonelessChangeDetection, signal } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { translocoTestProvider } from '../../../testing/transloco-test-provider';
import {
  type ReadyUpdate,
  type UpdateDownload,
  UpdateService,
} from '../../services/core/update.service';
import { UpdateCardComponent } from './update-card.component';

describe('UpdateCardComponent', () => {
  let fixture: ComponentFixture<UpdateCardComponent>;
  const download = signal<UpdateDownload | null>(null);
  const ready = signal<ReadyUpdate | null>(null);
  const showUpdate = vi.fn();
  const dismissUpdate = vi.fn();

  const byTestId = (id: string) =>
    (fixture.nativeElement as HTMLElement).querySelector<HTMLElement>(
      `[data-testid="${id}"]`
    );
  const card = () => byTestId('update-card');
  const bar = () =>
    (fixture.nativeElement as HTMLElement).querySelector('mat-progress-bar');

  async function show(state: {
    download?: UpdateDownload;
    ready?: ReadyUpdate;
  }): Promise<void> {
    download.set(state.download ?? null);
    ready.set(state.ready ?? null);
    await fixture.whenStable();
  }

  beforeEach(async () => {
    download.set(null);
    ready.set(null);
    showUpdate.mockClear();
    dismissUpdate.mockClear();
    TestBed.configureTestingModule({
      imports: [UpdateCardComponent, translocoTestProvider()],
      providers: [
        provideZonelessChangeDetection(),
        {
          provide: UpdateService,
          useValue: { download, ready, showUpdate, dismissUpdate },
        },
      ],
    });
    fixture = TestBed.createComponent(UpdateCardComponent);
    await fixture.whenStable();
  });

  describe('while an update downloads', () => {
    it('shows how far it got', async () => {
      expect(card()).toBeNull();
      await show({ download: { hash: 'a', version: '1.2.0', progress: 40 } });
      expect(card()!.textContent).toContain('Downloading Inkweld 1.2.0');
      expect(bar()!.getAttribute('aria-valuenow')).toBe('40');
      expect(byTestId('update-card-update')).toBeNull();
    });

    it('names no version it does not know', async () => {
      await show({ download: { hash: 'a', version: null, progress: null } });
      expect(card()!.textContent).toContain('Downloading an update');
    });

    it.each([null, 100])('shows a moving bar at %s', async progress => {
      await show({ download: { hash: 'a', version: null, progress } });
      expect(bar()!.getAttribute('mode')).toBe('indeterminate');
    });

    it('can be hidden until the update is ready', async () => {
      await show({ download: { hash: 'a', version: null, progress: 10 } });
      byTestId('update-card-hide')!.click();
      await show({ download: { hash: 'a', version: null, progress: 20 } });
      expect(card()).toBeNull();
      expect(dismissUpdate).not.toHaveBeenCalled();

      await show({ ready: { hash: 'a', version: null, notes: null } });
      expect(card()).not.toBeNull();
    });
  });

  describe('once an update is ready', () => {
    it('offers it without a progress bar', async () => {
      await show({ ready: { hash: 'a', version: '1.2.0', notes: null } });
      expect(card()!.textContent).toContain('Inkweld 1.2.0 is ready');
      expect(bar()).toBeNull();

      byTestId('update-card-update')!.click();
      expect(showUpdate).toHaveBeenCalledTimes(1);
    });

    it('names no version it does not know', async () => {
      await show({ ready: { hash: 'a', version: null, notes: null } });
      expect(card()!.textContent).toContain('An update is ready');
    });

    it('can be put off', async () => {
      await show({ ready: { hash: 'a', version: null, notes: null } });
      byTestId('update-card-hide')!.click();
      expect(dismissUpdate).toHaveBeenCalledWith('a');
    });

    it('gives way to a newer one that downloads', async () => {
      await show({
        download: { hash: 'b', version: '1.3.0', progress: 1 },
        ready: { hash: 'a', version: '1.2.0', notes: null },
      });
      expect(card()!.textContent).toContain('Downloading Inkweld 1.3.0');
    });
  });
});
