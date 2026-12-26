import {
  type EnvironmentProviders,
  type Provider,
  provideZonelessChangeDetection,
} from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { ActivatedRoute, provideRouter, Router } from '@angular/router';
import { TranslocoService } from '@jsverse/transloco';
import { CloudSyncConnectService } from '@services/cloud-sync/cloud-sync-connect.service';
import { CloudSyncEngineService } from '@services/cloud-sync/cloud-sync-engine.service';
import { LoggerService } from '@services/core/logger.service';
import {
  setProfileUpgradeSource,
  takeProfileUpgradeSource,
} from '@services/core/profile-manager.service';
import { UnifiedUserService } from '@services/user/unified-user.service';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { translocoTestProvider } from '../../../testing/transloco-test-provider';
import { CloudSyncCallbackComponent } from './cloud-sync-callback.component';

describe('CloudSyncCallbackComponent', () => {
  let fixture: ComponentFixture<CloudSyncCallbackComponent>;
  let component: CloudSyncCallbackComponent;
  let params: Record<string, string | null>;
  let query: Record<string, string | null>;
  let fragment: string | null;
  let connect: {
    completeAuthorization: ReturnType<typeof vi.fn>;
    completeGoogleAuthorization: ReturnType<typeof vi.fn>;
  };
  let router: { navigate: ReturnType<typeof vi.fn> };
  let userService: { initialize: ReturnType<typeof vi.fn> };
  let engine: {
    initialize: ReturnType<typeof vi.fn>;
    syncNow: ReturnType<typeof vi.fn>;
  };

  const errorText = () => {
    fixture.detectChanges();
    return (fixture.nativeElement as HTMLElement)
      .querySelector('[data-testid="cloud-sync-callback-error"]')
      ?.textContent?.trim();
  };

  async function setup(
    routing: Provider | EnvironmentProviders = {
      provide: Router,
      useValue: router,
    }
  ): Promise<void> {
    await TestBed.configureTestingModule({
      imports: [translocoTestProvider(), CloudSyncCallbackComponent],
      providers: [
        provideZonelessChangeDetection(),
        routing,
        {
          provide: ActivatedRoute,
          useValue: {
            snapshot: {
              paramMap: { get: (k: string) => params[k] ?? null },
              queryParamMap: { get: (k: string) => query[k] ?? null },
              get fragment() {
                return fragment;
              },
            },
          },
        },
        { provide: CloudSyncConnectService, useValue: connect },
        { provide: UnifiedUserService, useValue: userService },
        { provide: CloudSyncEngineService, useValue: engine },
        {
          provide: LoggerService,
          useValue: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
        },
      ],
    }).compileComponents();
    fixture = TestBed.createComponent(CloudSyncCallbackComponent);
    component = fixture.componentInstance;
  }

  beforeEach(() => {
    params = { provider: 'dropbox' };
    query = { code: 'code-1', state: 'state-1' };
    fragment = null;
    connect = {
      completeAuthorization: vi.fn(),
      completeGoogleAuthorization: vi.fn(),
    };
    router = { navigate: vi.fn().mockResolvedValue(true) };
    userService = { initialize: vi.fn().mockResolvedValue(undefined) };
    engine = {
      initialize: vi.fn(),
      syncNow: vi.fn().mockResolvedValue(undefined),
    };
  });

  it('sends an account with existing authors to the setup chooser', async () => {
    connect.completeAuthorization.mockResolvedValue({
      kind: 'choose-profile',
      pending: { existingProfiles: [{ name: 'A', username: 'a', slugs: [] }] },
    });
    await setup();

    fixture.detectChanges();
    await fixture.whenStable();
    await vi.waitFor(() => expect(router.navigate).toHaveBeenCalled());

    expect(connect.completeAuthorization).toHaveBeenCalledWith(
      'dropbox',
      'code-1',
      'state-1'
    );
    // Nothing is configured until the user picks or adds an author
    expect(userService.initialize).not.toHaveBeenCalled();
    expect(engine.initialize).not.toHaveBeenCalled();
    expect(router.navigate).toHaveBeenCalledWith(['/setup'], {
      replaceUrl: true,
      queryParams: { cloud: 'dropbox' },
    });
    expect(component.failure()).toBeNull();
  });

  it('completes a Google sign-in from the URL fragment', async () => {
    params = { provider: 'google-drive' };
    query = {};
    fragment = 'access_token=t&expires_in=3599&state=s';
    connect.completeGoogleAuthorization.mockResolvedValue({
      kind: 'needs-profile',
      pending: {},
    });
    await setup();

    fixture.detectChanges();
    await vi.waitFor(() => expect(router.navigate).toHaveBeenCalled());

    expect(connect.completeGoogleAuthorization).toHaveBeenCalledWith(
      'access_token=t&expires_in=3599&state=s'
    );
    expect(connect.completeAuthorization).not.toHaveBeenCalled();
    expect(router.navigate).toHaveBeenCalledWith(['/setup'], {
      replaceUrl: true,
      queryParams: { cloud: 'google-drive' },
    });
  });

  it('shows why a Google sign-in failed', async () => {
    params = { provider: 'google-drive' };
    connect.completeGoogleAuthorization.mockRejectedValue(
      new Error('You cancelled the Google Drive sign-in.')
    );
    await setup();

    fixture.detectChanges();
    await vi.waitFor(() =>
      expect(errorText()).toBe('You cancelled the Google Drive sign-in.')
    );
    expect(connect.completeGoogleAuthorization).toHaveBeenCalledWith('');
  });

  it('sends a fresh account to the setup profile step', async () => {
    connect.completeAuthorization.mockResolvedValue({
      kind: 'needs-profile',
      pending: {},
    });
    await setup();

    fixture.detectChanges();
    await fixture.whenStable();

    expect(router.navigate).toHaveBeenCalledWith(['/setup'], {
      replaceUrl: true,
      queryParams: { cloud: 'dropbox' },
    });
    expect(userService.initialize).not.toHaveBeenCalled();
    expect(engine.initialize).not.toHaveBeenCalled();
  });

  it('shows a friendly message when the user cancelled at the provider', async () => {
    query = { error: 'access_denied' };
    await setup();

    fixture.detectChanges();
    await fixture.whenStable();

    expect(errorText()).toBe('You cancelled the Dropbox sign-in.');
    expect(connect.completeAuthorization).not.toHaveBeenCalled();
    const el: HTMLElement = fixture.nativeElement;
    expect(
      el.querySelector('[data-testid="cloud-sync-callback-error"]')?.textContent
    ).toContain('cancelled');
  });

  describe('the way back to setup', () => {
    afterEach(() => {
      takeProfileUpgradeSource();
    });

    async function backLink(): Promise<string | null | undefined> {
      query = { error: 'access_denied' };
      await setup(provideRouter([]));
      fixture.detectChanges();
      await fixture.whenStable();
      const el: HTMLElement = fixture.nativeElement;
      return el
        .querySelector('[data-testid="cloud-sync-callback-retry"]')
        ?.getAttribute('href');
    }

    it('goes on with the move that the sign-in was for', async () => {
      setProfileUpgradeSource('local');

      expect(await backLink()).toBe(
        '/setup?mode=cloud&provider=dropbox&upgradeFrom=local'
      );
    });

    it('names no profile when nothing was to be moved', async () => {
      expect(await backLink()).toBe('/setup?mode=cloud&provider=dropbox');
    });
  });

  it('rejects unknown providers', async () => {
    params = { provider: 'icloud' };
    await setup();

    fixture.detectChanges();
    await fixture.whenStable();

    expect(errorText()).toBe('Unknown cloud storage provider.');
    expect(connect.completeAuthorization).not.toHaveBeenCalled();
  });

  it('reports an incomplete response', async () => {
    query = { code: 'only-code' };
    await setup();

    fixture.detectChanges();
    await fixture.whenStable();

    expect(errorText()).toBe('The sign-in response was incomplete.');
  });

  it('shows the error in translations that load after it', async () => {
    query = { code: 'only-code' };
    await setup();
    const transloco = TestBed.inject(TranslocoService);
    fixture.detectChanges();

    transloco.setTranslation(
      { 'app.cloudSyncCallback.incomplete': 'Loaded later' },
      'en'
    );
    await fixture.whenStable();

    expect(errorText()).toBe('Loaded later');
  });

  it('surfaces exchange failures without navigating', async () => {
    connect.completeAuthorization.mockRejectedValue(
      new Error('Authorization state mismatch. Please start again.')
    );
    await setup();

    fixture.detectChanges();
    await fixture.whenStable();

    expect(errorText()).toBe(
      'Authorization state mismatch. Please start again.'
    );
    expect(router.navigate).not.toHaveBeenCalled();
  });
});
