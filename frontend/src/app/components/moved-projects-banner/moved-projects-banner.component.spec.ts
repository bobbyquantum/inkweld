import { provideZonelessChangeDetection, signal } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { AppModePolicyService } from '@services/core/app-mode-policy.service';
import { DialogGatewayService } from '@services/core/dialog-gateway.service';
import {
  buildCloudConfigId,
  type ServerConfig,
  StorageContextService,
} from '@services/core/storage-context.service';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { translocoTestProvider } from '../../../testing/transloco-test-provider';
import {
  MOVED_BANNER_DISMISSED_KEY,
  MovedProjectsBannerComponent,
} from './moved-projects-banner.component';

const CLOUD_ID = buildCloudConfigId('google-drive', 'acc');
const AT = '2026-12-01T12:00:00.000Z';

const browser: ServerConfig = {
  id: 'local',
  type: 'local',
  userProfile: { name: 'Ann', username: 'ann' },
  addedAt: '',
  lastUsedAt: '',
  migratedTo: {
    configId: CLOUD_ID,
    displayName: 'Google Drive',
    projectCount: 2,
    at: AT,
  },
};
const cloud: ServerConfig = {
  id: CLOUD_ID,
  type: 'cloud',
  displayName: 'Google Drive',
  addedAt: '',
  lastUsedAt: '',
  migratedFrom: { configId: 'local', projectCount: 2, at: AT },
};

describe('MovedProjectsBannerComponent', () => {
  const switchToConfig = vi.fn();
  const navigate = vi.fn().mockResolvedValue(true);
  const openProfileManagerDialog = vi.fn().mockResolvedValue(undefined);
  const canAddCloudProfiles = signal(true);
  const originalLocation = globalThis.location;
  let fixture: ComponentFixture<MovedProjectsBannerComponent>;

  const query = (testId: string): HTMLElement | null =>
    (fixture.nativeElement as HTMLElement).querySelector(
      `[data-testid="${testId}"]`
    );

  async function show(
    active: ServerConfig,
    ...others: ServerConfig[]
  ): Promise<void> {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      imports: [MovedProjectsBannerComponent, translocoTestProvider()],
      providers: [
        provideZonelessChangeDetection(),
        {
          provide: StorageContextService,
          useValue: {
            activeConfig: signal(active),
            configurations: signal([active, ...others]),
            prefixKey: (key: string) => `${active.id}:${key}`,
            switchToConfig,
          },
        },
        { provide: AppModePolicyService, useValue: { canAddCloudProfiles } },
        {
          provide: DialogGatewayService,
          useValue: { openProfileManagerDialog },
        },
        { provide: Router, useValue: { navigate } },
      ],
    });
    fixture = TestBed.createComponent(MovedProjectsBannerComponent);
    await fixture.whenStable();
  }

  beforeEach(() => {
    vi.clearAllMocks();
    canAddCloudProfiles.set(true);
    localStorage.removeItem(`${CLOUD_ID}:${MOVED_BANNER_DISMISSED_KEY}`);
  });
  afterEach(() => {
    Object.defineProperty(globalThis, 'location', {
      value: originalLocation,
      writable: true,
      configurable: true,
    });
  });

  it('says in the Browser profile that its copies are old, and switches', async () => {
    const assign = vi.fn();
    await show(browser, cloud);
    expect(query('moved-away-banner')?.textContent).toContain(
      'copied to Google Drive on'
    );
    expect(query('moved-away-reconnect')).toBeNull();
    Object.defineProperty(globalThis, 'location', {
      value: { assign },
      writable: true,
      configurable: true,
    });

    query('moved-away-switch')!.click();

    expect(switchToConfig).toHaveBeenCalledWith(CLOUD_ID);
    expect(assign).toHaveBeenCalledWith('/');
  });

  it('leads back to the account when the new profile was removed', async () => {
    await show(browser);
    expect(query('moved-away-switch')).toBeNull();

    query('moved-away-reconnect')!.click();

    // No upgradeFrom, which would copy the old projects again
    expect(navigate).toHaveBeenCalledWith(['/setup'], {
      queryParams: { mode: 'cloud', provider: 'google-drive' },
    });
  });

  it('offers no way back that the server forbids', async () => {
    canAddCloudProfiles.set(false);
    await show(browser);

    expect(query('moved-away-banner')).not.toBeNull();
    expect(query('moved-away-reconnect')).toBeNull();
  });

  it('is quiet after a move to a server, which leaves nothing behind', async () => {
    await show({
      ...browser,
      migratedTo: { configId: 'srv:1', projectCount: 2, at: AT },
    });

    expect(query('moved-away-banner')).toBeNull();
  });

  it('says in the new profile that the old one is still there', async () => {
    await show(cloud, browser);
    const text = query('moved-here-banner')?.textContent;
    expect(text).toContain('2 projects were moved to Google Drive');
    expect(text).toContain('The Browser profile Ann is still on this device');

    query('moved-here-manage')!.click();
    expect(openProfileManagerDialog).toHaveBeenCalled();
  });

  it('stays dismissed until the next move', async () => {
    await show(cloud, browser);
    query('moved-here-dismiss')!.click();
    await fixture.whenStable();
    expect(query('moved-here-banner')).toBeNull();

    await show(cloud, browser);
    expect(query('moved-here-banner')).toBeNull();

    const later = { ...cloud.migratedFrom!, at: '2026-12-02T12:00:00.000Z' };
    await show({ ...cloud, migratedFrom: later }, browser);
    expect(query('moved-here-banner')).not.toBeNull();
  });

  it('goes away with the old profile', async () => {
    await show(cloud);

    expect(query('moved-here-banner')).toBeNull();
  });
});
