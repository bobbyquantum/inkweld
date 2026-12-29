import { provideZonelessChangeDetection, signal } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { OAuthService, type PublicOAuthSession } from '@inkweld/index';
import {
  type InstallMode,
  PwaInstallService,
} from '@services/core/pwa-install.service';
import { StorageContextService } from '@services/core/storage-context.service';
import { SystemConfigService } from '@services/core/system-config.service';
import { TutorialService } from '@services/core/tutorial.service';
import { type Observable, of, throwError } from 'rxjs';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { translocoTestProvider } from '../../../../../testing/transloco-test-provider';
import { SettingsService } from '../../../../services/core/settings.service';
import { GeneralSettingsComponent } from './general-settings.component';

describe('GeneralSettingsComponent', () => {
  let fixture: ComponentFixture<GeneralSettingsComponent>;
  let tutorial: TutorialService;
  let stored: Record<string, unknown>;
  const markdownShortcuts = signal(false);
  const aiAllowed = signal(false);
  const installMode = signal<InstallMode>('none');
  const installed = signal(false);
  const ownStorageKey = signal<string | null>(null);
  const install = vi.fn().mockResolvedValue(true);
  const isServerMode = signal(true);
  const isMcpEnabled = signal(true);
  const isAiKillSwitchEnabled = signal(false);
  const listOAuthSessions = vi.fn<() => Observable<PublicOAuthSession[]>>();

  beforeEach(async () => {
    stored = {};
    isServerMode.set(true);
    isMcpEnabled.set(true);
    isAiKillSwitchEnabled.set(false);
    listOAuthSessions.mockReset().mockReturnValue(of([]));
    markdownShortcuts.set(false);
    aiAllowed.set(false);
    installMode.set('none');
    installed.set(false);
    ownStorageKey.set(null);
    install.mockClear();

    await TestBed.configureTestingModule({
      imports: [GeneralSettingsComponent, translocoTestProvider()],
      providers: [
        provideZonelessChangeDetection(),
        provideRouter([]),
        {
          provide: PwaInstallService,
          useValue: { mode: installMode, installed, ownStorageKey, install },
        },
        { provide: StorageContextService, useValue: { isServerMode } },
        {
          provide: SystemConfigService,
          useValue: { isMcpEnabled, isAiKillSwitchEnabled },
        },
        { provide: OAuthService, useValue: { listOAuthSessions } },
        {
          provide: SettingsService,
          useValue: {
            getSetting: (key: string, defaultValue: unknown) =>
              stored[key] ?? defaultValue,
            markdownShortcuts,
            setMarkdownShortcuts: vi.fn((value: boolean) => {
              markdownShortcuts.set(value);
            }),
            aiAllowed,
            setAiAllowed: vi.fn((value: boolean) => {
              aiAllowed.set(value);
            }),
            setSetting: vi.fn((key: string, value: unknown) => {
              stored[key] = value;
            }),
          },
        },
      ],
    }).compileComponents();

    tutorial = TestBed.inject(TutorialService);
    fixture = TestBed.createComponent(GeneralSettingsComponent);
    await settle();
  });

  /** Render, then let pending async state settle before asserting. */
  async function settle(): Promise<void> {
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  /**
   * The rendered "offer guided tours" switch. A slide toggle is a
   * `button[role="switch"]`, not a checkbox input, so its state is read from
   * `aria-checked`.
   */
  function toursToggle(): HTMLButtonElement {
    return fixture.nativeElement.querySelector(
      '[data-testid="show-tours-toggle"] button[role="switch"]'
    );
  }

  function toursOn(): boolean {
    return toursToggle().getAttribute('aria-checked') === 'true';
  }

  it('shows tours as on by default', () => {
    expect(toursOn()).toBe(true);
  });

  it('turns tours off from the toggle', async () => {
    toursToggle().click();
    await settle();

    expect(tutorial.toursEnabled()).toBe(false);
    expect(stored['tutorialsEnabled']).toBe(false);
  });

  it('reflects an opt-out made from the tour card', async () => {
    tutorial.setToursEnabled(false);
    await settle();

    expect(toursOn()).toBe(false);

    toursToggle().click();
    await settle();

    expect(tutorial.toursEnabled()).toBe(true);
    expect(stored['tutorialsEnabled']).toBe(true);
  });

  describe('Markdown shortcuts', () => {
    function shortcutsSwitch(): HTMLButtonElement {
      return fixture.nativeElement.querySelector(
        '[data-testid="markdown-shortcuts-toggle"] button[role="switch"]'
      );
    }

    it('is off by default', () => {
      expect(shortcutsSwitch().getAttribute('aria-checked')).toBe('false');
    });

    it('turns on from the toggle', async () => {
      shortcutsSwitch().click();
      await settle();

      expect(markdownShortcuts()).toBe(true);
      expect(shortcutsSwitch().getAttribute('aria-checked')).toBe('true');
    });
  });

  describe('AI preference', () => {
    const toggle = (testId: string): HTMLButtonElement =>
      (fixture.nativeElement as HTMLElement).querySelector(
        `[data-testid="${testId}"] button`
      )!;

    it('offers No AI and Allow AI, starting on No AI', () => {
      expect(toggle('ai-preference-none').getAttribute('aria-checked')).toBe(
        'true'
      );
    });

    it('records Allow AI', async () => {
      toggle('ai-preference-allow').click();
      await settle();
      expect(aiAllowed()).toBe(true);
    });
  });

  describe('AI apps that are still connected', () => {
    const app = (
      name: string,
      access: Partial<PublicOAuthSession> = {}
    ): PublicOAuthSession => ({
      id: `session-${name}`,
      client: { id: name, name, logoUri: null },
      createdAt: 0,
      lastUsedAt: null,
      projectCount: 1,
      ...access,
    });

    const hint = (): HTMLElement | null =>
      (fixture.nativeElement as HTMLElement).querySelector(
        '[data-testid="ai-connected-apps"]'
      );

    /** Opens the tab again, with these apps on the account. */
    async function openWith(
      sessions: Observable<PublicOAuthSession[]>
    ): Promise<void> {
      listOAuthSessions.mockReturnValue(sessions);
      fixture = TestBed.createComponent(GeneralSettingsComponent);
      await settle();
    }

    it('are named beside No AI, and shown from there', async () => {
      await openWith(of([app('Claude')]));
      const showApps = vi.fn();
      fixture.componentInstance.showApps.subscribe(showApps);

      expect(hint()!.textContent).toContain(
        'Claude is still connected to your account'
      );
      hint()!.querySelector('button')!.click();
      expect(showApps).toHaveBeenCalled();
    });

    it('are counted when there are several', async () => {
      await openWith(
        of([
          app('Claude'),
          app('ChatGPT', { projectCount: 0, accessAllProjects: true }),
          app('Nothing left', { projectCount: 0 }),
        ])
      );
      expect(hint()!.textContent).toContain('2 AI apps are still connected');
    });

    it('need no word while AI is allowed', async () => {
      await openWith(of([app('Claude')]));
      aiAllowed.set(true);
      await settle();
      expect(hint()).toBeNull();
    });

    it('are left out when there are none, or none can be listed', async () => {
      expect(hint()).toBeNull();
      await openWith(throwError(() => new Error('offline')));
      expect(hint()).toBeNull();
    });

    it.each([
      ['without a server', () => isServerMode.set(false)],
      ['on a server without MCP', () => isMcpEnabled.set(false)],
      ['while the server has AI off', () => isAiKillSwitchEnabled.set(true)],
    ])('are not asked for %s', async (_where, change) => {
      listOAuthSessions.mockClear();
      change();
      await openWith(of([app('Claude')]));
      expect(listOAuthSessions).not.toHaveBeenCalled();
      expect(hint()).toBeNull();
    });
  });

  describe('Install app', () => {
    const query = (testId: string): HTMLElement | null =>
      (fixture.nativeElement as HTMLElement).querySelector(
        `[data-testid="${testId}"]`
      );

    it('is hidden when the browser cannot install', () => {
      expect(query('install-app-section')).toBeNull();
    });

    it('installs from the button when the browser can prompt', async () => {
      installMode.set('prompt');
      await settle();

      query('settings-install-app-button')?.click();

      expect(install).toHaveBeenCalled();
    });

    it('explains Add to Home Screen on iPhone and iPad', async () => {
      installMode.set('ios');
      await settle();

      expect(query('settings-install-app-button')).toBeNull();
      expect(query('settings-install-app-ios')?.textContent).toContain(
        'Add to Home Screen'
      );
      expect(query('settings-install-app-storage')).toBeNull();
    });

    it('says when the projects do not come along', async () => {
      installMode.set('ios');
      ownStorageKey.set('home.installBanner.ownStorageBrowser');
      await settle();

      expect(query('settings-install-app-storage')?.textContent).toContain(
        'starts empty'
      );
    });

    it('says so when already installed', async () => {
      installed.set(true);
      await settle();

      expect(query('install-app-installed')).not.toBeNull();
    });
  });
});
