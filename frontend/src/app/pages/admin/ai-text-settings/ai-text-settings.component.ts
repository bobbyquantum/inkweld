import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  type OnInit,
  signal,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { MatDividerModule } from '@angular/material/divider';
import { MatExpansionModule } from '@angular/material/expansion';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatListModule } from '@angular/material/list';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatSelectModule } from '@angular/material/select';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { MatSnackBar, MatSnackBarModule } from '@angular/material/snack-bar';
import { MatTooltipModule } from '@angular/material/tooltip';
import { RouterModule } from '@angular/router';
import { TranslocoModule, TranslocoService } from '@jsverse/transloco';
import {
  AdminConfigService,
  type ConfigValue,
} from '@services/admin/admin-config.service';
import { SystemConfigService } from '@services/core/system-config.service';
import { serverReason } from '@utils/server-reason';
import { settleSelect, settleToggle } from '@utils/settle-toggle';
import {
  AIProvidersService,
  AITextGenerationService,
  type DefaultTextModelsResponse,
  type TextModelInfo,
} from 'api-client';
import { firstValueFrom, type Observable } from 'rxjs';

import {
  AiModelSelectComponent,
  type OfferedModel,
} from './ai-model-select/ai-model-select.component';

/** Supported AI text provider identifiers */
type TextProvider = 'openai' | 'openrouter' | 'anthropic';

const PROVIDER_NAMES: Record<TextProvider, string> = {
  openai: 'OpenAI',
  openrouter: 'OpenRouter',
  anthropic: 'Anthropic',
};

const TEXT_PROVIDERS: TextProvider[] = ['openai', 'openrouter', 'anthropic'];

/** The list of models that a provider gives out itself. */
interface LiveList {
  /** Null until it is there. */
  models: { id: string; name: string }[] | null;
  /** Why it doesn't come. */
  problem?: string;
}

/** An address, unless it is one of OpenAI's. */
function unlessOpenAi(address = ''): string {
  const host = URL.canParse(address) ? new URL(address).hostname : '';
  return host === 'openai.com' || host.endsWith('.openai.com') ? '' : address;
}

interface ProviderConfig {
  /** Whether texts may be sent there. The switch is on the page AI Providers. */
  enabled: boolean;
  apiKey: string;
  hasApiKey: boolean;
  models?: string; // JSON string of model configurations
}

/** Whether a provider may get texts: it may, until somebody switches it off. */
function mayGetTexts(setting: ConfigValue | undefined): boolean {
  if (!setting || setting.source === 'default') return true;
  return setting.value === 'true' || setting.value === '1';
}

/** Model info with enabled flag for UI */
interface ModelConfig {
  id: string;
  name: string;
  description?: string;
  enabled: boolean;
  maxTokens?: number;
  supportsJsonMode?: boolean;
  supportsStreaming?: boolean;
  costTier?: number;
}

/** Unified model for the simplified model list */
interface UnifiedModel {
  id: string;
  name: string;
  provider: TextProvider;
  providerName: string;
  description?: string;
  enabled: boolean;
  maxTokens?: number;
  costTier?: number;
}

/** The provider that the server asks for a stored setting: anything unknown means OpenAI. */
function asTextProvider(provider: string): TextProvider {
  return provider === 'openrouter' || provider === 'anthropic'
    ? provider
    : 'openai';
}

@Component({
  selector: 'app-admin-ai-text-settings',
  imports: [
    AiModelSelectComponent,
    MatButtonModule,
    MatCardModule,
    MatDividerModule,
    MatExpansionModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatListModule,
    MatProgressSpinnerModule,
    MatSelectModule,
    MatSlideToggleModule,
    MatSnackBarModule,
    MatTooltipModule,
    RouterModule,
    TranslocoModule,
  ],
  templateUrl: './ai-text-settings.component.html',
  changeDetection: ChangeDetectionStrategy.Eager,
  styleUrl: './ai-text-settings.component.scss',
})
export class AdminAiTextSettingsComponent implements OnInit {
  protected readonly settleToggle = settleToggle;
  protected readonly settleSelect = settleSelect;
  private readonly configService = inject(AdminConfigService);
  private readonly snackBar = inject(MatSnackBar);
  private readonly transloco = inject(TranslocoService);
  private readonly textService = inject(AITextGenerationService);
  private readonly providersService = inject(AIProvidersService);
  private readonly systemConfigService = inject(SystemConfigService);

  // AI Kill Switch state from system config
  readonly isAiKillSwitchEnabled =
    this.systemConfigService.isAiKillSwitchEnabled;
  readonly isAiKillSwitchLockedByEnv =
    this.systemConfigService.isAiKillSwitchLockedByEnv;

  readonly isLoading = signal(true);
  readonly isSaving = signal(false);
  readonly error = signal<Error | null>(null);

  // Global text generation settings
  readonly textGenerationEnabled = signal(false);
  readonly defaultProvider = signal<string>('openai');

  // Lint model settings
  readonly lintModel = signal<string>('');
  readonly lintPrompt = signal<string>('');

  // Image prompt optimization settings
  readonly imagePromptModel = signal<string>('');
  readonly imagePromptTemplate = signal<string>('');

  // OpenAI settings (shares API key with image gen)
  readonly openaiConfig = signal<ProviderConfig>({
    enabled: false,
    apiKey: '',
    hasApiKey: false,
  });

  // OpenRouter settings (shares API key with image gen)
  readonly openrouterConfig = signal<ProviderConfig>({
    enabled: false,
    apiKey: '',
    hasApiKey: false,
  });

  // Anthropic settings (new, text-only provider)
  readonly anthropicConfig = signal<ProviderConfig>({
    enabled: false,
    apiKey: '',
    hasApiKey: false,
  });

  // Track which API key fields are being edited
  readonly editingAnthropicKey = signal(false);

  // Model configurations as lists with enabled flags
  readonly openaiModels = signal<ModelConfig[]>([]);
  readonly openrouterModels = signal<ModelConfig[]>([]);
  readonly anthropicModels = signal<ModelConfig[]>([]);

  // Cached default models from backend API (single source of truth)
  private readonly defaultModelsCache =
    signal<DefaultTextModelsResponse | null>(null);

  /** The address of an own server in the place of OpenAI's (Ollama, LM Studio). */
  private readonly ownServer = signal('');

  /** The lists of the providers that can be asked and have a key. */
  private readonly liveLists = signal<Partial<Record<TextProvider, LiveList>>>(
    {}
  );

  // Track if models have been modified
  readonly openaiModelsModified = signal(false);
  readonly openrouterModelsModified = signal(false);
  readonly anthropicModelsModified = signal(false);

  // Computed: count enabled models
  readonly openaiEnabledCount = computed(
    () => this.openaiModels().filter(m => m.enabled).length
  );
  readonly openrouterEnabledCount = computed(
    () => this.openrouterModels().filter(m => m.enabled).length
  );
  readonly anthropicEnabledCount = computed(
    () => this.anthropicModels().filter(m => m.enabled).length
  );

  // Track if unified models have been modified
  readonly unifiedModelsModified = signal(false);

  /** Unified model list combining all providers */
  readonly unifiedModels = computed(() => {
    const models: UnifiedModel[] = [];

    // Add OpenAI models if provider has API key
    if (this.openaiConfig().hasApiKey) {
      for (const model of this.openaiModels()) {
        models.push({
          id: model.id,
          name: model.name,
          provider: 'openai',
          providerName: 'OpenAI',
          description: model.description,
          enabled: model.enabled,
          maxTokens: model.maxTokens,
          costTier: model.costTier,
        });
      }
    }

    // Add OpenRouter models if provider has API key
    if (this.openrouterConfig().hasApiKey) {
      for (const model of this.openrouterModels()) {
        models.push({
          id: model.id,
          name: model.name,
          provider: 'openrouter',
          providerName: 'OpenRouter',
          description: model.description,
          enabled: model.enabled,
          maxTokens: model.maxTokens,
          costTier: model.costTier,
        });
      }
    }

    // Add Anthropic models if provider has API key
    if (this.anthropicConfig().hasApiKey) {
      for (const model of this.anthropicModels()) {
        models.push({
          id: model.id,
          name: model.name,
          provider: 'anthropic',
          providerName: 'Anthropic',
          description: model.description,
          enabled: model.enabled,
          maxTokens: model.maxTokens,
          costTier: model.costTier,
        });
      }
    }

    return models;
  });

  /** Models grouped by provider */
  readonly modelsByProvider = computed(() => {
    const models = this.unifiedModels();
    const grouped = new Map<string, UnifiedModel[]>();

    for (const model of models) {
      const existing = grouped.get(model.provider) || [];
      existing.push(model);
      grouped.set(model.provider, existing);
    }

    // Convert to array and sort providers alphabetically
    return Array.from(grouped.entries())
      .map(([providerId, providerModels]) => ({
        providerId,
        providerName: providerModels[0]?.providerName || providerId,
        models: [...providerModels].sort((a, b) =>
          a.name.localeCompare(b.name)
        ),
      }))
      .sort((a, b) => a.providerName.localeCompare(b.providerName));
  });

  /**
   * The models of each provider that has an API key: its live list when that is
   * there, else the built-in one. A server of one's own has no built-in list:
   * it doesn't have OpenAI's models.
   */
  private readonly offeredModels = computed<
    Record<TextProvider, OfferedModel[]>
  >(() => {
    const live = this.liveLists();
    const offered = (
      id: TextProvider,
      provider: string,
      builtIn: { id: string; name: string }[]
    ): OfferedModel[] => {
      if (!this.providerConfig(id).hasApiKey) return [];
      const listed = live[id]?.models ?? [];
      return (listed.length > 0 ? listed : builtIn).map(model => ({
        id: model.id,
        name: model.name,
        provider,
      }));
    };

    return {
      openai: offered(
        'openai',
        'OpenAI Compatible',
        this.ownServer() ? [] : this.openaiModels()
      ),
      openrouter: offered('openrouter', 'OpenRouter', this.openrouterModels()),
      anthropic: offered('anthropic', 'Anthropic', this.anthropicModels()),
    };
  });

  protected readonly providersWithKey = computed(() =>
    TEXT_PROVIDERS.filter(id => this.providerConfig(id).hasApiKey)
  );

  // Computed: every model of a provider with an API key, for the image prompts
  readonly availableModels = computed(() => {
    const { openai, openrouter, anthropic } = this.offeredModels();
    return [...openai, ...openrouter, ...anthropic];
  });

  /** The provider that reviews documents. */
  protected readonly lintProvider = computed(() =>
    asTextProvider(this.defaultProvider())
  );

  /** Documents are reviewed by the default provider, which knows only its own models. */
  protected readonly lintModels = computed(
    () => this.offeredModels()[this.lintProvider()]
  );

  /** The model that "Use Default" stands for: the first one of the built-in list. */
  readonly defaultLintModel = computed<{ id: string; name: string } | null>(
    () => this.getDefaultModelsForProvider(this.lintProvider())[0] ?? null
  );

  /** Why nothing is reviewed although text generation is on, or why the list of models is missing. */
  protected readonly providerProblem = computed(() => {
    const id = this.lintProvider();
    const { hasApiKey, enabled } = this.providerConfig(id);
    if (hasApiKey && enabled) return this.listProblem(id);
    return {
      text: hasApiKey
        ? 'admin.aiText.providerSwitchedOff'
        : 'admin.aiText.providerWithoutKey',
      params: { provider: PROVIDER_NAMES[id] },
    };
  });

  /** The same for the image prompts, where every provider's models can be chosen. */
  protected readonly otherListProblem = computed(
    () =>
      TEXT_PROVIDERS.filter(id => id !== this.lintProvider())
        .map(id => this.listProblem(id))
        .find(problem => problem !== null) ?? null
  );

  private listProblem(
    id: TextProvider
  ): { text: string; params: Record<string, string> } | null {
    const reason = this.liveLists()[id]?.problem;
    if (!reason) return null;
    const address = id === 'openai' ? this.ownServer() : '';
    return address
      ? { text: 'admin.aiText.ownServerProblem', params: { address, reason } }
      : { text: 'admin.aiText.listProblem', params: { reason } };
  }

  /** Whether a model that these providers don't list is known to be missing. */
  protected hasWholeLists(ids: TextProvider[]): boolean {
    // Anthropic isn't asked, its list is built in
    const isWhole = (id: TextProvider) =>
      id === 'anthropic'
        ? this.anthropicConfig().hasApiKey
        : !!this.liveLists()[id]?.models?.length;
    return ids.length > 0 && ids.every(isWhole);
  }

  /** What to say while the list of these providers is empty. */
  protected emptyListText(ids: TextProvider[]): string {
    if (ids.length === 0) return 'admin.aiText.noProviders';
    if (!ids.some(id => this.providerConfig(id).hasApiKey)) {
      return 'admin.aiText.noModelsWithoutKey';
    }
    const lists = ids.map(id => this.liveLists()[id]);
    if (lists.some(list => list?.problem)) return 'admin.aiText.listMissing';
    return lists.some(list => list && !list.models)
      ? 'admin.aiText.loadingModels'
      : 'admin.aiText.noModels';
  }

  private providerConfig(id: TextProvider): ProviderConfig {
    return {
      openai: this.openaiConfig,
      openrouter: this.openrouterConfig,
      anthropic: this.anthropicConfig,
    }[id]();
  }

  ngOnInit(): void {
    void this.loadConfig();
  }

  async loadConfig(): Promise<void> {
    this.isLoading.set(true);
    this.error.set(null);

    try {
      const [config] = await Promise.all([
        this.configService.getAllConfig(),
        this.fetchDefaultModels(),
      ]);

      // Global settings
      this.textGenerationEnabled.set(
        config['AI_TEXT_ENABLED']?.value === 'true'
      );
      this.defaultProvider.set(
        config['AI_TEXT_DEFAULT_PROVIDER']?.value || 'openai'
      );

      // Lint settings
      this.lintModel.set(config['AI_TEXT_LINT_MODEL']?.value || '');
      this.lintPrompt.set(config['AI_TEXT_LINT_PROMPT']?.value || '');

      // Image prompt optimization settings
      this.imagePromptModel.set(
        config['AI_TEXT_IMAGE_PROMPT_MODEL']?.value || ''
      );
      this.imagePromptTemplate.set(
        config['AI_TEXT_IMAGE_PROMPT_TEMPLATE']?.value || ''
      );

      // OpenAI text config (uses shared API key from image gen)
      const openaiHasKey = config['AI_OPENAI_API_KEY']?.value === '********';
      const openaiModelsJson = config['AI_TEXT_OPENAI_MODELS']?.value || '';
      this.openaiConfig.set({
        enabled: mayGetTexts(config['AI_TEXT_OPENAI_ENABLED']),
        apiKey: '',
        hasApiKey: openaiHasKey,
        models: openaiModelsJson,
      });
      this.ownServer.set(unlessOpenAi(config['AI_OPENAI_ENDPOINT']?.value));

      // OpenRouter text config (uses shared API key from image gen)
      const openrouterHasKey =
        config['AI_OPENROUTER_API_KEY']?.value === '********';
      const openrouterModelsJson =
        config['AI_TEXT_OPENROUTER_MODELS']?.value || '';
      this.openrouterConfig.set({
        enabled: mayGetTexts(config['AI_TEXT_OPENROUTER_ENABLED']),
        apiKey: '',
        hasApiKey: openrouterHasKey,
        models: openrouterModelsJson,
      });

      // Anthropic config - uses shared provider key AI_ANTHROPIC_API_KEY
      const anthropicHasKey =
        config['AI_ANTHROPIC_API_KEY']?.value === '********';
      const anthropicModelsJson =
        config['AI_TEXT_ANTHROPIC_MODELS']?.value || '';
      this.anthropicConfig.set({
        enabled: mayGetTexts(config['AI_TEXT_ANTHROPIC_ENABLED']),
        apiKey: '',
        hasApiKey: anthropicHasKey,
        models: anthropicModelsJson,
      });

      // Parse model configs
      this.openaiModels.set(this.parseModelsConfig(openaiModelsJson, 'openai'));
      this.openrouterModels.set(
        this.parseModelsConfig(openrouterModelsJson, 'openrouter')
      );
      this.anthropicModels.set(
        this.parseModelsConfig(anthropicModelsJson, 'anthropic')
      );
    } catch (err) {
      this.error.set(
        err instanceof Error ? err : new Error('Failed to load configuration')
      );
      return;
    } finally {
      this.isLoading.set(false);
    }

    await this.loadLiveLists();
  }

  /** Fetch default models from the backend API */
  private async fetchDefaultModels(): Promise<void> {
    try {
      const response = await firstValueFrom(
        this.textService.getDefaultTextModels()
      );
      this.defaultModelsCache.set(response);
    } catch (err) {
      console.error('Failed to fetch default text models:', err);
      // Continue with empty defaults - the component will still work
    }
  }

  /** Ask the providers for their models. The page doesn't wait: a server of one's own may be off. */
  private async loadLiveLists(): Promise<void> {
    const load = async (
      id: TextProvider,
      request: () => Observable<{ models: { id: string; name: string }[] }>
    ) => {
      if (!this.providerConfig(id).hasApiKey) return;
      const show = (list: LiveList) =>
        this.liveLists.update(lists => ({ ...lists, [id]: list }));
      show({ models: null });
      try {
        const { models } = await firstValueFrom(request());
        show({ models });
      } catch (err) {
        console.error(`No list of models from ${id}:`, err);
        const problem =
          serverReason(err) ??
          this.transloco.translate('admin.aiText.listUnknownProblem');
        show({ models: null, problem });
      }
    };

    await Promise.all([
      load('openai', () => this.providersService.getOpenaiCompatibleModels()),
      load('openrouter', () => this.providersService.getOpenRouterModels()),
    ]);
  }

  /** Get default models for a provider from the cached API response */
  private getDefaultModelsForProvider(provider: TextProvider): TextModelInfo[] {
    const cache = this.defaultModelsCache();
    if (!cache?.providers) {
      return [];
    }
    return cache.providers[provider]?.models || [];
  }

  /** Convert API model info to UI model config */
  private apiModelToModelConfig(model: TextModelInfo): ModelConfig {
    return {
      id: model.id,
      name: model.name,
      description: model.description,
      enabled: true, // Default to enabled
      maxTokens: model.maxTokens,
      supportsJsonMode: model.supportsJsonMode,
      supportsStreaming: model.supportsStreaming,
      costTier: model.costTier,
    };
  }

  /** Parse stored models config or use defaults from API */
  private parseModelsConfig(
    modelsJson: string | undefined,
    provider: TextProvider
  ): ModelConfig[] {
    const defaultModels = this.getDefaultModelsForProvider(provider);

    if (!modelsJson?.trim()) {
      // No stored config - use API defaults (all enabled)
      return defaultModels.map(m => this.apiModelToModelConfig(m));
    }

    try {
      const stored = JSON.parse(modelsJson) as ModelConfig[];
      // Merge with defaults - ensure all default models exist, keep stored enabled state
      const storedMap = new Map(stored.map(m => [m.id, m]));

      return defaultModels.map(defaultModel => {
        const stored = storedMap.get(defaultModel.id);
        if (stored) {
          return {
            ...this.apiModelToModelConfig(defaultModel),
            enabled: stored.enabled,
          };
        }
        return this.apiModelToModelConfig(defaultModel);
      });
    } catch {
      return defaultModels.map(m => this.apiModelToModelConfig(m));
    }
  }

  // === Save Methods ===

  async saveGlobalEnabled(enabled: boolean): Promise<void> {
    this.isSaving.set(true);
    try {
      await this.configService.setConfig('AI_TEXT_ENABLED', String(enabled));
      this.textGenerationEnabled.set(enabled);
      this.systemConfigService.refreshSystemFeatures();
      this.showSuccess(
        this.transloco.translate(
          enabled ? 'admin.aiText.turnedOn' : 'admin.aiText.turnedOff'
        )
      );
    } catch {
      this.showError(this.transloco.translate('admin.settings.saveFailed'));
    } finally {
      this.isSaving.set(false);
    }
  }

  async saveDefaultProvider(provider: string): Promise<void> {
    this.isSaving.set(true);
    try {
      await this.configService.setConfig('AI_TEXT_DEFAULT_PROVIDER', provider);
      this.defaultProvider.set(provider);
      this.systemConfigService.refreshSystemFeatures();
      // The new provider doesn't know a model that was chosen for the old one.
      const chosen = this.lintModel();
      const resetModel =
        chosen !== '' && !this.lintModels().some(({ id }) => id === chosen);
      if (resetModel) {
        await this.configService.setConfig('AI_TEXT_LINT_MODEL', '');
        this.lintModel.set('');
      }
      this.showSuccess(
        this.transloco.translate(
          resetModel
            ? 'admin.aiText.defaultProviderSavedModelReset'
            : 'admin.aiText.defaultProviderSaved'
        )
      );
    } catch {
      this.showError(this.transloco.translate('admin.settings.saveFailed'));
    } finally {
      this.isSaving.set(false);
    }
  }

  async saveLintModel(model: string): Promise<void> {
    this.isSaving.set(true);
    try {
      await this.configService.setConfig('AI_TEXT_LINT_MODEL', model);
      this.lintModel.set(model);
      this.showSuccess(this.transloco.translate('admin.aiText.lintModelSaved'));
    } catch {
      this.showError(this.transloco.translate('admin.settings.saveFailed'));
    } finally {
      this.isSaving.set(false);
    }
  }

  async saveLintPrompt(): Promise<void> {
    this.isSaving.set(true);
    try {
      await this.configService.setConfig(
        'AI_TEXT_LINT_PROMPT',
        this.lintPrompt()
      );
      this.showSuccess(
        this.transloco.translate('admin.aiText.lintPromptSaved')
      );
    } catch {
      this.showError(this.transloco.translate('admin.settings.saveFailed'));
    } finally {
      this.isSaving.set(false);
    }
  }

  async saveImagePromptModel(model: string): Promise<void> {
    this.isSaving.set(true);
    try {
      await this.configService.setConfig('AI_TEXT_IMAGE_PROMPT_MODEL', model);
      this.imagePromptModel.set(model);
      this.showSuccess(
        this.transloco.translate('admin.aiText.imagePromptModelSaved')
      );
    } catch {
      this.showError(this.transloco.translate('admin.settings.saveFailed'));
    } finally {
      this.isSaving.set(false);
    }
  }

  async saveImagePromptTemplate(): Promise<void> {
    this.isSaving.set(true);
    try {
      await this.configService.setConfig(
        'AI_TEXT_IMAGE_PROMPT_TEMPLATE',
        this.imagePromptTemplate()
      );
      this.showSuccess(
        this.transloco.translate('admin.aiText.imagePromptTemplateSaved')
      );
    } catch {
      this.showError(this.transloco.translate('admin.settings.saveFailed'));
    } finally {
      this.isSaving.set(false);
    }
  }

  // === Provider Settings ===

  async saveProviderEnabled(
    provider: TextProvider,
    enabled: boolean
  ): Promise<void> {
    this.isSaving.set(true);
    const configKey = {
      openai: 'AI_TEXT_OPENAI_ENABLED',
      openrouter: 'AI_TEXT_OPENROUTER_ENABLED',
      anthropic: 'AI_TEXT_ANTHROPIC_ENABLED',
    }[provider];

    try {
      await this.configService.setConfig(configKey, String(enabled));

      switch (provider) {
        case 'openai':
          this.openaiConfig.update(c => ({ ...c, enabled }));
          break;
        case 'openrouter':
          this.openrouterConfig.update(c => ({ ...c, enabled }));
          break;
        case 'anthropic':
          this.anthropicConfig.update(c => ({ ...c, enabled }));
          break;
      }

      this.showSuccess(
        `${provider} text generation ${enabled ? 'enabled' : 'disabled'}`
      );
    } catch {
      this.showError(this.transloco.translate('admin.settings.saveFailed'));
    } finally {
      this.isSaving.set(false);
    }
  }

  async saveAnthropicApiKey(): Promise<void> {
    this.isSaving.set(true);
    try {
      const key = this.anthropicConfig().apiKey;
      await this.configService.setConfig('AI_ANTHROPIC_API_KEY', key);
      this.anthropicConfig.update(c => ({
        ...c,
        apiKey: '',
        hasApiKey: !!key,
      }));
      this.editingAnthropicKey.set(false);
      this.showSuccess(
        this.transloco.translate('admin.aiText.anthropicKeySaved')
      );
    } catch {
      this.showError(
        this.transloco.translate('admin.aiSettings.apiKeySaveFailed')
      );
    } finally {
      this.isSaving.set(false);
    }
  }

  updateAnthropicApiKey(value: string): void {
    this.anthropicConfig.update(c => ({ ...c, apiKey: value }));
  }

  clearAnthropicApiKey(): void {
    this.anthropicConfig.update(c => ({
      ...c,
      apiKey: '',
      hasApiKey: false,
    }));
    void this.saveAnthropicApiKey();
  }

  // === Model Management ===

  /** Toggle a model's enabled state from the unified list */
  toggleUnifiedModel(modelId: string, enabled: boolean): void {
    // Find which provider this model belongs to
    const model = this.unifiedModels().find(m => m.id === modelId);
    if (model) {
      this.toggleModelEnabled(model.provider, modelId, enabled);
      this.unifiedModelsModified.set(true);
    }
  }

  /** Save all modified models from unified list */
  async saveUnifiedModels(): Promise<void> {
    this.isSaving.set(true);
    try {
      const promises: Promise<void>[] = [];

      if (this.openaiModelsModified()) {
        promises.push(this.saveModelsInternal('openai'));
      }
      if (this.openrouterModelsModified()) {
        promises.push(this.saveModelsInternal('openrouter'));
      }
      if (this.anthropicModelsModified()) {
        promises.push(this.saveModelsInternal('anthropic'));
      }

      await Promise.all(promises);
      this.unifiedModelsModified.set(false);
      this.showSuccess(this.transloco.translate('admin.aiText.modelsSaved'));
    } catch {
      this.showError(this.transloco.translate('admin.aiText.modelsSaveFailed'));
    } finally {
      this.isSaving.set(false);
    }
  }

  /** Internal save method without UI updates */
  private async saveModelsInternal(provider: TextProvider): Promise<void> {
    const configKey = {
      openai: 'AI_TEXT_OPENAI_MODELS',
      openrouter: 'AI_TEXT_OPENROUTER_MODELS',
      anthropic: 'AI_TEXT_ANTHROPIC_MODELS',
    }[provider];

    const models = {
      openai: this.openaiModels(),
      openrouter: this.openrouterModels(),
      anthropic: this.anthropicModels(),
    }[provider];

    await this.configService.setConfig(configKey, JSON.stringify(models));

    switch (provider) {
      case 'openai':
        this.openaiModelsModified.set(false);
        break;
      case 'openrouter':
        this.openrouterModelsModified.set(false);
        break;
      case 'anthropic':
        this.anthropicModelsModified.set(false);
        break;
    }
  }

  toggleModelEnabled(
    provider: TextProvider,
    modelId: string,
    enabled: boolean
  ): void {
    switch (provider) {
      case 'openai':
        this.openaiModels.update(models =>
          models.map(m => (m.id === modelId ? { ...m, enabled } : m))
        );
        this.openaiModelsModified.set(true);
        break;
      case 'openrouter':
        this.openrouterModels.update(models =>
          models.map(m => (m.id === modelId ? { ...m, enabled } : m))
        );
        this.openrouterModelsModified.set(true);
        break;
      case 'anthropic':
        this.anthropicModels.update(models =>
          models.map(m => (m.id === modelId ? { ...m, enabled } : m))
        );
        this.anthropicModelsModified.set(true);
        break;
    }
  }

  async saveModels(provider: TextProvider): Promise<void> {
    this.isSaving.set(true);
    const configKey = {
      openai: 'AI_TEXT_OPENAI_MODELS',
      openrouter: 'AI_TEXT_OPENROUTER_MODELS',
      anthropic: 'AI_TEXT_ANTHROPIC_MODELS',
    }[provider];

    const models = {
      openai: this.openaiModels(),
      openrouter: this.openrouterModels(),
      anthropic: this.anthropicModels(),
    }[provider];

    try {
      await this.configService.setConfig(configKey, JSON.stringify(models));

      switch (provider) {
        case 'openai':
          this.openaiModelsModified.set(false);
          break;
        case 'openrouter':
          this.openrouterModelsModified.set(false);
          break;
        case 'anthropic':
          this.anthropicModelsModified.set(false);
          break;
      }

      this.showSuccess(this.transloco.translate('admin.aiText.modelsSaved'));
    } catch {
      this.showError(this.transloco.translate('admin.aiText.modelsSaveFailed'));
    } finally {
      this.isSaving.set(false);
    }
  }

  resetModels(provider: TextProvider): void {
    const defaultModels = this.getDefaultModelsForProvider(provider).map(m =>
      this.apiModelToModelConfig(m)
    );

    switch (provider) {
      case 'openai':
        this.openaiModels.set(defaultModels);
        this.openaiModelsModified.set(true);
        break;
      case 'openrouter':
        this.openrouterModels.set(defaultModels);
        this.openrouterModelsModified.set(true);
        break;
      case 'anthropic':
        this.anthropicModels.set(defaultModels);
        this.anthropicModelsModified.set(true);
        break;
    }
  }

  // === Helpers ===

  private showSuccess(message: string): void {
    this.snackBar.open(message, this.transloco.translate('ok'), {
      duration: 3000,
    });
  }

  private showError(message: string): void {
    this.snackBar.open(message, this.transloco.translate('ok'), {
      duration: 5000,
      panelClass: 'error-snackbar',
    });
  }

  getCostTierLabel(tier: number | undefined): string {
    if (!tier) return '';
    const labels = [
      '',
      'Budget',
      'Economy',
      'Standard',
      'Premium',
      'Enterprise',
    ];
    return labels[tier] || '';
  }

  formatTokenCount(tokens: number | undefined): string {
    if (!tokens) return '';
    if (tokens >= 1000000) {
      return `${(tokens / 1000000).toFixed(1)}M tokens`;
    }
    if (tokens >= 1000) {
      return `${(tokens / 1000).toFixed(0)}K tokens`;
    }
    return `${tokens} tokens`;
  }
}
