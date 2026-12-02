import { provideZonelessChangeDetection, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { ThemeService } from '@themes/theme.service';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { translocoTestProvider } from '../../../testing/transloco-test-provider';
import { UnifiedUserService } from '../user/unified-user.service';
import { CommandRegistryService } from './command-registry.service';
import { DialogGatewayService } from './dialog-gateway.service';
import { GlobalCommandsService } from './global-commands.service';
import { PublicProjectContextService } from './public-project-context.service';
import { QuickOpenService } from './quick-open.service';
import { TutorialService } from './tutorial.service';

describe('GlobalCommandsService', () => {
  let service: GlobalCommandsService;
  let registry: CommandRegistryService;
  let quickOpen: {
    open: ReturnType<typeof vi.fn>;
    hasProject: ReturnType<typeof vi.fn>;
  };
  let dialogGateway: {
    openKeyboardShortcutsDialog: ReturnType<typeof vi.fn>;
    openUserSettingsDialog: ReturnType<typeof vi.fn>;
  };
  let theme: { update: ReturnType<typeof vi.fn> };
  let tutorial: { start: ReturnType<typeof vi.fn> };
  let router: { url: string; navigate: ReturnType<typeof vi.fn> };
  const authenticated = signal(true);
  const publicActive = signal(false);

  beforeEach(() => {
    authenticated.set(true);
    publicActive.set(false);
    quickOpen = {
      open: vi.fn().mockResolvedValue(undefined),
      hasProject: vi.fn().mockReturnValue(false),
    };
    dialogGateway = {
      openKeyboardShortcutsDialog: vi.fn().mockResolvedValue(undefined),
      openUserSettingsDialog: vi.fn().mockResolvedValue(undefined),
    };
    theme = { update: vi.fn() };
    tutorial = { start: vi.fn().mockReturnValue(true) };
    router = { url: '/', navigate: vi.fn().mockResolvedValue(true) };

    TestBed.configureTestingModule({
      imports: [translocoTestProvider()],
      providers: [
        provideZonelessChangeDetection(),
        { provide: QuickOpenService, useValue: quickOpen },
        { provide: DialogGatewayService, useValue: dialogGateway },
        { provide: ThemeService, useValue: theme },
        { provide: TutorialService, useValue: tutorial },
        { provide: Router, useValue: router },
        {
          provide: UnifiedUserService,
          useValue: { isAuthenticated: authenticated },
        },
        {
          provide: PublicProjectContextService,
          useValue: { active: publicActive },
        },
      ],
    });
    service = TestBed.inject(GlobalCommandsService);
    registry = TestBed.inject(CommandRegistryService);
    service.register();
  });

  afterEach(() => service.dispose());

  const visibleIds = (): string[] =>
    registry
      .commands()
      .filter(c => registry.isVisible(c))
      .map(c => c.id);

  it('registers once', () => {
    const count = registry.commands().length;
    service.register();
    expect(registry.commands()).toHaveLength(count);
  });

  it('opens the palette in commands mode, but keeps it out of the palette list', () => {
    const palette = registry.get('palette.open')!;
    expect(palette.shortcuts).toEqual(['Mod-Shift-p', 'Mod-k']);
    expect(palette.showInPalette).toBe(false);
    registry.run('palette.open');
    expect(quickOpen.open).toHaveBeenCalledWith('commands');
  });

  it('offers quick open and project search only in a project', () => {
    expect(visibleIds()).not.toContain('quickOpen.files');
    expect(visibleIds()).not.toContain('search.project');
    quickOpen.hasProject.mockReturnValue(true);
    expect(visibleIds()).toContain('quickOpen.files');
    expect(visibleIds()).toContain('search.project');
    registry.run('quickOpen.files');
    expect(quickOpen.open).toHaveBeenCalledWith('files');
  });

  it('opens the shortcut sheet with ? and Mod-/', () => {
    expect(registry.get('help.shortcuts')?.shortcuts).toEqual(['?', 'Mod-/']);
    registry.run('help.shortcuts');
    expect(dialogGateway.openKeyboardShortcutsDialog).toHaveBeenCalled();
  });

  it('switches theme', () => {
    registry.run('view.themeLight');
    registry.run('view.themeDark');
    registry.run('view.themeSystem');
    expect(theme.update.mock.calls.map(c => c[0])).toEqual([
      'light-theme',
      'dark-theme',
      'system',
    ]);
  });

  it('opens user settings only when signed in', () => {
    registry.run('general.userSettings');
    expect(dialogGateway.openUserSettingsDialog).toHaveBeenCalled();
    authenticated.set(false);
    expect(visibleIds()).not.toContain('general.userSettings');
  });

  it('offers going home away from the home page', () => {
    expect(visibleIds()).not.toContain('navigation.home');
    router.url = '/alice/novel?x=1';
    expect(visibleIds()).toContain('navigation.home');
    registry.run('navigation.home');
    expect(router.navigate).toHaveBeenCalledWith(['/']);
  });

  it('starts the home tour on the home page', () => {
    registry.run('help.startTour');
    expect(tutorial.start).toHaveBeenCalledWith('home');
  });

  it('starts the project tour in a project', () => {
    router.url = '/alice/novel';
    quickOpen.hasProject.mockReturnValue(true);
    registry.run('help.startTour');
    expect(tutorial.start).toHaveBeenCalledWith('project');
  });

  it('offers no tour on other pages or public links', () => {
    router.url = '/settings';
    expect(visibleIds()).not.toContain('help.startTour');
    router.url = '/';
    publicActive.set(true);
    expect(visibleIds()).not.toContain('help.startTour');
  });

  it('removes its commands on dispose', () => {
    service.dispose();
    expect(registry.get('palette.open')).toBeUndefined();
  });
});
