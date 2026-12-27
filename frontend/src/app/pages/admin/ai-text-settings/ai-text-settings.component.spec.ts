import { HttpErrorResponse } from '@angular/common/http';
import { provideZonelessChangeDetection, signal } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { MatDividerModule } from '@angular/material/divider';
import { MatExpansionModule } from '@angular/material/expansion';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatListModule } from '@angular/material/list';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatSelect, MatSelectModule } from '@angular/material/select';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { MatSnackBarModule } from '@angular/material/snack-bar';
import { MatTooltipModule } from '@angular/material/tooltip';
import { By } from '@angular/platform-browser';
import { provideRouter } from '@angular/router';
import {
  AdminConfigService,
  type ConfigValue,
} from '@services/admin/admin-config.service';
import { SystemConfigService } from '@services/core/system-config.service';
import { AIProvidersService, AITextGenerationService } from 'api-client';
import { NEVER, of, throwError } from 'rxjs';
import { type MockedObject, vi } from 'vitest';

import { translocoTestProvider } from '../../../../testing/transloco-test-provider';
import { AdminAiTextSettingsComponent } from './ai-text-settings.component';

async function flushPromises(): Promise<void> {
  await new Promise(resolve => setTimeout(resolve, 0));
}

describe('AdminAiTextSettingsComponent', () => {
  let component: AdminAiTextSettingsComponent;
  let fixture: ComponentFixture<AdminAiTextSettingsComponent>;
  let mockConfigService: MockedObject<AdminConfigService>;
  let mockTextService: MockedObject<AITextGenerationService>;
  let mockProvidersService: MockedObject<AIProvidersService>;
  let mockSystemConfigService: {
    isAiKillSwitchEnabled: ReturnType<typeof signal<boolean>>;
    isAiKillSwitchLockedByEnv: ReturnType<typeof signal<boolean>>;
    refreshSystemFeatures: ReturnType<typeof vi.fn>;
  };

  /** Loads the page with these settings in the place of the usual ones. */
  const loadWith = async (
    changes: Record<string, Partial<ConfigValue>>
  ): Promise<void> => {
    const config = createMockConfig();
    for (const [key, value] of Object.entries(changes)) {
      config[key] = { key, value: '', source: 'database', ...value };
    }
    mockConfigService.getAllConfig.mockResolvedValue(config);
    await fixture.whenStable();
    void component.loadConfig();
    await fixture.whenStable();
  };

  const matSelect = (place: string): MatSelect =>
    fixture.debugElement.query(By.css(place)).query(By.directive(MatSelect))
      .componentInstance as MatSelect;

  /** What the drop-down list offers, line by line. */
  const offered = async (
    place = '[data-testid="lint-model-select"]'
  ): Promise<string[]> => {
    const select = matSelect(place);
    select.open();
    await fixture.whenStable();
    return select.options.map(option =>
      option.viewValue.replace(/\s+/g, ' ').trim()
    );
  };

  const textOf = (selector: string): string | undefined => {
    const found = fixture.debugElement.query(By.css(selector));
    return (found?.nativeElement as HTMLElement | undefined)?.textContent
      ?.replace(/\s+/g, ' ')
      .trim();
  };

  const createMockConfig = (
    overrides: Partial<Record<string, ConfigValue>> = {}
  ): Record<string, ConfigValue> => ({
    AI_TEXT_ENABLED: {
      key: 'AI_TEXT_ENABLED',
      value: 'true',
      source: 'database',
    },
    AI_TEXT_DEFAULT_PROVIDER: {
      key: 'AI_TEXT_DEFAULT_PROVIDER',
      value: 'openai',
      source: 'database',
    },
    AI_TEXT_LINT_MODEL: {
      key: 'AI_TEXT_LINT_MODEL',
      value: 'gpt-4o',
      source: 'database',
    },
    AI_TEXT_LINT_PROMPT: {
      key: 'AI_TEXT_LINT_PROMPT',
      value: '',
      source: 'default',
    },
    AI_TEXT_IMAGE_PROMPT_MODEL: {
      key: 'AI_TEXT_IMAGE_PROMPT_MODEL',
      value: '',
      source: 'default',
    },
    AI_TEXT_IMAGE_PROMPT_TEMPLATE: {
      key: 'AI_TEXT_IMAGE_PROMPT_TEMPLATE',
      value: '',
      source: 'default',
    },
    AI_TEXT_OPENAI_ENABLED: {
      key: 'AI_TEXT_OPENAI_ENABLED',
      value: 'true',
      source: 'database',
    },
    AI_TEXT_OPENROUTER_ENABLED: {
      key: 'AI_TEXT_OPENROUTER_ENABLED',
      value: 'false',
      source: 'default',
    },
    AI_TEXT_ANTHROPIC_ENABLED: {
      key: 'AI_TEXT_ANTHROPIC_ENABLED',
      value: 'false',
      source: 'default',
    },
    AI_OPENAI_API_KEY: {
      key: 'AI_OPENAI_API_KEY',
      value: '********',
      source: 'database',
    },
    AI_OPENROUTER_API_KEY: {
      key: 'AI_OPENROUTER_API_KEY',
      value: '',
      source: 'default',
    },
    AI_TEXT_ANTHROPIC_API_KEY: {
      key: 'AI_TEXT_ANTHROPIC_API_KEY',
      value: '',
      source: 'default',
    },
    AI_TEXT_OPENAI_MODELS: {
      key: 'AI_TEXT_OPENAI_MODELS',
      value: '',
      source: 'default',
    },
    AI_TEXT_OPENROUTER_MODELS: {
      key: 'AI_TEXT_OPENROUTER_MODELS',
      value: '',
      source: 'default',
    },
    AI_TEXT_ANTHROPIC_MODELS: {
      key: 'AI_TEXT_ANTHROPIC_MODELS',
      value: '',
      source: 'default',
    },
    ...overrides,
  });

  beforeEach(async () => {
    mockConfigService = {
      getAllConfig: vi.fn().mockResolvedValue(createMockConfig()),
      setConfig: vi.fn().mockResolvedValue(undefined),
      deleteConfig: vi.fn().mockResolvedValue(undefined),
      getConfig: vi.fn().mockResolvedValue(null),
    } as unknown as MockedObject<AdminConfigService>;

    mockTextService = {
      getDefaultTextModels: vi.fn().mockReturnValue(
        of({
          providers: {
            openai: {
              name: 'OpenAI',
              models: [
                {
                  id: 'gpt-4o',
                  name: 'GPT-4o',
                  provider: 'openai',
                  maxTokens: 128000,
                  supportsJsonMode: true,
                  supportsStreaming: true,
                  description: 'Most capable GPT-4 model',
                  costTier: 4,
                },
                {
                  id: 'gpt-4o-mini',
                  name: 'GPT-4o Mini',
                  provider: 'openai',
                  maxTokens: 128000,
                  supportsJsonMode: true,
                  supportsStreaming: true,
                  description: 'Fast and cost-effective',
                  costTier: 2,
                },
              ],
            },
            openrouter: {
              name: 'OpenRouter',
              models: [
                {
                  id: 'anthropic/claude-3.5-sonnet',
                  name: 'Claude 3.5 Sonnet',
                  provider: 'openrouter',
                  maxTokens: 200000,
                  supportsJsonMode: true,
                  supportsStreaming: true,
                  description: 'Excellent balance',
                  costTier: 3,
                },
              ],
            },
            anthropic: {
              name: 'Anthropic',
              models: [
                {
                  id: 'claude-3-5-sonnet-20241022',
                  name: 'Claude 3.5 Sonnet',
                  provider: 'anthropic',
                  maxTokens: 200000,
                  supportsJsonMode: true,
                  supportsStreaming: true,
                  description: 'Excellent balance',
                  costTier: 3,
                },
              ],
            },
          },
        })
      ),
    } as unknown as MockedObject<AITextGenerationService>;

    const noModels = () => of({ models: [], cached: false });
    mockProvidersService = {
      getOpenRouterModels: vi.fn().mockImplementation(noModels),
      getOpenaiCompatibleModels: vi.fn().mockImplementation(noModels),
    } as unknown as MockedObject<AIProvidersService>;

    mockSystemConfigService = {
      isAiKillSwitchEnabled: signal(false),
      isAiKillSwitchLockedByEnv: signal(false),
      refreshSystemFeatures: vi.fn(),
    };

    await TestBed.configureTestingModule({
      imports: [
        translocoTestProvider(),
        AdminAiTextSettingsComponent,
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
      ],
      providers: [
        provideZonelessChangeDetection(),
        provideRouter([]),
        { provide: AdminConfigService, useValue: mockConfigService },
        { provide: AITextGenerationService, useValue: mockTextService },
        { provide: AIProvidersService, useValue: mockProvidersService },
        { provide: SystemConfigService, useValue: mockSystemConfigService },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(AdminAiTextSettingsComponent);
    component = fixture.componentInstance;
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  describe('Configuration Loading', () => {
    it('should load configuration on init', async () => {
      await component.loadConfig();
      await flushPromises();

      expect(component.textGenerationEnabled()).toBe(true);
      expect(component.defaultProvider()).toBe('openai');
    });

    it('should parse OpenAI models correctly', async () => {
      await component.loadConfig();
      await flushPromises();

      const models = component.openaiModels();
      expect(models.length).toBeGreaterThan(0);
      expect(models[0].id).toBe('gpt-4o');
    });

    it('should use API defaults when models config value is null', async () => {
      mockConfigService.getAllConfig.mockResolvedValue(
        createMockConfig({
          AI_TEXT_OPENAI_MODELS: {
            key: 'AI_TEXT_OPENAI_MODELS',
            value: null as unknown as string,
            source: 'default',
          },
        })
      );

      await component.loadConfig();
      await flushPromises();

      const models = component.openaiModels();
      expect(models.length).toBeGreaterThan(0);
      expect(models[0].id).toBe('gpt-4o');
    });

    it('should set lint model from config', async () => {
      await component.loadConfig();
      await flushPromises();

      expect(component.lintModel()).toBe('gpt-4o');
    });
  });

  describe('Global Settings', () => {
    it('should save global enabled setting', async () => {
      await component.loadConfig();
      await flushPromises();

      await component.saveGlobalEnabled(false);

      expect(mockConfigService.setConfig).toHaveBeenCalledWith(
        'AI_TEXT_ENABLED',
        'false'
      );
    });

    it('should save default provider', async () => {
      await component.loadConfig();
      await flushPromises();

      await component.saveDefaultProvider('anthropic');

      expect(mockConfigService.setConfig).toHaveBeenCalledWith(
        'AI_TEXT_DEFAULT_PROVIDER',
        'anthropic'
      );
    });

    describe('when the default provider reviews nothing', () => {
      const problem = async (
        provider: string,
        changes: Record<string, Partial<ConfigValue>> = {}
      ) => {
        await loadWith({
          AI_TEXT_DEFAULT_PROVIDER: { value: provider },
          ...changes,
        });
        return textOf('[data-testid="ai-text-provider-problem"]');
      };
      const KEY = { AI_OPENROUTER_API_KEY: { value: '********' } };

      it('should name a missing key', async () => {
        expect(await problem('openrouter')).toContain(
          'because OpenRouter has no API key yet'
        );
      });

      it('should name a switch that is off', async () => {
        const off = { AI_TEXT_OPENROUTER_ENABLED: { value: 'false' } };

        expect(await problem('openrouter', { ...KEY, ...off })).toContain(
          'because OpenRouter is switched off for text'
        );
      });

      it('should be quiet about a switch that nobody has used', async () => {
        const unused = {
          AI_TEXT_OPENROUTER_ENABLED: { value: '', source: 'default' as const },
        };

        expect(
          await problem('openrouter', { ...KEY, ...unused })
        ).toBeUndefined();
        expect(await problem('openai')).toBeUndefined();
      });
    });

    it('should offer or hide AI in the app without a reload', async () => {
      const refresh = mockSystemConfigService.refreshSystemFeatures;
      await component.loadConfig();
      await flushPromises();

      await component.saveGlobalEnabled(true);
      expect(refresh).toHaveBeenCalledTimes(1);
      await component.saveDefaultProvider('anthropic');
      expect(refresh).toHaveBeenCalledTimes(2);

      mockConfigService.setConfig.mockRejectedValueOnce(new Error('refused'));
      await component.saveGlobalEnabled(false);
      expect(refresh).toHaveBeenCalledTimes(2);
    });
  });

  describe('Lint Settings', () => {
    it('should save lint model', async () => {
      await component.loadConfig();
      await flushPromises();

      await component.saveLintModel('gpt-4o-mini');

      expect(mockConfigService.setConfig).toHaveBeenCalledWith(
        'AI_TEXT_LINT_MODEL',
        'gpt-4o-mini'
      );
    });

    describe('list of models', () => {
      const load = async (
        provider: string,
        lintModel: string,
        ...providersWithKey: string[]
      ) => {
        await loadWith({
          AI_TEXT_DEFAULT_PROVIDER: { value: provider },
          AI_TEXT_LINT_MODEL: { value: lintModel },
          ...Object.fromEntries(
            providersWithKey.map(name => [
              `AI_${name.toUpperCase()}_API_KEY`,
              { value: '********' },
            ])
          ),
        });
      };

      it('holds only models that the default provider knows', async () => {
        await load('anthropic', '', 'openrouter', 'anthropic');

        expect(await offered()).toEqual([
          'Use Default (Claude 3.5 Sonnet)',
          'Claude 3.5 Sonnet Anthropic',
        ]);
      });

      it('says so when the default provider has no key', async () => {
        await load('anthropic', '', 'openrouter');

        expect(await offered()).toEqual([
          'Use Default (Claude 3.5 Sonnet)',
          'This provider has no API key yet',
        ]);
      });

      it('marks the default model when an own AI server lacks it', async () => {
        mockProvidersService.getOpenaiCompatibleModels.mockReturnValue(
          of({
            models: [{ id: 'llama3.1:8b', name: 'llama3.1:8b' }],
            cached: false,
          }) as never
        );
        await load('openai', 'llama3.1:8b');

        expect(await offered()).toEqual([
          'Use Default (GPT-4o) Not listed',
          'llama3.1:8b OpenAI Compatible',
        ]);
      });

      it('still shows a chosen model that the provider has withdrawn', async () => {
        await load('anthropic', 'claude-sonnet-4-20250514', 'anthropic');

        expect(await offered()).toEqual([
          'Use Default (Claude 3.5 Sonnet)',
          'claude-sonnet-4-20250514 Not listed',
          'Claude 3.5 Sonnet Anthropic',
        ]);
      });

      it('goes back to the default model when the new provider lacks the chosen one', async () => {
        await load('openai', 'gpt-4o', 'anthropic');

        await component.saveDefaultProvider('anthropic');

        expect(mockConfigService.setConfig.mock.calls).toEqual([
          ['AI_TEXT_DEFAULT_PROVIDER', 'anthropic'],
          ['AI_TEXT_LINT_MODEL', ''],
        ]);
        expect(component.lintModel()).toBe('');
      });
    });

    it('should save lint prompt', async () => {
      await component.loadConfig();
      await flushPromises();

      component.lintPrompt.set('Custom prompt');
      await component.saveLintPrompt();

      expect(mockConfigService.setConfig).toHaveBeenCalledWith(
        'AI_TEXT_LINT_PROMPT',
        'Custom prompt'
      );
    });
  });

  describe('Model Management', () => {
    it('should toggle model enabled state', async () => {
      await component.loadConfig();
      await flushPromises();

      component.toggleModelEnabled('openai', 'gpt-4o', false);

      const models = component.openaiModels();
      const model = models.find((m: { id: string }) => m.id === 'gpt-4o');
      expect(model?.enabled).toBe(false);
      expect(component.openaiModelsModified()).toBe(true);
    });

    it('should save models', async () => {
      await component.loadConfig();
      await flushPromises();

      component.toggleModelEnabled('openai', 'gpt-4o', false);
      await component.saveModels('openai');

      expect(mockConfigService.setConfig).toHaveBeenCalledWith(
        'AI_TEXT_OPENAI_MODELS',
        expect.any(String)
      );
      expect(component.openaiModelsModified()).toBe(false);
    });
  });

  describe('Utility Functions', () => {
    it('should format token count correctly', () => {
      expect(component.formatTokenCount(128000)).toBe('128K tokens');
      expect(component.formatTokenCount(2000000)).toBe('2.0M tokens');
      expect(component.formatTokenCount(500)).toBe('500 tokens');
      expect(component.formatTokenCount(undefined)).toBe('');
    });

    it('should get cost tier label', () => {
      expect(component.getCostTierLabel(1)).toBe('Budget');
      expect(component.getCostTierLabel(3)).toBe('Standard');
      expect(component.getCostTierLabel(5)).toBe('Enterprise');
      expect(component.getCostTierLabel(undefined)).toBe('');
    });
  });

  describe('Available Models Computed', () => {
    it('should compute available models correctly', async () => {
      await component.loadConfig();
      await flushPromises();

      const availableModels = component.availableModels();
      // Only OpenAI is enabled, so only OpenAI Compatible models should be available
      expect(
        availableModels.some(
          (m: { provider: string }) => m.provider === 'OpenAI Compatible'
        )
      ).toBe(true);
    });
  });

  describe('Lists of models', () => {
    const OWN_SERVER = 'http://ollama:11434/v1';
    const OWN = {
      AI_OPENAI_ENDPOINT: { value: OWN_SERVER },
      AI_TEXT_LINT_MODEL: { value: 'llama3.1:8b' },
    };
    const refusal = (error: string) =>
      throwError(
        () => new HttpErrorResponse({ status: 502, error: { error } })
      );

    it('are not waited for', async () => {
      mockProvidersService.getOpenaiCompatibleModels.mockReturnValue(NEVER);

      await loadWith(OWN);

      expect(component.isLoading()).toBe(false);
      expect(component.lintModel()).toBe('llama3.1:8b');
      expect(await offered()).toEqual([
        'Use Default (GPT-4o)',
        'llama3.1:8b',
        'Loading models...',
      ]);
    });

    it("say why a server of one's own has none, without OpenAI's in their place", async () => {
      mockProvidersService.getOpenaiCompatibleModels.mockReturnValue(
        refusal('The server gave no answer within 5 seconds.')
      );

      await loadWith(OWN);

      expect(textOf('[data-testid="ai-text-provider-problem"]')).toContain(
        `no list of models from ${OWN_SERVER}. The server gave no answer within 5 seconds.`
      );
      expect(await offered()).toEqual([
        'Use Default (GPT-4o)',
        'llama3.1:8b',
        "The list of models couldn't be loaded",
      ]);
      // It is there, only silent
      expect(textOf('.empty-state-card')).toBeUndefined();
    });

    it("are empty for a server of one's own without a model", async () => {
      await loadWith({ ...OWN, AI_TEXT_LINT_MODEL: { value: '' } });

      expect(
        textOf('[data-testid="ai-text-provider-problem"]')
      ).toBeUndefined();
      expect(await offered()).toEqual([
        'Use Default (GPT-4o)',
        'This server has no models yet',
      ]);
    });

    it.each(['', 'https://api.openai.com/v1', 'https://eu.api.openai.com/v1'])(
      "hold the built-in models when OpenAI's own can't be read (address %s)",
      async address => {
        mockProvidersService.getOpenaiCompatibleModels.mockReturnValue(
          refusal('OpenAI answered 401 Unauthorized.')
        );

        await loadWith({ AI_OPENAI_ENDPOINT: { value: address } });

        expect(textOf('[data-testid="ai-text-provider-problem"]')).toContain(
          'only those that Inkweld knows are offered. OpenAI answered 401 Unauthorized.'
        );
        expect(await offered()).toEqual([
          'Use Default (GPT-4o)',
          'GPT-4o OpenAI Compatible',
          'GPT-4o Mini OpenAI Compatible',
        ]);
      }
    );

    it('miss the models of one provider among those for image prompts', async () => {
      mockProvidersService.getOpenaiCompatibleModels.mockReturnValue(
        throwError(() => new HttpErrorResponse({ status: 0 }))
      );

      await loadWith({
        ...OWN,
        AI_TEXT_DEFAULT_PROVIDER: { value: 'anthropic' },
        AI_ANTHROPIC_API_KEY: { value: '********' },
        AI_TEXT_IMAGE_PROMPT_MODEL: { value: 'llama3.1:8b' },
      });

      expect(
        textOf('[data-testid="ai-text-provider-problem"]')
      ).toBeUndefined();
      expect(textOf('.setting-problem')).toContain(
        `no list of models from ${OWN_SERVER}. The request failed.`
      );
      expect(
        await offered('[data-testid="image-prompt-model-select"]')
      ).toEqual(['Use Default', 'llama3.1:8b', 'Claude 3.5 Sonnet Anthropic']);
    });

    it('are asked for only where there is a key', async () => {
      await loadWith({ AI_OPENAI_API_KEY: {} });

      expect(
        mockProvidersService.getOpenaiCompatibleModels
      ).not.toHaveBeenCalled();
      expect(mockProvidersService.getOpenRouterModels).not.toHaveBeenCalled();
      expect(
        await offered('[data-testid="image-prompt-model-select"]')
      ).toEqual(['Use Default', 'No Providers Configured']);
      expect(textOf('.empty-state-card')).toContain('No Providers Configured');
    });
  });

  describe('A choice that the server refuses', () => {
    it.each([
      ['.provider-select', 'openai', 'anthropic'],
      ['[data-testid="lint-model-select"]', 'gpt-4o', 'gpt-4o-mini'],
      ['[data-testid="image-prompt-model-select"]', '', 'gpt-4o'],
    ])('is taken back in the list %s', async (place, saved, refused) => {
      await loadWith({});
      mockConfigService.setConfig.mockRejectedValue(new Error('refused'));
      await offered(place);
      const select = matSelect(place);
      const option = select.options.find(({ value }) => value === refused);

      option?._selectViaInteraction();
      expect(select.value).toBe(refused);
      await fixture.whenStable();

      expect(mockConfigService.setConfig).toHaveBeenCalledTimes(1);
      expect(select.value).toBe(saved);
    });
  });

  describe('Image Prompt Settings', () => {
    it('should save image prompt model', async () => {
      await component.loadConfig();
      await flushPromises();

      await component.saveImagePromptModel('gpt-4o-mini');

      expect(mockConfigService.setConfig).toHaveBeenCalledWith(
        'AI_TEXT_IMAGE_PROMPT_MODEL',
        'gpt-4o-mini'
      );
      expect(component.imagePromptModel()).toBe('gpt-4o-mini');
    });

    it('should save image prompt template', async () => {
      await component.loadConfig();
      await flushPromises();

      component.imagePromptTemplate.set('Custom template');
      await component.saveImagePromptTemplate();

      expect(mockConfigService.setConfig).toHaveBeenCalledWith(
        'AI_TEXT_IMAGE_PROMPT_TEMPLATE',
        'Custom template'
      );
    });

    it('should handle error when saving image prompt model', async () => {
      await component.loadConfig();
      await flushPromises();

      mockConfigService.setConfig.mockRejectedValueOnce(new Error('fail'));

      await component.saveImagePromptModel('gpt-4o');

      expect(component.isSaving()).toBe(false);
    });

    it('should handle error when saving image prompt template', async () => {
      await component.loadConfig();
      await flushPromises();

      mockConfigService.setConfig.mockRejectedValueOnce(new Error('fail'));

      await component.saveImagePromptTemplate();

      expect(component.isSaving()).toBe(false);
    });
  });

  describe('Provider Settings', () => {
    it('should save openai provider enabled', async () => {
      await component.loadConfig();
      await flushPromises();

      await component.saveProviderEnabled('openai', false);

      expect(mockConfigService.setConfig).toHaveBeenCalledWith(
        'AI_TEXT_OPENAI_ENABLED',
        'false'
      );
      expect(component.openaiConfig().enabled).toBe(false);
    });

    it('should save openrouter provider enabled', async () => {
      await component.loadConfig();
      await flushPromises();

      await component.saveProviderEnabled('openrouter', true);

      expect(mockConfigService.setConfig).toHaveBeenCalledWith(
        'AI_TEXT_OPENROUTER_ENABLED',
        'true'
      );
      expect(component.openrouterConfig().enabled).toBe(true);
    });

    it('should save anthropic provider enabled', async () => {
      await component.loadConfig();
      await flushPromises();

      await component.saveProviderEnabled('anthropic', true);

      expect(mockConfigService.setConfig).toHaveBeenCalledWith(
        'AI_TEXT_ANTHROPIC_ENABLED',
        'true'
      );
      expect(component.anthropicConfig().enabled).toBe(true);
    });

    it('should handle error when saving provider enabled', async () => {
      await component.loadConfig();
      await flushPromises();

      mockConfigService.setConfig.mockRejectedValueOnce(new Error('fail'));

      await component.saveProviderEnabled('openai', true);

      expect(component.isSaving()).toBe(false);
    });
  });

  describe('Anthropic API Key Management', () => {
    it('should save anthropic API key', async () => {
      await component.loadConfig();
      await flushPromises();

      component.anthropicConfig.update(c => ({ ...c, apiKey: 'sk-test-key' }));
      await component.saveAnthropicApiKey();

      expect(mockConfigService.setConfig).toHaveBeenCalledWith(
        'AI_ANTHROPIC_API_KEY',
        'sk-test-key'
      );
      expect(component.anthropicConfig().apiKey).toBe('');
      expect(component.anthropicConfig().hasApiKey).toBe(true);
      expect(component.editingAnthropicKey()).toBe(false);
    });

    it('should update anthropic API key locally', async () => {
      await component.loadConfig();
      await flushPromises();

      component.updateAnthropicApiKey('new-key');

      expect(component.anthropicConfig().apiKey).toBe('new-key');
    });

    it('should clear anthropic API key', async () => {
      await component.loadConfig();
      await flushPromises();

      component.anthropicConfig.update(c => ({
        ...c,
        apiKey: 'some-key',
        hasApiKey: true,
      }));

      component.clearAnthropicApiKey();
      await flushPromises();

      expect(component.anthropicConfig().hasApiKey).toBe(false);
      expect(mockConfigService.setConfig).toHaveBeenCalledWith(
        'AI_ANTHROPIC_API_KEY',
        ''
      );
    });

    it('should handle error when saving anthropic API key', async () => {
      await component.loadConfig();
      await flushPromises();

      mockConfigService.setConfig.mockRejectedValueOnce(new Error('fail'));

      const open = vi.spyOn(component['snackBar'], 'open');
      await component.saveAnthropicApiKey();

      expect(open).toHaveBeenCalledWith(
        'Failed to save API key',
        'OK',
        expect.any(Object)
      );
      expect(component.isSaving()).toBe(false);
    });
  });

  describe('Unified Model Management', () => {
    it('should toggle unified model', async () => {
      await component.loadConfig();
      await flushPromises();

      component.toggleUnifiedModel('gpt-4o', false);

      const model = component
        .openaiModels()
        .find((m: { id: string }) => m.id === 'gpt-4o');
      expect(model?.enabled).toBe(false);
      expect(component.unifiedModelsModified()).toBe(true);
    });

    it('should handle non-existent model in toggleUnifiedModel', async () => {
      await component.loadConfig();
      await flushPromises();

      // Should not throw when model doesn't exist
      component.toggleUnifiedModel('non-existent-model', false);

      expect(component.unifiedModelsModified()).toBe(false);
    });

    it('should save all modified unified models', async () => {
      await component.loadConfig();
      await flushPromises();

      // Modify models across providers
      component.toggleModelEnabled('openai', 'gpt-4o', false);
      component.openaiModelsModified.set(true);

      await component.saveUnifiedModels();

      expect(mockConfigService.setConfig).toHaveBeenCalledWith(
        'AI_TEXT_OPENAI_MODELS',
        expect.any(String)
      );
      expect(component.unifiedModelsModified()).toBe(false);
    });

    it('should handle error when saving unified models', async () => {
      await component.loadConfig();
      await flushPromises();

      component.openaiModelsModified.set(true);
      mockConfigService.setConfig.mockRejectedValueOnce(new Error('fail'));

      await component.saveUnifiedModels();

      expect(component.isSaving()).toBe(false);
    });
  });

  describe('Reset Models', () => {
    it('should reset openai models to defaults', async () => {
      await component.loadConfig();
      await flushPromises();

      // First modify the models
      component.toggleModelEnabled('openai', 'gpt-4o', false);

      // Then reset
      component.resetModels('openai');

      const model = component
        .openaiModels()
        .find((m: { id: string }) => m.id === 'gpt-4o');
      expect(model?.enabled).toBe(true);
      expect(component.openaiModelsModified()).toBe(true);
    });

    it('should reset openrouter models to defaults', async () => {
      await component.loadConfig();
      await flushPromises();

      component.resetModels('openrouter');

      expect(component.openrouterModelsModified()).toBe(true);
    });

    it('should reset anthropic models to defaults', async () => {
      await component.loadConfig();
      await flushPromises();

      component.resetModels('anthropic');

      expect(component.anthropicModelsModified()).toBe(true);
    });
  });

  describe('Save Models for Different Providers', () => {
    it('should save openrouter models', async () => {
      await component.loadConfig();
      await flushPromises();

      component.toggleModelEnabled(
        'openrouter',
        'anthropic/claude-3.5-sonnet',
        false
      );
      await component.saveModels('openrouter');

      expect(mockConfigService.setConfig).toHaveBeenCalledWith(
        'AI_TEXT_OPENROUTER_MODELS',
        expect.any(String)
      );
      expect(component.openrouterModelsModified()).toBe(false);
    });

    it('should save anthropic models', async () => {
      await component.loadConfig();
      await flushPromises();

      component.toggleModelEnabled(
        'anthropic',
        'claude-3-5-sonnet-20241022',
        false
      );
      await component.saveModels('anthropic');

      expect(mockConfigService.setConfig).toHaveBeenCalledWith(
        'AI_TEXT_ANTHROPIC_MODELS',
        expect.any(String)
      );
      expect(component.anthropicModelsModified()).toBe(false);
    });

    it('should handle error when saving models', async () => {
      await component.loadConfig();
      await flushPromises();

      mockConfigService.setConfig.mockRejectedValueOnce(new Error('fail'));

      await component.saveModels('openai');

      expect(component.isSaving()).toBe(false);
    });
  });

  describe('Toggle Model Enabled for Different Providers', () => {
    it('should toggle openrouter model enabled', async () => {
      await component.loadConfig();
      await flushPromises();

      component.toggleModelEnabled(
        'openrouter',
        'anthropic/claude-3.5-sonnet',
        false
      );

      const model = component
        .openrouterModels()
        .find((m: { id: string }) => m.id === 'anthropic/claude-3.5-sonnet');
      expect(model?.enabled).toBe(false);
      expect(component.openrouterModelsModified()).toBe(true);
    });

    it('should toggle anthropic model enabled', async () => {
      await component.loadConfig();
      await flushPromises();

      component.toggleModelEnabled(
        'anthropic',
        'claude-3-5-sonnet-20241022',
        false
      );

      const model = component
        .anthropicModels()
        .find((m: { id: string }) => m.id === 'claude-3-5-sonnet-20241022');
      expect(model?.enabled).toBe(false);
      expect(component.anthropicModelsModified()).toBe(true);
    });
  });

  describe('Global Settings Error Handling', () => {
    it('should handle error when saving global enabled', async () => {
      await component.loadConfig();
      await flushPromises();

      mockConfigService.setConfig.mockRejectedValueOnce(new Error('fail'));

      await component.saveGlobalEnabled(false);

      expect(component.isSaving()).toBe(false);
    });

    it('should handle error when saving default provider', async () => {
      await component.loadConfig();
      await flushPromises();

      mockConfigService.setConfig.mockRejectedValueOnce(new Error('fail'));

      await component.saveDefaultProvider('anthropic');

      expect(component.isSaving()).toBe(false);
    });

    it('should handle error when saving lint model', async () => {
      await component.loadConfig();
      await flushPromises();

      mockConfigService.setConfig.mockRejectedValueOnce(new Error('fail'));

      await component.saveLintModel('gpt-4o');

      expect(component.isSaving()).toBe(false);
    });

    it('should handle error when saving lint prompt', async () => {
      await component.loadConfig();
      await flushPromises();

      mockConfigService.setConfig.mockRejectedValueOnce(new Error('fail'));

      await component.saveLintPrompt();

      expect(component.isSaving()).toBe(false);
    });
  });

  describe('Cost Tier Edge Cases', () => {
    it('should return empty string for invalid cost tier', () => {
      expect(component.getCostTierLabel(0)).toBe('');
      expect(component.getCostTierLabel(10)).toBe('');
    });
  });
});
