import { BreakpointObserver } from '@angular/cdk/layout';
import { HttpErrorResponse } from '@angular/common/http';
import { provideZonelessChangeDetection, signal } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { ActivatedRoute, provideRouter, Router } from '@angular/router';
import { UserAvatarComponent } from '@components/user-avatar/user-avatar.component';
import type { ProfileActivityYear } from '@inkweld/model/profile-activity-year';
import { ProfileBackgroundPlainKind } from '@inkweld/model/profile-background-plain';
import {
  ProfileBackgroundPresetKind,
  ProfileBackgroundPresetPresetId,
} from '@inkweld/model/profile-background-preset';
import type { ProfileProject } from '@inkweld/model/profile-project';
import { ProfileVisibility } from '@inkweld/model/profile-visibility';
import type { UserProfile } from '@inkweld/model/user-profile';
import { DialogGatewayService } from '@services/core/dialog-gateway.service';
import { LoggerService } from '@services/core/logger.service';
import { SetupService } from '@services/core/setup.service';
import { UnifiedProjectService } from '@services/local/unified-project.service';
import { ProfilePictureService } from '@services/user/profile-picture.service';
import { UnifiedUserService } from '@services/user/unified-user.service';
import { UserProfileService } from '@services/user/user-profile.service';
import { of, Subject, throwError } from 'rxjs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { mockDeep } from 'vitest-mock-extended';

import { NoProfilePictures } from '../../../testing/no-profile-pictures';
import { skipTimerWaits } from '../../../testing/skip-timer-waits';
import { translocoTestProvider } from '../../../testing/transloco-test-provider';
import { UserProfileComponent } from './user-profile.component';

const makeProject = (
  overrides: Partial<ProfileProject> = {}
): ProfileProject => ({
  slug: 'novel',
  title: 'Novel',
  description: 'A book',
  updatedDate: 1,
  isPublic: false,
  hasAccess: false,
  ...overrides,
});

const makeProfile = (overrides: Partial<UserProfile> = {}): UserProfile => ({
  username: 'alice',
  name: 'Alice',
  bio: 'Writes things.',
  hasAvatar: false,
  isOwner: false,
  appearance: {
    background: { kind: ProfileBackgroundPlainKind.Plain },
    hasBanner: false,
  },
  sections: { activity: true, projects: true },
  projects: [makeProject()],
  ...overrides,
});

const makeActivity = (
  overrides: Partial<ProfileActivityYear> = {}
): ProfileActivityYear => ({
  year: 2026,
  timeZone: 'UTC',
  days: [{ day: '2026-01-01', words: 10, sessions: 1 }],
  totalWords: 10,
  activeDays: 1,
  longestStreak: 1,
  currentStreak: 0,
  availableYears: [2026, 2025],
  ...overrides,
});

describe('UserProfileComponent', () => {
  let fixture: ComponentFixture<UserProfileComponent>;
  let component: UserProfileComponent;
  let profileService: ReturnType<typeof mockDeep<UserProfileService>>;
  let dialogGateway: ReturnType<typeof mockDeep<DialogGatewayService>>;
  let mode: 'server' | 'local';
  let isAuthenticated: ReturnType<typeof signal<boolean>>;
  let currentUser: ReturnType<typeof signal<Record<string, unknown>>>;
  let localProjects: ReturnType<typeof signal<Record<string, unknown>[]>>;
  let loadProjects: ReturnType<typeof vi.fn>;

  const setup = async (username = 'alice', mobile = false) => {
    await TestBed.configureTestingModule({
      imports: [translocoTestProvider(), UserProfileComponent],
      providers: [
        provideZonelessChangeDetection(),
        provideRouter([]),
        {
          provide: ActivatedRoute,
          useValue: { paramMap: of({ get: () => username }) },
        },
        { provide: UserProfileService, useValue: profileService },
        { provide: DialogGatewayService, useValue: dialogGateway },
        { provide: LoggerService, useValue: mockDeep<LoggerService>() },
        { provide: ProfilePictureService, useClass: NoProfilePictures },
        {
          provide: SetupService,
          useValue: {
            getMode: () => mode,
            getServerUrl: () => 'https://ink.example',
          },
        },
        {
          provide: UnifiedUserService,
          useValue: { isAuthenticated, currentUser },
        },
        {
          provide: UnifiedProjectService,
          useValue: { loadProjects, projects: localProjects },
        },
        {
          provide: BreakpointObserver,
          useValue: { observe: () => of({ matches: mobile, breakpoints: {} }) },
        },
      ],
    }).compileComponents();

    skipTimerWaits();
    fixture = TestBed.createComponent(UserProfileComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
    // paramMap is debounced by 10ms.
    await new Promise(r => setTimeout(r, 30));
    await fixture.whenStable();
    fixture.detectChanges();
  };

  beforeEach(() => {
    TestBed.resetTestingModule();
    profileService = mockDeep<UserProfileService>();
    dialogGateway = mockDeep<DialogGatewayService>();
    mode = 'server';
    isAuthenticated = signal(true);
    currentUser = signal({
      username: 'alice',
      name: 'Alice',
      hasAvatar: false,
    });
    localProjects = signal([]);
    loadProjects = vi.fn().mockResolvedValue(undefined);
    profileService.getProfile.mockReturnValue(of(makeProfile()));
    profileService.getActivity.mockReturnValue(of(makeActivity()));
  });

  it('loads the profile for the route username and renders it', async () => {
    await setup();
    expect(profileService.getProfile).toHaveBeenCalledWith('alice');
    expect(component.loadState()).toBe('ready');
    const el: HTMLElement = fixture.nativeElement;
    expect(
      el.querySelector('[data-testid="profile-name"]')?.textContent
    ).toContain('Alice');
    expect(
      el.querySelector('[data-testid="profile-bio"]')?.textContent
    ).toContain('Writes things.');
    expect(el.querySelector('[data-testid="profile-activity"]')).not.toBeNull();
    expect(el.querySelector('[data-testid="profile-projects"]')).not.toBeNull();
    expect(el.querySelector('[data-testid="profile-edit-button"]')).toBeNull();
  });

  it('loads activity only when the section is visible', async () => {
    await setup();
    expect(profileService.getActivity).toHaveBeenCalledWith('alice', undefined);
    expect(component.activity()?.year).toBe(2026);

    profileService.getActivity.mockClear();
    profileService.getProfile.mockReturnValue(
      of(makeProfile({ sections: { activity: false, projects: true } }))
    );
    TestBed.resetTestingModule();
    await setup();
    expect(profileService.getActivity).not.toHaveBeenCalled();
    expect(
      fixture.nativeElement.querySelector('[data-testid="profile-activity"]')
    ).toBeNull();
  });

  it('hides the projects section when not visible', async () => {
    profileService.getProfile.mockReturnValue(
      of(
        makeProfile({
          sections: { activity: true, projects: false },
          projects: undefined,
        })
      )
    );
    await setup();
    expect(
      fixture.nativeElement.querySelector('[data-testid="profile-projects"]')
    ).toBeNull();
  });

  it('shows owner affordances and reloads after editing', async () => {
    profileService.getProfile.mockReturnValue(
      of(
        makeProfile({
          isOwner: true,
          visibility: {
            profile: ProfileVisibility.Members,
            activity: ProfileVisibility.Public,
            projects: ProfileVisibility.Private,
          },
        })
      )
    );
    dialogGateway.openUserSettingsDialog.mockResolvedValue(undefined);
    await setup();
    const el: HTMLElement = fixture.nativeElement;
    expect(
      el.querySelector('[data-testid="profile-visibility-badge"]')?.textContent
    ).toContain('Visible to members');
    el.querySelector<HTMLButtonElement>(
      '[data-testid="profile-edit-button"]'
    )!.click();
    await fixture.whenStable();
    expect(dialogGateway.openUserSettingsDialog).toHaveBeenCalledWith(
      'account'
    );
    expect(profileService.getProfile).toHaveBeenCalledTimes(2);
  });

  it('renders the private state on 403, with a sign-in hint for anonymous visitors', async () => {
    isAuthenticated.set(false);
    profileService.getProfile.mockReturnValue(
      throwError(() => new HttpErrorResponse({ status: 403 }))
    );
    await setup();
    expect(component.loadState()).toBe('private');
    const el: HTMLElement = fixture.nativeElement;
    expect(el.querySelector('[data-testid="profile-private"]')).not.toBeNull();
    expect(el.querySelector('.hint')).not.toBeNull();
    expect(profileService.getActivity).not.toHaveBeenCalled();
  });

  it('renders not-found on 404 and error on anything else', async () => {
    profileService.getProfile.mockReturnValue(
      throwError(() => new HttpErrorResponse({ status: 404 }))
    );
    await setup();
    expect(component.loadState()).toBe('not-found');
    expect(
      fixture.nativeElement.querySelector('[data-testid="profile-not-found"]')
    ).not.toBeNull();

    TestBed.resetTestingModule();
    profileService.getProfile.mockReturnValue(
      throwError(() => new Error('boom'))
    );
    await setup();
    expect(component.loadState()).toBe('error');
    expect(component.loadError()).toBe(true);
  });

  it('marks activity as errored without failing the page', async () => {
    profileService.getActivity.mockReturnValue(
      throwError(() => new Error('x'))
    );
    await setup();
    expect(component.loadState()).toBe('ready');
    expect(component.activityError()).toBe(true);
    expect(
      fixture.nativeElement.querySelector('.section-error')
    ).not.toBeNull();
  });

  it('reloads activity for a different year', async () => {
    await setup();
    profileService.getActivity.mockReturnValue(
      of(makeActivity({ year: 2025 }))
    );
    component.onYearChange(2025);
    await fixture.whenStable();
    expect(profileService.getActivity).toHaveBeenLastCalledWith('alice', 2025);
    expect(component.activity()?.year).toBe(2025);
  });

  it('ignores a stale activity response after the year changes', async () => {
    await setup();
    const slow = new Subject<ProfileActivityYear>();
    profileService.getActivity.mockReturnValueOnce(slow.asObservable());
    component.onYearChange(2024);
    profileService.getActivity.mockReturnValueOnce(
      of(makeActivity({ year: 2025 }))
    );
    component.onYearChange(2025);
    await fixture.whenStable();
    expect(component.activity()?.year).toBe(2025);

    // The 2024 request completes late and must not win.
    slow.next(makeActivity({ year: 2024 }));
    slow.complete();
    await fixture.whenStable();
    expect(component.activity()?.year).toBe(2025);
    expect(component.activityLoading()).toBe(false);
  });

  it('ignores a stale profile response after the username changes', async () => {
    const slow = new Subject<UserProfile>();
    profileService.getProfile.mockReturnValueOnce(slow.asObservable());
    await setup('alice');
    expect(component.loadState()).toBe('loading');

    profileService.getProfile.mockReturnValueOnce(
      of(makeProfile({ username: 'bob', name: 'Bob' }))
    );
    await component.loadProfile('bob');
    expect(component.profile()?.username).toBe('bob');

    slow.next(makeProfile({ username: 'alice' }));
    slow.complete();
    await fixture.whenStable();
    expect(component.profile()?.username).toBe('bob');
  });

  it('falls back to the local user in local mode', async () => {
    mode = 'local';
    localProjects.set([{ slug: 'p', title: 'Local Book', description: null }]);
    await setup('alice');
    expect(profileService.getProfile).not.toHaveBeenCalled();
    expect(loadProjects).toHaveBeenCalled();
    expect(component.loadState()).toBe('ready');
    expect(component.isOwner()).toBe(true);
    expect(component.projects().map(p => p.title)).toEqual(['Local Book']);
    expect(component.profile()?.sections.activity).toBe(false);
  });

  it('is not-found for anyone but the local user in local mode', async () => {
    mode = 'local';
    await setup('someone-else');
    expect(component.loadState()).toBe('not-found');
  });

  it('tracks the mobile breakpoint and navigates home', async () => {
    await setup('alice', true);
    expect(component.isMobile()).toBe(true);
    const navigate = vi
      .spyOn(TestBed.inject(Router), 'navigate')
      .mockResolvedValue(true);
    component.navigateHome();
    expect(navigate).toHaveBeenCalledWith(['/']);
  });

  it('paints a plain backdrop by default, with no banner', async () => {
    await setup();
    const page: HTMLElement = fixture.nativeElement.querySelector(
      '[data-testid="profile-page"]'
    );
    expect(page.classList.contains('plain-backdrop')).toBe(true);
    expect(page.style.getPropertyValue('--app-bg-image')).toBe('none');
    expect(component.backdrop()).toBeNull();
    expect(
      fixture.nativeElement.querySelector('[data-testid="profile-banner"]')
    ).toBeNull();
  });

  it("paints the owner's preset backdrop and banner for every visitor", async () => {
    profileService.getBanner.mockReturnValue(of(new Blob(['img'])));
    profileService.getProfile.mockReturnValue(
      of(
        makeProfile({
          appearance: {
            background: {
              kind: ProfileBackgroundPresetKind.Preset,
              presetId: ProfileBackgroundPresetPresetId.Dusk,
            },
            hasBanner: true,
          },
        })
      )
    );
    await setup();
    const page: HTMLElement = fixture.nativeElement.querySelector(
      '[data-testid="profile-page"]'
    );
    expect(page.classList.contains('plain-backdrop')).toBe(false);
    expect(page.style.getPropertyValue('--app-bg-image')).toContain(
      'linear-gradient'
    );
    expect(page.style.getPropertyValue('--app-bg-color')).toBe('#2b1b3d');
    expect(
      fixture.nativeElement.querySelector('[data-testid="profile-banner"]')
    ).not.toBeNull();
    expect(profileService.getBanner).toHaveBeenCalledWith('alice', 0);
  });

  it('falls back to plain for a preset the client does not know', async () => {
    profileService.getProfile.mockReturnValue(
      of(
        makeProfile({
          appearance: {
            background: {
              kind: ProfileBackgroundPresetKind.Preset,
              presetId: 'retired' as ProfileBackgroundPresetPresetId,
            },
            hasBanner: false,
          },
        })
      )
    );
    await setup();
    expect(component.backdrop()).toBeNull();
  });

  it('lets the owner customise the page and reloads when something changed', async () => {
    profileService.getProfile.mockReturnValue(
      of(makeProfile({ isOwner: true }))
    );
    dialogGateway.openProfileAppearanceDialog.mockResolvedValue(true);
    await setup();
    profileService.getProfile.mockClear();

    const button: HTMLButtonElement = fixture.nativeElement.querySelector(
      '[data-testid="profile-customise-button"]'
    );
    expect(button).not.toBeNull();
    button.click();
    await fixture.whenStable();

    expect(dialogGateway.openProfileAppearanceDialog).toHaveBeenCalledWith({
      username: 'alice',
      appearance: {
        background: { kind: ProfileBackgroundPlainKind.Plain },
        hasBanner: false,
      },
    });
    expect(component.bannerVersion()).toBe(1);
    expect(profileService.getProfile).toHaveBeenCalledWith('alice');
  });

  it('does not reload when the customise dialog changed nothing', async () => {
    profileService.getProfile.mockReturnValue(
      of(makeProfile({ isOwner: true }))
    );
    dialogGateway.openProfileAppearanceDialog.mockResolvedValue(false);
    await setup();
    profileService.getProfile.mockClear();

    component.openCustomiseDialog();
    await fixture.whenStable();
    expect(component.bannerVersion()).toBe(0);
    expect(profileService.getProfile).not.toHaveBeenCalled();
  });

  it('hides the customise button in local mode and for visitors', async () => {
    await setup();
    expect(
      fixture.nativeElement.querySelector(
        '[data-testid="profile-customise-button"]'
      )
    ).toBeNull();

    mode = 'local';
    TestBed.resetTestingModule();
    await setup();
    expect(component.isOwner()).toBe(true);
    expect(component.backdrop()).toBeNull();
    expect(
      fixture.nativeElement.querySelector(
        '[data-testid="profile-customise-button"]'
      )
    ).toBeNull();
  });

  describe('the picture', () => {
    const avatar = () =>
      fixture.debugElement.query(By.directive(UserAvatarComponent))
        .componentInstance as UserAvatarComponent;

    /** Changes the picture in the dialog, or closes it without a change. */
    const edit = async (change: { hasAvatar: boolean } | null) => {
      dialogGateway.openEditAvatarDialog.mockImplementation(() => {
        if (change) currentUser.update(user => ({ ...user, ...change }));
        return Promise.resolve(!!change);
      });
      fixture.nativeElement.querySelector('.user-avatar-container').click();
      await fixture.whenStable();
      fixture.detectChanges();
    };

    it('shows the first one as soon as it is saved, and none once it is removed', async () => {
      profileService.getProfile.mockReturnValue(
        of(makeProfile({ isOwner: true, hasAvatar: false }))
      );
      await setup();
      // What this device has noted can be older than the server's answer
      currentUser.update(user => ({ ...user, hasAvatar: true }));
      await edit(null);
      expect(avatar().hasAvatar()).toBe(false);

      await edit({ hasAvatar: true });
      expect(avatar().hasAvatar()).toBe(true);

      await edit({ hasAvatar: false });
      expect(avatar().hasAvatar()).toBe(false);
    });

    it.each([
      ['looks for one where nothing is noted', undefined, true],
      ['knows that there is none', false, false],
    ])('without a server %s', async (_what, hasAvatar, expected) => {
      mode = 'local';
      currentUser.set({ username: 'alice', name: 'Alice', hasAvatar });
      await setup();
      expect(avatar().hasAvatar()).toBe(expected);
    });
  });

  describe('the projects', () => {
    const cards = () =>
      Array.from(
        (fixture.nativeElement as HTMLElement).querySelectorAll(
          '[data-testid="profile-project"]'
        )
      );
    const links = () => cards().map(card => card.getAttribute('href'));

    it("link to the project for its owner, the writers' own app", async () => {
      profileService.getProfile.mockReturnValue(
        of(
          makeProfile({
            isOwner: true,
            projects: [makeProject({ isPublic: true })],
          })
        )
      );
      await setup();
      expect(links()).toEqual(['/alice/novel']);
    });

    it('link to what the reader may open, and only to that', async () => {
      profileService.getProfile.mockReturnValue(
        of(
          makeProfile({
            projects: [
              makeProject({ slug: 'shared', hasAccess: true, isPublic: true }),
              makeProject({ slug: 'public', isPublic: true }),
              makeProject({ slug: 'private', title: 'Not out yet' }),
            ],
          })
        )
      );
      await setup();

      expect(links()).toEqual([
        '/alice/shared',
        `${location.origin}/public/alice/public?server=https%3A%2F%2Fink.example`,
        null,
      ]);
      expect(cards().map(card => card.tagName)).toEqual(['A', 'A', 'DIV']);
      expect(cards()[2].textContent).toContain('Not out yet');
    });

    it('have no links into nowhere with an earlier server', async () => {
      const { isPublic: _p, hasAccess: _a, ...project } = makeProject();
      profileService.getProfile.mockReturnValue(
        of(makeProfile({ projects: [project as ProfileProject] }))
      );
      await setup();
      expect(links()).toEqual([null]);
    });
  });
});
