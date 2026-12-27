import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  inject,
  type OnInit,
  signal,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { MatDividerModule } from '@angular/material/divider';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSnackBar } from '@angular/material/snack-bar';
import { ActivatedRoute, Router } from '@angular/router';
import { AiPreferenceComponent } from '@components/ai-preference/ai-preference.component';
import { AnimatedBackdropComponent } from '@components/animated-backdrop/animated-backdrop.component';
import { ThemeToggleComponent } from '@components/theme-toggle/theme-toggle.component';
import { TranslocoModule, TranslocoService } from '@jsverse/transloco';
import { sameUsername } from '@models/cloud-manifest';
import { CloudSyncConfigService } from '@services/cloud-sync/cloud-sync-config.service';
import {
  CloudSyncConnectService,
  type PendingCloudConnection,
} from '@services/cloud-sync/cloud-sync-connect.service';
import { AppModePolicyService } from '@services/core/app-mode-policy.service';
import { DialogGatewayService } from '@services/core/dialog-gateway.service';
import {
  peekProfileUpgradeSource,
  ProfileManagerService,
  setProfileUpgradeSource,
  takeProfileUpgradeSource,
} from '@services/core/profile-manager.service';
import { PwaInstallService } from '@services/core/pwa-install.service';
import {
  buildCloudConfigId,
  type CloudProvider,
  formatMigrationDate,
  getCloudProviderDisplayName,
  ProfileNotEmptyError,
  type StorageConfigType,
  StorageContextService,
} from '@services/core/storage-context.service';
import { StoragePersistenceService } from '@services/core/storage-persistence.service';
import { appBasePath, appUrl } from '@utils/app-base';
import { type UsernameProblem, usernameProblem } from '@utils/username-rules';

import { environment } from '../../../environments/environment';
import {
  APP_PRIVACY_POLICY_PATH,
  APPLE_INSTALL_GUIDE_PATH,
  docsUrl,
} from '../../config/docs-links';
import { SetupService } from '../../services/core/setup.service';

/** Display metadata for a cloud provider option */
interface CloudProviderOption {
  id: CloudProvider;
  name: string;
  icon: string;
  descriptionKey: string;
}

const PROVIDER_OPTIONS: Record<
  CloudProvider,
  Omit<CloudProviderOption, 'id' | 'name'>
> = {
  dropbox: {
    icon: 'cloud',
    descriptionKey: 'app.setup.dropboxDesc',
  },
  nextcloud: {
    icon: 'dns',
    descriptionKey: 'app.setup.nextcloudDesc',
  },
  'google-drive': {
    icon: 'cloud',
    descriptionKey: 'app.setup.googleDriveDesc',
  },
  onedrive: {
    icon: 'cloud',
    descriptionKey: 'app.setup.onedriveDesc',
  },
};

/** Docs path of the Nextcloud CORS and app-password walkthrough */
export const NEXTCLOUD_SETUP_GUIDE_PATH =
  '/user-guide/getting-started/nextcloud-sync';

/** What a Browser profile is called when the user leaves the fields empty */
const DEFAULT_LOCAL_USERNAME = 'local';
const DEFAULT_LOCAL_DISPLAY_NAME = 'Local User';

/** What stands beside a username that a new profile can't have */
const USERNAME_PROBLEM_KEYS: Record<UsernameProblem, string> = {
  characters: 'app.setup.usernameCharacters',
  reserved: 'auth.registration.usernameReserved',
};

/**
 * Server URL input default.
 *
 * - A build with an apiUrl (dev, or a hosted preview with autoConfigure
 *   disabled) pre-fills that server so the user only has to confirm.
 * - A production build has no apiUrl because the Inkweld server serves it
 *   (Docker, native binary), so the page's own origin is that server, plus
 *   the path prefix it is served under (`basePath`, e.g. behind a reverse
 *   proxy or Home Assistant ingress).
 * - A frontend-only hosted build (`frontendOnly`, e.g. inkweld.app on
 *   Cloudflare Pages) has no server of its own to suggest, so the field
 *   starts empty and the user enters their server's address.
 * - A page with no web origin (e.g. opened from `file://`) falls back to the
 *   default port.
 */
export function defaultServerUrl(
  apiUrl: string,
  location: Pick<Location, 'protocol' | 'origin'> | undefined,
  basePath = '',
  frontendOnly = false
): string {
  if (apiUrl) return apiUrl;
  if (frontendOnly) return '';
  if (location?.protocol === 'http:' || location?.protocol === 'https:') {
    return location.origin + basePath;
  }
  return 'http://localhost:8333';
}

@Component({
  selector: 'app-setup',
  imports: [
    AnimatedBackdropComponent,
    MatCardModule,
    MatFormFieldModule,
    MatInputModule,
    MatButtonModule,
    MatIconModule,
    MatDividerModule,
    MatProgressBarModule,
    TranslocoModule,
    ThemeToggleComponent,
    AiPreferenceComponent,
  ],
  templateUrl: './setup.component.html',
  changeDetection: ChangeDetectionStrategy.Eager,
  styleUrl: './setup.component.scss',
})
export class SetupComponent implements OnInit {
  private readonly setupService = inject(SetupService);
  private readonly appModePolicy = inject(AppModePolicyService);
  private readonly transloco = inject(TranslocoService);
  private readonly cloudSyncConfig = inject(CloudSyncConfigService);
  private readonly cloudSyncConnect = inject(CloudSyncConnectService);
  private readonly profileManager = inject(ProfileManagerService);
  private readonly storageContext = inject(StorageContextService);
  private readonly dialogGateway = inject(DialogGatewayService);
  private readonly route = inject(ActivatedRoute);
  private readonly snackBar = inject(MatSnackBar);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);
  private readonly pwaInstall = inject(PwaInstallService);

  /** Safari in a tab: the projects of a Browser profile don't stay for good */
  protected readonly browserDeletes = inject(StoragePersistenceService)
    .deletesUnvisited;

  protected readonly isLoading = this.setupService.isLoading;
  protected readonly showServerSetup = signal(false);
  protected readonly showLocalSetup = signal(false);
  /** Provider picker step of Cloud Sync */
  protected readonly showCloudSetup = signal(false);
  /** Nextcloud connection form (server address plus app password) */
  protected readonly showNextcloudSetup = signal(false);
  /** Profile step of Cloud Sync, after the provider redirect */
  protected readonly showCloudProfileSetup = signal(false);
  /** The account already has authors: continue as one, or add a new one */
  protected readonly showCloudChooseProfile = signal(false);
  /**
   * Upgrading into an author that already exists in the account: some
   * projects share an address and need a new one before copying
   */
  protected readonly showCloudClash = signal(false);
  /** Projects of the source profile that clash with the destination author */
  protected readonly clashes = signal<
    { slug: string; title: string; newSlug: string }[]
  >([]);
  /** The author in the account that the clash step copies into */
  private clashDestination: { name: string; username: string } | null = null;
  /**
   * Why an upgrade stops before anything is copied: this device has a profile
   * for that author already, or data that an earlier one left behind
   */
  protected readonly upgradeRefusal = signal<'linked' | 'leftover' | null>(
    null
  );
  /**
   * The author to connect to when this Browser profile was copied to them
   * before. The account then has the current projects, so ask for those first
   * instead of copying the old ones a second time.
   */
  protected readonly copiedBefore = signal<{
    name: string;
    username: string;
    slugs: string[];
  } | null>(null);
  /** When that copy was made */
  protected readonly copiedBeforeOn = signal('');
  /**
   * Addresses a rename may not take: what the destination author already has
   * plus the source's own non-clashing projects, which are copied as they are
   */
  private takenSlugs = new Set<string>();
  protected readonly nextcloudGuideUrl = docsUrl(NEXTCLOUD_SETUP_GUIDE_PATH);
  protected readonly appPrivacyPolicyUrl = docsUrl(APP_PRIVACY_POLICY_PATH);
  protected readonly installGuideUrl = docsUrl(APPLE_INSTALL_GUIDE_PATH);
  /** Name of the profile being upgraded, when this visit is an upgrade */
  protected readonly upgradeSourceName = signal<string | null>(null);
  /** Kind of the profile being upgraded, when this visit is an upgrade */
  private readonly upgradeSourceKind = signal<StorageConfigType | null>(null);
  /**
   * Where the profile being upgraded may go, within APP_MODE: never a new
   * Browser profile. Null when this visit is not an upgrade.
   */
  private readonly upgradeTargets = computed(() => {
    const kind = this.upgradeSourceKind();
    return kind ? this.appModePolicy.upgradeTargets(kind) : null;
  });
  /**
   * Username the new cloud profile must keep when it is an upgrade: it is
   * part of the address of every copied project.
   */
  protected readonly upgradeUsername = signal<string | null>(null);
  protected readonly pendingCloudConnection =
    signal<PendingCloudConnection | null>(null);
  protected readonly isConnectingCloud = signal(false);
  /** The projects of the profile being upgraded are on their way */
  protected readonly isMoving = computed(
    () =>
      this.isConnectingCloud() &&
      this.isUpgrade() &&
      !this.showCloudSetup() &&
      !this.showNextcloudSetup()
  );
  /** The home server's APP_MODE: which kinds of profile may be added */
  protected readonly appMode = this.appModePolicy.appMode;
  /** Why some setup options are missing, when APP_MODE removes any */
  protected readonly restrictionMessageKey =
    this.appModePolicy.restrictionMessageKey;
  protected readonly configLoading = signal(true);
  /**
   * Set when APP_MODE forbids new cloud profiles but this visit reconnects
   * a cloud profile already on this device: only that provider is offered,
   * and only accounts with a profile here can be finished.
   */
  protected readonly reconnectProvider = signal<CloudProvider | null>(null);

  /** Cloud providers this build can offer */
  protected readonly cloudProviders = computed<CloudProviderOption[]>(() => {
    const reconnect = this.reconnectProvider();
    return this.cloudSyncConfig
      .availableProviders()
      .filter(id => !reconnect || id === reconnect)
      .map(id => ({
        id,
        name: getCloudProviderDisplayName(id),
        ...PROVIDER_OPTIONS[id],
      }));
  });

  protected serverUrl = defaultServerUrl(
    environment.apiUrl,
    globalThis.location,
    appBasePath(),
    // Read with a cast: only hosted environment files declare it.
    (environment as { frontendOnly?: boolean }).frontendOnly === true
  );
  protected userName = '';
  protected displayName = '';
  protected nextcloudUrl = '';
  protected nextcloudUser = '';
  protected nextcloudAppPassword = '';

  ngOnInit(): void {
    // An upgrade starts with ?upgradeFrom and may come back from a cloud
    // provider (?cloud=). Any other visit is not part of one: an upgrade
    // left behind earlier in this tab must not turn "add a profile" into
    // "Connect to sync" and attach the next profile to it.
    const params = this.route.snapshot.queryParamMap;
    const upgradeFrom = params.get('upgradeFrom');
    if (upgradeFrom) setProfileUpgradeSource(upgradeFrom);
    else if (!params.get('cloud')) takeProfileUpgradeSource();
    this.loadUpgradeSource();
    void this.initialiseSteps();
  }

  /**
   * Wait for the home server's APP_MODE, then open the step this visit asks
   * for. The policy is read from the server this app belongs to (not the
   * active profile's), so it applies the same on first run and when a
   * profile is added later.
   */
  private async initialiseSteps(): Promise<void> {
    await this.appModePolicy.ready();
    const serverName = this.appModePolicy.defaultServerName();
    if (serverName) this.serverUrl = serverName;

    const cloudParam = this.route.snapshot.queryParamMap.get('cloud');
    const pending = this.cloudSyncConnect.getPendingConnection();
    if (cloudParam && pending && pending.provider === cloudParam) {
      this.pendingCloudConnection.set(pending);
      this.continueCloudConnection(pending);
      this.configLoading.set(false);
      return;
    }

    // The connections manager can deep-link into one step, e.g. "add cloud
    // storage" opens the provider picker (or one provider's form) directly.
    this.openRequestedStep(
      this.route.snapshot.queryParamMap.get('mode'),
      this.route.snapshot.queryParamMap.get('provider')
    );

    // Open the only option straight away, if there is just one
    if (!this.inSubStep()) this.chooseOnlyOption();
    this.configLoading.set(false);
  }

  /**
   * With a single way forward, take it. An upgrade that has nowhere to go
   * (APP_MODE allows none of its targets) says why and returns to the app.
   */
  private chooseOnlyOption(): void {
    const options = this.offeredModes();
    if (options.length === 1) {
      const [only] = options;
      if (only === 'server') this.chooseServerMode();
      else if (only === 'cloud') this.chooseCloudMode();
      else this.chooseLocalMode();
      return;
    }
    if (options.length === 0 && this.isUpgrade()) {
      this.refuseByPolicy();
      takeProfileUpgradeSource();
      void this.router.navigate(['/']);
    }
  }

  /** This visit moves an existing profile on ("Connect to sync") */
  protected isUpgrade(): boolean {
    return this.upgradeTargets() !== null;
  }

  /**
   * The kinds of profile the mode picker offers. Upgrading offers only where
   * the profile can move up to: a new Browser profile would leave its
   * projects behind.
   */
  private offeredModes(): StorageConfigType[] {
    const modes: StorageConfigType[] = [];
    if (this.offersBrowser()) modes.push('local');
    if (this.offersCloud()) modes.push('cloud');
    if (this.offersServer()) modes.push('server');
    return modes;
  }

  protected offersBrowser(): boolean {
    return !this.isUpgrade() && this.canUseLocalMode();
  }

  protected offersCloud(): boolean {
    const targets = this.upgradeTargets();
    return targets ? targets.includes('cloud') : this.canUseCloudMode();
  }

  protected offersServer(): boolean {
    const targets = this.upgradeTargets();
    return targets ? targets.includes('server') : this.canUseServerMode();
  }

  protected shouldShowModeSelection(): boolean {
    return (
      this.hasModeChoice() &&
      !this.showServerSetup() &&
      !this.showLocalSetup() &&
      !this.showCloudSetup() &&
      !this.showNextcloudSetup() &&
      !this.showCloudProfileSetup() &&
      !this.showCloudChooseProfile() &&
      !this.showCloudClash() &&
      !this.copiedBefore() &&
      !this.upgradeRefusal() &&
      !this.isMoving()
    );
  }

  /**
   * Whether there is more than one way forward. A LOCAL-only server still
   * offers a choice when cloud sync is available, because cloud sync never
   * touches the server.
   */
  protected hasModeChoice(): boolean {
    return this.offeredModes().length > 1;
  }

  /**
   * True when a back button makes sense: inside a sub-step, or at the mode
   * picker when the app is already configured (back returns to the app, so
   * the welcome screen never traps someone who arrived from the connections
   * manager).
   */
  protected canGoBack(): boolean {
    if (this.isMoving()) return false;
    if (this.inSubStep() && this.hasModeChoice()) return true;
    return this.canReturnToApp();
  }

  /**
   * The first start of an installed app that has a storage of its own. It looks
   * like a first visit, whatever was written in the browser beside it.
   */
  protected isNewSeparateApp(): boolean {
    return (
      this.pwaInstall.runsApart() &&
      !this.canReturnToApp() &&
      (this.shouldShowModeSelection() || this.showLocalSetup())
    );
  }

  /** Already configured, so the welcome screen is optional */
  protected canReturnToApp(): boolean {
    return this.setupService.isConfigured();
  }

  private inSubStep(): boolean {
    return (
      this.showServerSetup() ||
      this.showLocalSetup() ||
      this.showCloudSetup() ||
      this.showNextcloudSetup() ||
      this.showCloudProfileSetup() ||
      this.showCloudChooseProfile() ||
      this.showCloudClash() ||
      this.copiedBefore() !== null ||
      this.upgradeRefusal() !== null
    );
  }

  /**
   * Jump to a step named in the URL (`?mode=cloud|server|local`). A step
   * APP_MODE forbids is ignored, except that a cloud profile already on
   * this device may still be reconnected (`?mode=cloud&provider=…`).
   */
  private openRequestedStep(
    mode: string | null,
    provider: string | null
  ): void {
    switch (mode) {
      case 'cloud':
        this.openRequestedCloudStep(provider);
        break;
      case 'server':
        if (this.offersServer()) this.chooseServerMode();
        break;
      case 'local':
        if (this.offersBrowser()) this.chooseLocalMode();
        break;
      default:
        break;
    }
  }

  /** `?mode=cloud`, with `&provider=nextcloud` opening its address form */
  private openRequestedCloudStep(provider: string | null): void {
    if (this.isUpgrade()) {
      if (!this.offersCloud()) return;
    } else if (!this.canUseLocalMode()) {
      if (!this.isReconnectableProvider(provider)) return;
      this.reconnectProvider.set(provider);
    }
    this.chooseCloudMode();
    if (provider === 'nextcloud') {
      this.showCloudSetup.set(false);
      this.showNextcloudSetup.set(true);
    }
  }

  /** A provider with a cloud profile on this device, which may reconnect */
  private isReconnectableProvider(
    provider: string | null
  ): provider is CloudProvider {
    return (
      !!provider &&
      this.storageContext
        .getConfigurations()
        .some(c => c.type === 'cloud' && c.cloudProvider === provider)
    );
  }

  protected canUseServerMode(): boolean {
    return this.appModePolicy.canAddServerProfiles();
  }

  /**
   * Browser profiles may be added. Cloud Sync profiles live in the browser
   * too, so the cloud steps check this as well.
   */
  protected canUseLocalMode(): boolean {
    return this.appModePolicy.canAddBrowserProfiles();
  }

  /**
   * Cloud sync is offered when this build has at least one provider key and
   * the home server allows profiles stored in the browser.
   */
  protected canUseCloudMode(): boolean {
    return this.appModePolicy.canAddCloudProfiles();
  }

  /** Tell the user APP_MODE does not allow what they just tried */
  private refuseByPolicy(): void {
    const key = this.restrictionMessageKey();
    if (!key) return;
    this.snackBar.open(
      this.transloco.translate(key),
      this.transloco.translate('close'),
      { duration: 6000 }
    );
  }

  protected chooseServerMode(): void {
    if (this.isUpgrade()) {
      void this.moveToServer();
      return;
    }
    this.showServerSetup.set(true);
    this.showLocalSetup.set(false);
    this.showCloudSetup.set(false);
  }

  protected chooseLocalMode(): void {
    // Upgrading never makes a Browser profile: the projects would stay put
    if (this.isUpgrade()) return;
    this.showLocalSetup.set(true);
    this.showServerSetup.set(false);
    this.showCloudSetup.set(false);
  }

  /**
   * Upgrading to a server is the profile manager's guided move: it signs in
   * on the server and copies the projects across. Adding a bare server
   * profile here would leave them behind in the old profile. The move starts
   * from the profile named by `?upgradeFrom`, not whichever profile is
   * active when the dialog opens.
   */
  private async moveToServer(): Promise<void> {
    const sourceProfileId = peekProfileUpgradeSource() ?? undefined;
    this.forgetUpgrade();
    await this.router.navigate(['/']);
    await this.dialogGateway.openProfileManagerDialog({
      view: 'add-server',
      serverUrl: this.serverUrl.trim() || undefined,
      sourceProfileId,
    });
  }

  /**
   * Show the provider picker. Always shown, even with a single provider, so
   * the user sees which service they are about to hand a folder to and the
   * step stays stable as more providers are added.
   */
  protected chooseCloudMode(): void {
    this.showCloudSetup.set(true);
    this.showServerSetup.set(false);
    this.showLocalSetup.set(false);
  }

  /**
   * Kick off the provider connect flow: an OAuth redirect for hosted
   * providers, or the address form for a self-hosted Nextcloud.
   */
  protected async connectCloudProvider(provider: CloudProvider): Promise<void> {
    if (this.isConnectingCloud()) return;
    if (!this.canUseLocalMode() && this.reconnectProvider() !== provider) {
      this.refuseByPolicy();
      return;
    }
    if (provider === 'nextcloud') {
      this.showCloudSetup.set(false);
      this.showNextcloudSetup.set(true);
      return;
    }
    this.isConnectingCloud.set(true);
    try {
      await this.cloudSyncConnect.beginAuthorization(provider);
      // The browser is navigating away; leave the spinner running.
    } catch (error) {
      this.isConnectingCloud.set(false);
      const name = getCloudProviderDisplayName(provider);
      this.snackBar.open(
        error instanceof Error
          ? error.message
          : this.transloco.translate('app.setup.signInFailed', {
              provider: name,
            }),
        this.transloco.translate('close'),
        { duration: 5000 }
      );
    }
  }

  /**
   * Verify the Nextcloud details and either adopt the existing folder or move
   * on to the profile step. Nothing leaves the browser except the WebDAV
   * requests to the user's own server.
   */
  protected async connectNextcloud(): Promise<void> {
    if (this.isConnectingCloud()) return;
    this.isConnectingCloud.set(true);
    let pending: PendingCloudConnection;
    try {
      ({ pending } = await this.cloudSyncConnect.connectNextcloud({
        serverUrl: this.nextcloudUrl,
        loginName: this.nextcloudUser,
        appPassword: this.nextcloudAppPassword,
      }));
    } catch (error) {
      this.snackBar.open(
        error instanceof Error
          ? error.message
          : this.transloco.translate('app.setup.nextcloudFailed'),
        this.transloco.translate('close'),
        { duration: 8000 }
      );
      return;
    } finally {
      this.isConnectingCloud.set(false);
    }
    this.nextcloudAppPassword = '';
    this.pendingCloudConnection.set(pending);
    this.showNextcloudSetup.set(false);
    // Not before the connecting has ended: with nothing left to ask, this
    // goes straight on to the next step, which waits for no other to finish
    this.continueCloudConnection(pending);
  }

  protected canConnectNextcloud(): boolean {
    return (
      !!this.nextcloudUrl.trim() &&
      !!this.nextcloudUser.trim() &&
      !!this.nextcloudAppPassword.trim()
    );
  }

  protected async setupServerMode(): Promise<void> {
    if (!this.canUseServerMode()) {
      this.refuseByPolicy();
      return;
    }
    if (!this.serverUrl.trim()) {
      this.snackBar.open(
        this.transloco.translate('app.setup.serverUrlRequired'),
        this.transloco.translate('close'),
        {
          duration: 3000,
        }
      );
      return;
    }

    try {
      await this.setupService.configureServerMode(this.serverUrl.trim());
      this.snackBar.open(
        this.transloco.translate('app.setup.serverSaved'),
        this.transloco.translate('close'),
        {
          duration: 3000,
        }
      );
      this.startAnew();
    } catch {
      this.snackBar.open(
        this.transloco.translate('app.setup.serverFailed'),
        this.transloco.translate('close'),
        {
          duration: 5000,
        }
      );
    }
  }

  /**
   * Services hold documents, settings and the session of the profile that was
   * active until now. Without a full load they would be used for the new one.
   */
  private startAnew(): void {
    globalThis.location.assign(appUrl('/'));
  }

  /**
   * The Browser profile on this device that has the username in the form. The
   * form opens that one as it is, instead of adding another.
   */
  protected existingBrowserProfile():
    { name: string; username: string } | undefined {
    const username = this.userName.trim() || DEFAULT_LOCAL_USERNAME;
    return this.storageContext
      .getConfigurations()
      .map(config => (config.type === 'local' ? config.userProfile : undefined))
      .find(profile => profile && sameUsername(profile.username, username));
  }

  /**
   * Why a new profile can't have the username in the form, as the key of the
   * text that says so. An empty field is fine, because a name is filled in for
   * it, and so is a username that a profile has already: it can be older than
   * the rule.
   */
  protected usernameProblemKey(): string | null {
    const username = this.userName.trim();
    if (!username || this.upgradeUsername() !== null) return null;
    if (this.showLocalSetup() && this.existingBrowserProfile()) return null;
    const problem = usernameProblem(username);
    return problem && USERNAME_PROBLEM_KEYS[problem];
  }

  protected setupLocalMode(): void {
    if (this.isUpgrade()) return;
    if (!this.canUseLocalMode()) {
      this.refuseByPolicy();
      return;
    }
    if (this.usernameProblemKey()) return;
    // Use defaults if fields are empty
    const { username, name } = this.existingBrowserProfile() ?? {
      username: this.userName.trim() || DEFAULT_LOCAL_USERNAME,
      name: this.displayName.trim() || DEFAULT_LOCAL_DISPLAY_NAME,
    };

    try {
      this.setupService.configureLocalMode({ username, name });

      this.snackBar.open(
        this.transloco.translate('app.setup.browserReady'),
        this.transloco.translate('close'),
        {
          duration: 3000,
        }
      );
      this.startAnew();
    } catch {
      this.snackBar.open(
        this.transloco.translate('app.setup.browserFailed'),
        this.transloco.translate('close'),
        {
          duration: 3000,
        }
      );
    }
  }

  /** Finish a fresh cloud connection: write the manifest, configure the app */
  protected async setupCloudProfile(): Promise<void> {
    if (!this.canUseLocalMode()) {
      this.refuseByPolicy();
      return;
    }
    const pending = this.pendingCloudConnection();
    if (!pending) {
      this.snackBar.open(
        this.transloco.translate('app.setup.cloudExpired'),
        this.transloco.translate('close'),
        { duration: 5000 }
      );
      this.goBack();
      return;
    }

    if (this.usernameProblemKey()) return;

    const profile = {
      username:
        this.upgradeUsername() ??
        (this.userName.trim() || pending.suggestedUsername),
      name: this.displayName.trim() || pending.suggestedName,
    };
    const providerName = getCloudProviderDisplayName(pending.provider);

    this.isConnectingCloud.set(true);
    try {
      if (await this.finishUpgradeInto(pending, profile)) {
        return;
      }
      await this.cloudSyncConnect.finishNewConnection(pending, profile);
      this.snackBar.open(
        this.transloco.translate('app.setup.cloudConnected', {
          provider: providerName,
        }),
        this.transloco.translate('close'),
        {
          duration: 3000,
        }
      );
      // Full reload, as for an existing author: the app booted on the OAuth
      // callback page, which skips starting the sync engine, so without one
      // nothing would sync until the next reload.
      globalThis.location.assign(appUrl('/'));
    } catch (error) {
      console.error('Failed to finish cloud sync setup:', error);
      this.snackBar.open(
        this.transloco.translate('app.setup.cloudFailed', {
          provider: providerName,
        }),
        this.transloco.translate('close'),
        { duration: 5000 }
      );
      this.isConnectingCloud.set(false);
    }
  }

  /**
   * A provider account is connected. When APP_MODE forbids new cloud
   * profiles the only thing that can finish is a reconnect: an account that
   * already has a profile here got fresh credentials and is done. Any other
   * account is dropped with the policy message.
   */
  private continueCloudConnection(pending: PendingCloudConnection): void {
    if (this.canUseLocalMode()) {
      this.openCloudProfileStep(pending);
      return;
    }
    const linked = this.storageContext
      .getConfigurations()
      .some(
        c =>
          c.type === 'cloud' &&
          c.cloudProvider === pending.provider &&
          c.cloudAccountId === pending.accountId
      );
    // Not an upgrade either: that would create a profile
    this.forgetUpgrade();
    if (!linked) {
      this.cloudSyncConnect.abandonPendingConnection();
      this.pendingCloudConnection.set(null);
      this.reconnectProvider.set(null);
      this.refuseByPolicy();
      void this.router.navigate([], { replaceUrl: true, queryParams: {} });
      if (this.appMode() === 'ONLINE') this.chooseServerMode();
      return;
    }
    this.cloudSyncConnect.clearPendingConnection();
    this.snackBar.open(
      this.transloco.translate('appModePolicy.reconnected', {
        provider: getCloudProviderDisplayName(pending.provider),
      }),
      this.transloco.translate('close'),
      { duration: 3000 }
    );
    // Full reload: the sync engine picks up the new credentials on startup
    globalThis.location.assign(appUrl('/'));
  }

  /**
   * Decide which cloud step follows a successful connect.
   *
   * - Fresh account: name the first profile.
   * - Account with authors, plain add: choose one or add a new one.
   * - Account with authors, upgrading: if the source's username is already
   *   there, copy into it (after resolving clashing project addresses, or
   *   asking first if that has been done before);
   *   otherwise add the source as a new author.
   * - Upgrading an author who has a profile for this account here: refuse.
   */
  private openCloudProfileStep(pending: PendingCloudConnection): void {
    const existing = pending.existingProfiles ?? [];
    const source = this.upgradeSourceConfig();
    if (
      source?.userProfile &&
      this.isAuthorLinkedHere(source.userProfile.username)
    ) {
      this.upgradeRefusal.set('linked');
      return;
    }
    if (existing.length === 0) {
      this.prefillCloudProfile(pending);
      this.showCloudProfileSetup.set(true);
      return;
    }
    if (source?.userProfile) {
      const match = existing.find(p =>
        sameUsername(p.username, source.userProfile!.username)
      );
      if (match) {
        const { migratedTo } = source;
        const ids = [undefined, match.username].map(username =>
          buildCloudConfigId(pending.provider, pending.accountId, username)
        );
        if (migratedTo && ids.includes(migratedTo.configId)) {
          this.copiedBeforeOn.set(formatMigrationDate(migratedTo));
          this.copiedBefore.set(match);
          return;
        }
        this.prepareClashStep(source.id, match);
        return;
      }
      this.prefillCloudProfile(pending);
      this.showCloudProfileSetup.set(true);
      return;
    }
    this.showCloudChooseProfile.set(true);
  }

  /** Copied before: open what the account has now, and copy nothing */
  protected async getCurrentProjects(): Promise<void> {
    const author = this.copiedBefore();
    if (!author || this.isConnectingCloud()) return;
    this.forgetUpgrade();
    await this.continueAsExisting(author);
  }

  /** Copied before, and the projects are to be copied once more */
  protected copyAgain(): void {
    const author = this.copiedBefore();
    const source = this.upgradeSourceConfig();
    if (!author || !source) return;
    this.copiedBefore.set(null);
    this.prepareClashStep(source.id, author);
  }

  /** Work out which source projects collide with the destination author */
  private prepareClashStep(
    sourceId: string,
    destination: { name: string; username: string; slugs: string[] }
  ): void {
    this.clashDestination = destination;
    const destinationSlugs = new Set(
      destination.slugs.map(s => s.toLowerCase())
    );
    // Whoever they belong to here, all of them go to the destination author
    const sourceProjects = this.storageContext.listProjectsForContext(sourceId);
    // Every source project is copied, so its address is taken too
    this.takenSlugs = new Set([
      ...destinationSlugs,
      ...sourceProjects.map(p => p.slug.toLowerCase()),
    ]);
    const clashes = sourceProjects
      .filter(p => destinationSlugs.has(p.slug.toLowerCase()))
      .map(p => ({
        slug: p.slug,
        title: p.title ?? p.slug,
        newSlug: this.suggestFreeSlug(p.slug),
      }));
    this.clashes.set(clashes);
    if (clashes.length === 0) {
      // Nothing collides: continue straight into the existing author
      void this.continueAsExisting(destination);
      return;
    }
    this.showCloudClash.set(true);
  }

  private suggestFreeSlug(slug: string): string {
    let candidate = `${slug}-2`;
    let n = 2;
    while (this.takenSlugs.has(candidate.toLowerCase())) {
      n++;
      candidate = `${slug}-${n}`;
    }
    return candidate;
  }

  /** Update one proposed slug on the clash step */
  protected setClashSlug(slug: string, newSlug: string): void {
    this.clashes.update(list =>
      list.map(c => (c.slug === slug ? { ...c, newSlug } : c))
    );
  }

  protected isValidClashSlug(newSlug: string): boolean {
    return (
      /^[a-z0-9][a-z0-9-]{1,48}[a-z0-9]$/.test(newSlug) &&
      !this.takenSlugs.has(newSlug.toLowerCase())
    );
  }

  protected clashesResolved(): boolean {
    const chosen = this.clashes().map(c => c.newSlug.toLowerCase());
    return (
      this.clashes().every(c => this.isValidClashSlug(c.newSlug)) &&
      new Set(chosen).size === chosen.length
    );
  }

  /** Clash step confirmed: copy into the existing author with the renames */
  protected async confirmClashes(): Promise<void> {
    if (!this.clashDestination || !this.clashesResolved()) return;
    await this.continueAsExisting(this.clashDestination);
  }

  /** "Continue as X": adopt an author already in the account */
  protected async continueAsExisting(profile: {
    name: string;
    username: string;
  }): Promise<void> {
    const pending = this.pendingCloudConnection();
    if (!pending || this.isConnectingCloud()) return;
    if (!this.canUseLocalMode()) {
      this.refuseByPolicy();
      return;
    }
    this.isConnectingCloud.set(true);
    const providerName = getCloudProviderDisplayName(pending.provider);
    const { name, username } = profile;
    try {
      if (await this.finishUpgradeInto(pending, { name, username })) {
        return;
      }
      this.cloudSyncConnect.adoptExistingProfile(pending, { name, username });
      this.snackBar.open(
        this.transloco.translate('app.setup.cloudConnected', {
          provider: providerName,
        }),
        this.transloco.translate('close'),
        {
          duration: 3000,
        }
      );
      // Full reload: the engine pulls this author's projects on startup
      globalThis.location.assign(appUrl('/'));
    } catch (error) {
      console.error('Failed to continue as existing profile:', error);
      this.snackBar.open(
        this.transloco.translate('app.setup.cloudFailed', {
          provider: providerName,
        }),
        this.transloco.translate('close'),
        { duration: 5000 }
      );
      this.isConnectingCloud.set(false);
    }
  }

  /** "Add a new profile" from the chooser: fall through to the profile form */
  protected addNewCloudProfile(): void {
    const pending = this.pendingCloudConnection();
    if (!pending) return;
    this.prefillCloudProfile(pending);
    this.showCloudChooseProfile.set(false);
    this.showCloudProfileSetup.set(true);
  }

  /**
   * When this connect is an upgrade, copy the source profile into a new cloud
   * profile for this author (applying any renames) and reload. Returns false
   * for a plain add, which the caller finishes. True means the page is
   * navigating away, or says what keeps the upgrade from going on.
   */
  private async finishUpgradeInto(
    pending: PendingCloudConnection,
    profile: { name: string; username: string }
  ): Promise<boolean> {
    const newId = (): string =>
      this.storageContext.resolveCloudConfigId(
        pending.provider,
        pending.accountId,
        profile.username
      );
    const targetId = newId();
    const source = this.upgradeSourceConfig();
    if (!source) {
      // An upgrade that was cut off must not turn up in this profile
      await this.storageContext.discardUnfinishedCopy(targetId);
      return false;
    }
    try {
      // Another device may have added projects since the account was connected
      const slugs = await this.cloudSyncConnect.registerAuthor(
        pending,
        profile
      );
      if (this.hasClash(source.id, slugs)) {
        this.closeCloudProfileSteps();
        this.isConnectingCloud.set(false);
        this.prepareClashStep(source.id, { ...profile, slugs });
        return true;
      }
      await this.profileManager.upgradeInto(
        source.id,
        targetId,
        profile.username,
        this.clashes().map(c => ({ oldSlug: c.slug, newSlug: c.newSlug })),
        () => {
          // Another window may have changed the profiles while this one copied
          this.storageContext.reloadConfig();
          if (
            this.destroyRef.destroyed ||
            this.storageContext.getConfigById(targetId) ||
            newId() !== targetId
          ) {
            throw new Error('The page was left, or another window was faster');
          }
          return this.cloudSyncConnect.adoptExistingProfile(pending, profile);
        }
      );
      takeProfileUpgradeSource();
      // The new bookshelf says what was moved (MovedProjectsBannerComponent):
      // a message here would be gone with the page
      globalThis.location.assign(appUrl('/'));
    } catch (error) {
      this.showUpgradeFailure(error, profile);
    }
    return true;
  }

  /** Whether a project would be copied to an address the account has already */
  private hasClash(sourceId: string, slugs: string[]): boolean {
    const taken = new Set(slugs.map(slug => slug.toLowerCase()));
    const renamed = new Map(this.clashes().map(c => [c.slug, c.newSlug]));
    return this.storageContext
      .listProjectsForContext(sourceId)
      .some(({ slug }) => taken.has((renamed.get(slug) ?? slug).toLowerCase()));
  }

  /** Say why the upgrade can't go on; nothing was copied, nothing removed */
  private refuseUpgrade(reason: 'linked' | 'leftover'): void {
    this.closeCloudProfileSteps();
    this.isConnectingCloud.set(false);
    this.upgradeRefusal.set(reason);
  }

  /**
   * The upgrade failed, so the app is still in the source profile with
   * everything in it. Say so, and leave a step open for the next try.
   */
  private showUpgradeFailure(
    error: unknown,
    profile: { name: string; username: string }
  ): void {
    if (error instanceof ProfileNotEmptyError) {
      const isLinked = this.isAuthorLinkedHere(profile.username);
      this.refuseUpgrade(isLinked ? 'linked' : 'leftover');
      return;
    }
    console.error('Failed to move the projects:', error);
    const isFull = (error as Error | null)?.name === 'QuotaExceededError';
    this.snackBar.open(
      this.transloco.translate(
        isFull ? 'app.setup.moveStorageFull' : 'app.setup.moveFailed',
        { provider: this.pendingProviderName() }
      ),
      this.transloco.translate('close'),
      { duration: 10000 }
    );
    if (!this.inSubStep()) {
      // Nothing had to be asked before the first try
      this.displayName = profile.name;
      this.userName = profile.username;
      this.upgradeUsername.set(profile.username);
      this.showCloudProfileSetup.set(true);
    }
    this.isConnectingCloud.set(false);
  }

  private closeCloudProfileSteps(): void {
    this.showCloudProfileSetup.set(false);
    this.showCloudChooseProfile.set(false);
    this.showCloudClash.set(false);
    this.copiedBefore.set(null);
    this.upgradeRefusal.set(null);
  }

  /** The way on from a refused upgrade: look at the profiles on this device */
  protected async manageProfiles(): Promise<void> {
    this.cloudSyncConnect.abandonPendingConnection();
    this.forgetUpgrade();
    await this.router.navigate(['/']);
    await this.dialogGateway.openProfileManagerDialog();
  }

  /**
   * An author in the account that already has a profile on this device.
   * Offered greyed out: switching profiles is done from the user menu.
   */
  protected isAuthorLinkedHere(username: string): boolean {
    const pending = this.pendingCloudConnection();
    if (!pending) return false;
    return this.storageContext
      .getConfigurations()
      .some(
        c =>
          c.type === 'cloud' &&
          c.cloudProvider === pending.provider &&
          c.cloudAccountId === pending.accountId &&
          !!c.userProfile &&
          sameUsername(c.userProfile.username, username)
      );
  }

  /**
   * Fill the profile step. When upgrading, the author keeps their username
   * (locked, so project addresses stay the same) and their name, unless it
   * is the Browser placeholder, which the provider's account name beats.
   * Otherwise use the provider's suggestions.
   */
  private prefillCloudProfile(pending: PendingCloudConnection): void {
    const source = this.upgradeSourceConfig();
    if (source?.userProfile) {
      const name = source.userProfile.name.trim();
      this.displayName =
        name && name !== DEFAULT_LOCAL_DISPLAY_NAME
          ? name
          : pending.suggestedName;
      this.userName = source.userProfile.username;
      this.upgradeUsername.set(source.userProfile.username);
      return;
    }
    this.upgradeUsername.set(null);
    this.displayName = pending.suggestedName;
    this.userName = pending.suggestedUsername;
  }

  private upgradeSourceConfig() {
    const id = peekProfileUpgradeSource();
    return id ? this.storageContext.getConfigById(id) : undefined;
  }

  /** Remember the profile being upgraded for the header copy and choices */
  private loadUpgradeSource(): void {
    const source = this.upgradeSourceConfig();
    this.upgradeSourceName.set(
      source ? this.profileManager.describe(source).name : null
    );
    this.upgradeSourceKind.set(source?.type ?? null);
  }

  /** Stop treating this visit as an upgrade */
  private forgetUpgrade(): void {
    takeProfileUpgradeSource();
    this.upgradeSourceName.set(null);
    this.upgradeSourceKind.set(null);
    this.upgradeUsername.set(null);
  }

  /** Label for the connected account shown on the profile step */
  protected pendingProviderName(): string {
    const pending = this.pendingCloudConnection();
    return pending ? getCloudProviderDisplayName(pending.provider) : '';
  }

  protected goBack(): void {
    if (!this.inSubStep() || !this.hasModeChoice()) {
      // At the mode picker, or in the only step APP_MODE leaves: back means
      // "return to the app"; an abandoned upgrade must not silently attach
      // to the next profile created
      takeProfileUpgradeSource();
      void this.router.navigate(['/']);
      return;
    }
    if (
      this.showCloudProfileSetup() ||
      this.showCloudChooseProfile() ||
      this.showCloudClash() ||
      this.copiedBefore() ||
      this.upgradeRefusal()
    ) {
      // Abandoning also drops provider credentials obtained for an account
      // that never became a profile. An upgrade carries on: the picker
      // offers its other ways forward.
      this.cloudSyncConnect.abandonPendingConnection();
      this.upgradeUsername.set(null);
      this.pendingCloudConnection.set(null);
      // Drop the ?cloud= param so a refresh doesn't reopen this step, but
      // keep naming the upgrade so a refresh doesn't forget it
      const upgradeFrom = this.isUpgrade() ? peekProfileUpgradeSource() : null;
      void this.router.navigate([], {
        replaceUrl: true,
        queryParams: upgradeFrom ? { upgradeFrom } : {},
      });
    }
    if (this.showNextcloudSetup()) {
      // Back from the address form returns to the provider list, not the
      // top-level mode picker
      this.showNextcloudSetup.set(false);
      this.showCloudSetup.set(true);
      return;
    }
    this.showServerSetup.set(false);
    this.showLocalSetup.set(false);
    this.showCloudSetup.set(false);
    this.closeCloudProfileSteps();
    this.clashes.set([]);
  }
}
