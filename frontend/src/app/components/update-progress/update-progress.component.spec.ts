import { provideZonelessChangeDetection, signal } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it } from 'vitest';

import { translocoTestProvider } from '../../../testing/transloco-test-provider';
import {
  type UpdateDownload,
  UpdateService,
} from '../../services/core/update.service';
import { UpdateProgressComponent } from './update-progress.component';

describe('UpdateProgressComponent', () => {
  let fixture: ComponentFixture<UpdateProgressComponent>;
  const download = signal<UpdateDownload | null>(null);

  const element = () => fixture.nativeElement as HTMLElement;
  const card = () => element().querySelector('[data-testid="update-progress"]');
  const bar = () => element().querySelector('mat-progress-bar');

  async function show(value: UpdateDownload | null): Promise<void> {
    download.set(value);
    await fixture.whenStable();
  }

  beforeEach(async () => {
    download.set(null);
    TestBed.configureTestingModule({
      imports: [UpdateProgressComponent, translocoTestProvider()],
      providers: [
        provideZonelessChangeDetection(),
        { provide: UpdateService, useValue: { download } },
      ],
    });
    fixture = TestBed.createComponent(UpdateProgressComponent);
    await fixture.whenStable();
  });

  it('shows only while an update downloads', async () => {
    expect(card()).toBeNull();
    await show({ hash: 'a', version: '1.2.0', progress: 40 });
    expect(card()!.textContent).toContain('Downloading Inkweld 1.2.0');
    expect(bar()!.getAttribute('aria-valuenow')).toBe('40');
    await show(null);
    expect(card()).toBeNull();
  });

  it('names no version it does not know', async () => {
    await show({ hash: 'a', version: null, progress: null });
    expect(card()!.textContent).toContain('Downloading an update');
  });

  it.each([null, 100])('shows a moving bar at %s', async progress => {
    await show({ hash: 'a', version: null, progress });
    expect(bar()!.getAttribute('mode')).toBe('indeterminate');
  });

  it('stays hidden for the update it was closed for', async () => {
    await show({ hash: 'a', version: null, progress: 10 });
    element()
      .querySelector<HTMLElement>('[data-testid="update-progress-hide"]')!
      .click();
    await fixture.whenStable();
    expect(card()).toBeNull();

    await show({ hash: 'a', version: null, progress: 20 });
    expect(card()).toBeNull();
    await show({ hash: 'b', version: null, progress: 0 });
    expect(card()).not.toBeNull();
  });
});
