import { provideZonelessChangeDetection } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { AppModePolicyService } from '@services/core/app-mode-policy.service';
import { DialogGatewayService } from '@services/core/dialog-gateway.service';
import { StoragePersistenceService } from '@services/core/storage-persistence.service';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { translocoTestProvider } from '../../../testing/transloco-test-provider';
import { StorageWarningBannerComponent } from './storage-warning-banner.component';

describe('StorageWarningBannerComponent', () => {
  const upgradeTargets = vi.fn<AppModePolicyService['upgradeTargets']>();
  const openProfileManagerDialog = vi.fn().mockResolvedValue(undefined);
  const closeWarning = vi.fn();
  let fixture: ComponentFixture<StorageWarningBannerComponent>;

  const query = (testId: string): HTMLElement | null =>
    (fixture.nativeElement as HTMLElement).querySelector(
      `[data-testid="${testId}"]`
    );

  async function show(targets: ('cloud' | 'server')[]): Promise<void> {
    upgradeTargets.mockReturnValue(targets);
    fixture = TestBed.createComponent(StorageWarningBannerComponent);
    await fixture.whenStable();
  }

  beforeEach(() => {
    vi.clearAllMocks();
    TestBed.configureTestingModule({
      imports: [StorageWarningBannerComponent, translocoTestProvider()],
      providers: [
        provideZonelessChangeDetection(),
        { provide: AppModePolicyService, useValue: { upgradeTargets } },
        {
          provide: DialogGatewayService,
          useValue: { openProfileManagerDialog },
        },
        { provide: StoragePersistenceService, useValue: { closeWarning } },
      ],
    });
  });

  it('says what happens, and leads to the guide', async () => {
    await show(['cloud', 'server']);

    const text = query('storage-warning-banner')?.textContent;
    expect(text).toContain('This browser can delete your projects');
    expect(text).toContain('a few weeks');
    expect(query('storage-warning-guide')?.getAttribute('href')).toContain(
      '/user-guide/organizing/local-first-design#'
    );
  });

  it('offers to connect the profile to sync', async () => {
    await show(['cloud', 'server']);

    const connect = query('storage-warning-connect');
    expect(connect?.textContent).toContain('Connect to sync');
    connect?.click();

    expect(upgradeTargets).toHaveBeenCalledWith('local');
    expect(openProfileManagerDialog).toHaveBeenCalledWith({ view: 'upgrade' });
  });

  it('offers a server where Cloud Sync is not allowed', async () => {
    await show(['server']);

    expect(query('storage-warning-connect')?.textContent).toContain(
      'Move to a server'
    );
    expect(query('storage-warning-banner')?.textContent).not.toContain(
      'Connect to sync'
    );
  });

  it('only speaks of exporting where no other profile is allowed', async () => {
    await show([]);

    expect(query('storage-warning-connect')).toBeNull();
    const text = query('storage-warning-banner')?.textContent;
    expect(text).toContain('Export them');
    expect(text).not.toContain('Connect to sync');
  });

  it('can be closed', async () => {
    await show(['cloud']);

    query('storage-warning-close')?.click();

    expect(closeWarning).toHaveBeenCalledOnce();
  });
});
