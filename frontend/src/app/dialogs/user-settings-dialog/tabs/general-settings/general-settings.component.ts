import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  type OnInit,
  output,
  signal,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { AiPreferenceComponent } from '@components/ai-preference/ai-preference.component';
import { OAuthService } from '@inkweld/index';
import { TranslocoModule } from '@jsverse/transloco';
import { PwaInstallService } from '@services/core/pwa-install.service';
import { SettingsService } from '@services/core/settings.service';
import { StorageContextService } from '@services/core/storage-context.service';
import { SystemConfigService } from '@services/core/system-config.service';
import { TutorialService } from '@services/core/tutorial.service';
import { firstValueFrom } from 'rxjs';

import {
  APPLE_INSTALL_GUIDE_PATH,
  docsUrl,
} from '../../../../config/docs-links';

/**
 * App-wide preferences that belong to no single screen: the way back from the
 * "Don't show tutorials" opt-out on the first tour card, installing the app
 * (also after its home-screen banner was dismissed), typing behaviour, and
 * the user's own No AI / Allow AI choice.
 */
@Component({
  selector: 'app-general-settings',
  imports: [
    AiPreferenceComponent,
    MatButtonModule,
    MatIconModule,
    MatSlideToggleModule,
    TranslocoModule,
  ],
  templateUrl: './general-settings.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrl: './general-settings.component.scss',
})
export class GeneralSettingsComponent implements OnInit {
  private readonly tutorialService = inject(TutorialService);
  private readonly settingsService = inject(SettingsService);
  private readonly storageContext = inject(StorageContextService);
  private readonly systemConfig = inject(SystemConfigService);
  private readonly oauthService = inject(OAuthService);
  protected readonly pwaInstall = inject(PwaInstallService);
  protected readonly installGuideUrl = docsUrl(APPLE_INSTALL_GUIDE_PATH);

  /** Asks for the tab with the connected apps. */
  readonly showApps = output<void>();

  /** Names of the AI apps that can work with this account's projects */
  private readonly connectedApps = signal<string[]>([]);

  /** The same while "No AI" is chosen, which doesn't disconnect them. */
  protected readonly appsLeft = computed(() =>
    this.settingsService.aiAllowed() ? [] : this.connectedApps()
  );

  ngOnInit(): void {
    void this.loadConnectedApps();
  }

  install(): void {
    void this.pwaInstall.install();
  }

  get markdownShortcuts(): boolean {
    return this.settingsService.markdownShortcuts();
  }

  setMarkdownShortcuts(value: boolean): void {
    this.settingsService.setMarkdownShortcuts(
      typeof value === 'boolean' && value
    );
  }

  get toursEnabled(): boolean {
    return this.tutorialService.toursEnabled();
  }

  setToursEnabled(value: boolean): void {
    this.tutorialService.setToursEnabled(typeof value === 'boolean' && value);
  }

  private async loadConnectedApps(): Promise<void> {
    // Apps connect to an Inkweld Server, and not while it has AI turned off
    if (
      !this.storageContext.isServerMode() ||
      !this.systemConfig.isMcpEnabled() ||
      this.systemConfig.isAiKillSwitchEnabled()
    ) {
      return;
    }
    try {
      const sessions = await firstValueFrom(
        this.oauthService.listOAuthSessions()
      );
      this.connectedApps.set(
        sessions
          .filter(app => app.accessAllProjects || app.projectCount > 0)
          .map(app => app.client.name)
      );
    } catch {
      // Only a hint: their own tab says when they can't be listed
    }
  }
}
