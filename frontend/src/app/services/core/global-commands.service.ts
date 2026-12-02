import { inject, Injectable, Injector } from '@angular/core';
import { Router } from '@angular/router';
import { type TutorialTourId } from '@models/tutorial';
import { ThemeService } from '@themes/theme.service';
import { appUrl } from '@utils/app-base';

import { UnifiedUserService } from '../user/unified-user.service';
import {
  type AppCommand,
  CommandRegistryService,
} from './command-registry.service';
import { DialogGatewayService } from './dialog-gateway.service';
import { PublicProjectContextService } from './public-project-context.service';
import { QuickOpenService } from './quick-open.service';
import { TutorialService } from './tutorial.service';

/** Same breakpoint as the project page: tours are desktop-only there. */
const MOBILE_QUERY = '(max-width: 759px)';

/**
 * Registers the commands that exist on every page: the palette and quick
 * open, project search, the shortcut sheet, theme, user settings, the guided
 * tour and going home. Page-specific commands are registered by their page
 * (see `pages/project/project-commands.ts`).
 *
 * This service is created by the app root, so anything heavy (the project
 * search dialog and the editor stack behind it) is imported when its command
 * runs, not here.
 */
@Injectable({ providedIn: 'root' })
export class GlobalCommandsService {
  private readonly registry = inject(CommandRegistryService);
  private readonly quickOpen = inject(QuickOpenService);
  private readonly dialogGateway = inject(DialogGatewayService);
  private readonly themeService = inject(ThemeService);
  private readonly userService = inject(UnifiedUserService);
  private readonly publicContext = inject(PublicProjectContextService);
  private readonly tutorialService = inject(TutorialService);
  private readonly router = inject(Router);
  private readonly injector = inject(Injector);

  private unregister: (() => void) | null = null;

  /** Register the global commands. Safe to call more than once. */
  register(): void {
    if (this.unregister) return;
    this.unregister = this.registry.register(this.buildCommands());
  }

  /** Remove the global commands again. */
  dispose(): void {
    this.unregister?.();
    this.unregister = null;
  }

  private readonly hasProject = (): boolean => this.quickOpen.hasProject();

  buildCommands(): AppCommand[] {
    return [
      {
        id: 'palette.open',
        labelKey: 'app.commands.openPalette',
        icon: 'terminal',
        category: 'general',
        shortcuts: ['Mod-Shift-p', 'Mod-k'],
        showInPalette: false,
        run: () => this.quickOpen.open('commands'),
      },
      {
        id: 'quickOpen.files',
        labelKey: 'app.commands.quickOpen',
        keywordsKey: 'app.commands.keywords.quickOpen',
        icon: 'file_open',
        category: 'navigation',
        shortcuts: ['Mod-p'],
        visible: this.hasProject,
        run: () => this.quickOpen.open('files'),
      },
      {
        id: 'search.project',
        labelKey: 'app.commands.projectSearch',
        keywordsKey: 'app.commands.keywords.projectSearch',
        icon: 'manage_search',
        category: 'find',
        shortcuts: ['Mod-Shift-f'],
        visible: this.hasProject,
        run: () => this.openProjectSearch(),
      },
      {
        id: 'help.shortcuts',
        labelKey: 'app.commands.showShortcuts',
        keywordsKey: 'app.commands.keywords.shortcuts',
        icon: 'keyboard',
        category: 'help',
        shortcuts: ['?', 'Mod-/'],
        run: () => this.dialogGateway.openKeyboardShortcutsDialog(),
      },
      {
        id: 'help.startTour',
        labelKey: 'app.commands.startTour',
        keywordsKey: 'app.commands.keywords.tour',
        icon: 'tour',
        category: 'help',
        visible: () => this.tourForCurrentPage() !== null,
        run: () => {
          const tour = this.tourForCurrentPage();
          if (tour) this.tutorialService.start(tour);
        },
      },
      {
        id: 'view.themeLight',
        labelKey: 'app.commands.themeLight',
        keywordsKey: 'app.commands.keywords.theme',
        icon: 'light_mode',
        category: 'view',
        run: () => this.themeService.update('light-theme'),
      },
      {
        id: 'view.themeDark',
        labelKey: 'app.commands.themeDark',
        keywordsKey: 'app.commands.keywords.theme',
        icon: 'dark_mode',
        category: 'view',
        run: () => this.themeService.update('dark-theme'),
      },
      {
        id: 'view.themeSystem',
        labelKey: 'app.commands.themeSystem',
        keywordsKey: 'app.commands.keywords.theme',
        icon: 'brightness_auto',
        category: 'view',
        run: () => this.themeService.update('system'),
      },
      {
        id: 'general.userSettings',
        labelKey: 'app.commands.userSettings',
        keywordsKey: 'app.commands.keywords.userSettings',
        icon: 'settings',
        category: 'general',
        visible: () => this.userService.isAuthenticated(),
        run: () => this.dialogGateway.openUserSettingsDialog(),
      },
      {
        id: 'navigation.home',
        labelKey: 'app.commands.goHome',
        keywordsKey: 'app.commands.keywords.goHome',
        icon: 'home',
        category: 'navigation',
        visible: () =>
          this.currentPath() !== '/' &&
          (this.userService.isAuthenticated() || this.publicContext.active()),
        run: () => this.goHome(),
      },
    ];
  }

  private async openProjectSearch(): Promise<void> {
    const { ProjectSearchService } = await import('./project-search.service');
    this.injector.get(ProjectSearchService).open();
  }

  private goHome(): void {
    // Leaving a public project reloads, to restore the saved profile.
    if (this.publicContext.active()) {
      globalThis.location.assign(appUrl('/'));
      return;
    }
    void this.router.navigate(['/']);
  }

  private currentPath(): string {
    return this.router.url.split(/[?#]/)[0];
  }

  /** The tour the current page offers, as in its account menu. */
  private tourForCurrentPage(): TutorialTourId | null {
    if (this.publicContext.active()) return null;
    if (this.currentPath() === '/') {
      return this.userService.isAuthenticated() ? 'home' : null;
    }
    if (this.hasProject() && !globalThis.matchMedia?.(MOBILE_QUERY).matches) {
      return 'project';
    }
    return null;
  }
}
