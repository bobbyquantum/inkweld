import {
  ChangeDetectionStrategy,
  Component,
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
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { MatSnackBar, MatSnackBarModule } from '@angular/material/snack-bar';
import { TranslocoModule, TranslocoService } from '@jsverse/transloco';
import { DialogGatewayService } from '@services/core/dialog-gateway.service';
import { SystemConfigService } from '@services/core/system-config.service';
import { settleToggle } from '@utils/settle-toggle';
import {
  AIProvidersService,
  type ProviderConnectionTest,
  ProviderConnectionTestProblem,
  ProviderSettingSource,
  type ProviderStatus,
  ProviderStatusMissing,
  type ProviderSuccessResponse,
} from 'api-client';
import { firstValueFrom, type Observable } from 'rxjs';

/** The settings an administrator types in, with what each is called. */
const SETTINGS = {
  apiKey: {
    testId: 'key',
    inputType: 'password',
    status: 'admin.aiProviders.apiKeyStatus',
    label: 'admin.aiProviders.apiKeyLabel',
    aria: 'admin.aiProviders.apiKeyAria',
    placeholder: 'admin.aiProviders.apiKeyPlaceholder',
    add: 'admin.aiProviders.addKey',
    update: 'admin.aiProviders.updateKey',
    saved: 'admin.aiProviders.apiKeySaved',
    removed: 'admin.aiProviders.apiKeyDeleted',
    saveFailed: 'admin.aiProviders.apiKeySaveFailed',
  },
  endpoint: {
    testId: 'endpoint',
    inputType: 'url',
    status: 'admin.aiProviders.endpointStatus',
    label: 'admin.aiProviders.endpointLabel',
    aria: 'admin.aiProviders.endpointAria',
    placeholder: 'admin.aiProviders.endpointPlaceholder',
    add: 'admin.aiProviders.addEndpoint',
    update: 'admin.aiProviders.updateEndpoint',
    saved: 'admin.aiProviders.endpointSaved',
    removed: 'admin.aiProviders.endpointRemoved',
    saveFailed: 'admin.aiProviders.updateFailed',
  },
  accountId: {
    testId: 'account-id',
    inputType: 'text',
    status: 'admin.aiProviders.accountIdStatus',
    label: 'admin.aiProviders.accountIdLabel',
    aria: 'admin.aiProviders.accountIdAria',
    placeholder: 'admin.aiProviders.accountIdPlaceholder',
    add: 'admin.aiProviders.addAccountId',
    update: 'admin.aiProviders.updateAccountId',
    saved: 'admin.aiProviders.accountIdSaved',
    removed: 'admin.aiProviders.accountIdRemoved',
    saveFailed: 'admin.aiProviders.updateFailed',
  },
} as const;

type SettingName = keyof typeof SETTINGS;

/** Where the own servers of these providers usually listen. */
const ENDPOINT_EXAMPLES: Record<string, string | undefined> = {
  openai: 'admin.aiProviders.endpointPlaceholderOpenai',
  comfyui: 'admin.aiProviders.endpointPlaceholderComfyui',
};

/** What to know about the key of a server of one's own. */
const KEY_HINTS: Record<string, string | undefined> = {
  openai: 'admin.aiProviders.apiKeyHintOpenai',
  'stable-diffusion': 'admin.aiProviders.apiKeyHintStableDiffusion',
};

/** What a provider can be used for, each with a switch of its own. */
const USES = {
  images: {
    testId: 'toggle',
    label: 'admin.aiProviders.useForImages',
    hint: null,
    turnedOn: 'admin.aiProviders.imagesTurnedOn',
    turnedOff: 'admin.aiProviders.imagesTurnedOff',
  },
  text: {
    testId: 'text-toggle',
    label: 'admin.aiProviders.useForText',
    hint: 'admin.aiProviders.useForTextHint',
    turnedOn: 'admin.aiProviders.textTurnedOn',
    turnedOff: 'admin.aiProviders.textTurnedOff',
  },
} as const;

type UseName = keyof typeof USES;

/** What to do first when the switches of a provider can't be used yet. */
const MISSING_HINTS: Record<ProviderStatusMissing, string> = {
  [ProviderStatusMissing.ApiKey]: 'admin.aiProviders.configureFirst',
  [ProviderStatusMissing.Endpoint]: 'admin.aiProviders.configureEndpointFirst',
  [ProviderStatusMissing.AccountId]:
    'admin.aiProviders.configureAccountIdFirst',
};

const PROBLEM = 'admin.aiProviders.connectionProblem.';

/** What an answer from the wrong place usually means, where that is known. */
const WRONG_SERVICE: Record<string, string | undefined> = {
  openai: `${PROBLEM}wrongServiceOpenai`,
  'stable-diffusion': `${PROBLEM}wrongServiceStableDiffusion`,
  workersai: `${PROBLEM}wrongServiceWorkersai`,
};

interface SettingState {
  name: SettingName;
  isSet: boolean;
  /** Whether the provider works without it. */
  isOptional: boolean;
  /** What is set, where it may be shown: a key never is. */
  value?: string;
  /** Whether it comes from the server's environment and can't be removed here. */
  fromEnvironment: boolean;
  /** What stands in the field, undefined while the field is closed. */
  typed?: string;
}

interface UseState {
  name: UseName;
  isOn: boolean;
}

interface ProviderUIState extends ProviderStatus {
  uses: UseState[];
  settings: SettingState[];
  isSaving: boolean;
  /** How the last test of the connection went, for the settings that count now. */
  connection?: ProviderConnectionTest | 'testing' | 'untested';
}

/** The settings a provider has, as the server says they are now. */
function settingsOf(provider: ProviderStatus): SettingState[] {
  const missing = new Set<string>(provider.missing);
  const setting = (
    name: SettingName,
    isSet: boolean | undefined,
    source: ProviderSettingSource | undefined,
    value?: string
  ): SettingState => ({
    name,
    isSet: !!isSet,
    isOptional: !!provider.missing && !missing.has(name),
    value,
    fromEnvironment: source === ProviderSettingSource.Environment,
  });
  const settings = [
    setting('apiKey', provider.hasApiKey, provider.apiKeySource),
  ];
  if (provider.requiresEndpoint) {
    const { hasEndpoint, endpointSource, endpoint } = provider;
    settings.push(setting('endpoint', hasEndpoint, endpointSource, endpoint));
  }
  if (provider.requiresAccountId) {
    const { hasAccountId, accountIdSource, accountId } = provider;
    settings.push(
      setting('accountId', hasAccountId, accountIdSource, accountId)
    );
  }
  return settings;
}

/** The switches a provider has, as the server says they are now. */
function usesOf({ imageEnabled, textEnabled }: ProviderStatus): UseState[] {
  const uses: UseState[] = [];
  if (imageEnabled !== undefined) {
    uses.push({ name: 'images', isOn: imageEnabled });
  }
  if (textEnabled !== undefined) uses.push({ name: 'text', isOn: textEnabled });
  return uses;
}

@Component({
  selector: 'app-admin-ai-providers',
  imports: [
    MatButtonModule,
    MatCardModule,
    MatDividerModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatProgressSpinnerModule,
    MatSlideToggleModule,
    MatSnackBarModule,
    TranslocoModule,
  ],
  templateUrl: './ai-providers.component.html',
  changeDetection: ChangeDetectionStrategy.Eager,
  styleUrl: './ai-providers.component.scss',
})
export class AdminAiProvidersComponent implements OnInit {
  private readonly providersService = inject(AIProvidersService);
  private readonly snackBar = inject(MatSnackBar);
  private readonly systemConfigService = inject(SystemConfigService);
  private readonly transloco = inject(TranslocoService);
  private readonly dialogGateway = inject(DialogGatewayService);
  protected readonly settleToggle = settleToggle;

  protected readonly texts = SETTINGS;
  protected readonly useTexts = USES;

  /** Counts the tests of each provider, so that only the last one is shown. */
  private readonly latestTest = new Map<string, number>();

  readonly isLoading = signal(true);
  readonly error = signal<Error | null>(null);
  readonly providers = signal<ProviderUIState[]>([]);

  ngOnInit(): void {
    void this.loadProviders();
  }

  /**
   * Read how the providers are set up. The cards that are there stay, with what
   * is typed in their open fields.
   */
  async loadProviders(): Promise<void> {
    this.isLoading.set(this.providers().length === 0);
    this.error.set(null);

    try {
      const response = await firstValueFrom(
        this.providersService.getAiProvidersStatus()
      );
      const before = new Map(this.providers().map(p => [p.id, p]));
      this.providers.set(
        response.providers.map(provider => {
          const card = before.get(provider.id);
          return {
            ...provider,
            uses: usesOf(provider),
            settings: settingsOf(provider).map(setting => ({
              ...setting,
              typed: card?.settings.find(s => s.name === setting.name)?.typed,
            })),
            isSaving: card?.isSaving ?? false,
            connection: card?.connection,
          };
        })
      );
    } catch (err) {
      console.error('Failed to load AI providers:', err);
      this.error.set(err as Error);
    } finally {
      this.isLoading.set(false);
    }
  }

  /** Open the field of a setting, with what is set now if that may be shown. */
  startEditing(provider: ProviderUIState, setting: SettingState): void {
    this.setTyped(provider, setting.name, setting.value ?? '');
  }

  cancelEditing(provider: ProviderUIState, setting: SettingState): void {
    this.setTyped(provider, setting.name, undefined);
  }

  /** Remember what stands in a field. Nothing at all closes it. */
  setTyped(
    provider: ProviderUIState,
    name: SettingName,
    typed: string | undefined
  ): void {
    this.providers.update(providers =>
      providers.map(p =>
        p.id === provider.id
          ? {
              ...p,
              settings: p.settings.map(s =>
                s.name === name ? { ...s, typed } : s
              ),
            }
          : p
      )
    );
  }

  /** An empty field can be saved where that removes something. */
  canSave(setting: SettingState): boolean {
    if (setting.typed?.trim()) return true;
    return (
      setting.name !== 'apiKey' && setting.isSet && !setting.fromEnvironment
    );
  }

  async saveSetting(
    provider: ProviderUIState,
    setting: SettingState
  ): Promise<void> {
    if (!this.canSave(setting)) return;

    const value = setting.typed?.trim() ?? '';
    const texts = SETTINGS[setting.name];
    const saved = await this.change(
      provider,
      this.sendSetting(provider.id, setting.name, value),
      { done: value ? texts.saved : texts.removed, failed: texts.saveFailed },
      setting.name
    );
    if (saved) await this.testConnection(provider.id);
  }

  /**
   * Ask the server whether a provider works as it is set up now. The settings
   * stay whatever comes out: a server at home may just be switched off.
   */
  async testConnection(id: string): Promise<void> {
    const test = (this.latestTest.get(id) ?? 0) + 1;
    this.latestTest.set(id, test);
    const provider = this.providers().find(p => p.id === id);
    if (!provider || !this.canTest(provider)) {
      this.updateProvider(id, { connection: undefined });
      return;
    }
    this.updateProvider(id, { connection: 'testing' });

    let connection: ProviderUIState['connection'];
    try {
      connection = await firstValueFrom(
        this.providersService.testAiProviderConnection(id)
      );
    } catch (err) {
      console.error(`Failed to test ${provider.name}:`, err);
      connection = 'untested';
    }
    // The settings may have changed while the provider was asked.
    if (this.latestTest.get(id) === test) {
      this.updateProvider(id, { connection });
    }
  }

  protected canTest({ missing }: ProviderUIState): boolean {
    return missing?.length === 0;
  }

  /** What is wrong with the connection, or null while nothing is known to be. */
  protected connectionProblem({
    id,
    name,
    connection,
    requiresEndpoint,
    hasEndpoint,
  }: ProviderUIState): string | null {
    if (connection === 'untested') {
      return this.transloco.translate('admin.aiProviders.connectionTestFailed');
    }
    if (!connection || connection === 'testing' || connection.ok) return null;

    const { problem, status } = connection;
    let text = PROBLEM + problem;
    if (problem === ProviderConnectionTestProblem.WrongService) {
      text = WRONG_SERVICE[id] ?? text;
    } else if (
      problem === ProviderConnectionTestProblem.KeyRefused &&
      id === 'workersai'
    ) {
      // Cloudflare gives the same answer for the account of somebody else.
      text = `${PROBLEM}keyRefusedWorkersai`;
    } else if (
      problem === ProviderConnectionTestProblem.Unreachable &&
      !(requiresEndpoint && hasEndpoint)
    ) {
      text = `${PROBLEM}unreachableService`;
    }
    return this.transloco.translate(text, { provider: name, status });
  }

  private sendSetting(
    id: string,
    name: SettingName,
    value: string
  ): Observable<ProviderSuccessResponse> {
    const api = this.providersService;
    switch (name) {
      case 'apiKey':
        return api.setAiProviderKey(id, { apiKey: value });
      case 'endpoint':
        return api.setAiProviderEndpoint(id, { endpoint: value });
      case 'accountId':
        return api.setAiProviderAccountId(id, { accountId: value });
    }
  }

  async deleteApiKey(provider: ProviderUIState): Promise<void> {
    const confirmed = await this.dialogGateway.openConfirmationDialog({
      title: this.transloco.translate('admin.aiProviders.deleteKey'),
      message: this.transloco.translate('admin.aiProviders.deleteKeyConfirm', {
        provider: provider.name,
      }),
      confirmText: this.transloco.translate('delete'),
    });
    if (!confirmed) return;

    const deleted = await this.change(
      provider,
      this.providersService.deleteAiProviderKey(provider.id),
      {
        done: SETTINGS.apiKey.removed,
        failed: 'admin.aiProviders.apiKeyDeleteFailed',
      }
    );
    if (deleted) await this.testConnection(provider.id);
  }

  /**
   * Send a changed setting, say how that went, and show what counts now. The
   * field that was saved closes; the other ones keep what is typed in them.
   *
   * @returns whether it was changed
   */
  private async change(
    provider: ProviderUIState,
    request: Observable<ProviderSuccessResponse>,
    texts: { done: string; failed: string },
    field?: SettingName
  ): Promise<boolean> {
    this.updateProvider(provider.id, { isSaving: true });
    try {
      await firstValueFrom(request);
      this.say(texts.done, provider);
      if (field) this.setTyped(provider, field, undefined);
      // The app offers AI only where a provider can do the work.
      this.systemConfigService.refreshSystemFeatures();
      await this.loadProviders();
      return true;
    } catch (err) {
      console.error(`Failed to change ${provider.name}:`, err);
      this.say(texts.failed, provider);
      return false;
    } finally {
      this.updateProvider(provider.id, { isSaving: false });
    }
  }

  private say(text: string, provider: ProviderUIState): void {
    this.snackBar.open(
      this.transloco.translate(text, { provider: provider.name }),
      this.transloco.translate('dismiss'),
      { duration: 3000 }
    );
  }

  private updateProvider(id: string, updates: Partial<ProviderUIState>): void {
    this.providers.update(providers =>
      providers.map(p => (p.id === id ? { ...p, ...updates } : p))
    );
  }

  /** What the card says about a setting that is there. */
  protected statusText({ value, fromEnvironment }: SettingState): string {
    const text: string =
      value ?? this.transloco.translate('admin.aiProviders.configured');
    return fromEnvironment
      ? this.transloco.translate('admin.aiProviders.fromEnvironment', {
          value: text,
        })
      : text;
  }

  /** What to know before saving a field, if there is anything. */
  protected fieldHint(
    provider: ProviderUIState,
    setting: SettingState
  ): string | null {
    if (setting.fromEnvironment) return 'admin.aiProviders.environmentHint';
    if (setting.name === 'apiKey') return KEY_HINTS[provider.id] ?? null;
    // Without an address OpenAI itself is asked.
    if (setting.name === 'endpoint' && provider.id === 'openai') {
      return 'admin.aiProviders.endpointHintOpenai';
    }
    return setting.isSet ? 'admin.aiProviders.removeHint' : null;
  }

  protected placeholder(provider: ProviderUIState, name: SettingName): string {
    const example = name === 'endpoint' && ENDPOINT_EXAMPLES[provider.id];
    return example || SETTINGS[name].placeholder;
  }

  /** What to do before the switches can be used, if there is anything. */
  protected missingHint({ missing }: ProviderUIState): string | null {
    return missing?.[0] ? MISSING_HINTS[missing[0]] : null;
  }

  /** The id of the text on the card that explains a switch, if one does. */
  protected hintId(provider: ProviderUIState, use: UseState): string {
    if (this.missingHint(provider)) return `ai-provider-missing-${provider.id}`;
    const { hint, testId } = USES[use.name];
    return hint ? `ai-provider-${testId}-hint-${provider.id}` : '';
  }

  protected isInUse(provider: ProviderUIState): boolean {
    return provider.uses.some(use => use.isOn);
  }

  getProviderIcon(providerId: string): string {
    // Use custom SVG icons for OpenRouter and Fal.ai
    if (providerId === 'openrouter' || providerId === 'falai') {
      return providerId;
    }
    const icons: Record<string, string> = {
      openai: 'auto_awesome',
      anthropic: 'psychology',
      'stable-diffusion': 'brush',
      comfyui: 'account_tree',
      workersai: 'cloud',
    };
    return icons[providerId] || 'extension';
  }

  isSvgIcon(providerId: string): boolean {
    return providerId === 'openrouter' || providerId === 'falai';
  }

  async toggleUse(provider: ProviderUIState, use: UseState): Promise<void> {
    const api = this.providersService;
    const wanted = { enabled: !use.isOn };
    const { turnedOn, turnedOff } = USES[use.name];
    await this.change(
      provider,
      use.name === 'images'
        ? api.setAiProviderImageEnabled(provider.id, wanted)
        : api.setAiProviderTextEnabled(provider.id, wanted),
      {
        done: wanted.enabled ? turnedOn : turnedOff,
        failed: 'admin.aiProviders.updateFailed',
      }
    );
  }

  /** Whether a switch is on now, for a toggle that has just been moved. */
  protected isOn(id: string, name: UseName): boolean {
    const provider = this.providers().find(p => p.id === id);
    return provider?.uses.some(use => use.name === name && use.isOn) ?? false;
  }

  getCapabilityLabel(provider: ProviderStatus): string {
    const capabilities: string[] = [];
    if (provider.supportsImages)
      capabilities.push(this.transloco.translate('admin.aiProviders.images'));
    if (provider.supportsText)
      capabilities.push(this.transloco.translate('admin.aiProviders.text'));
    return (
      capabilities.join(', ') ||
      this.transloco.translate('admin.aiProviders.noCapabilities')
    );
  }
}
