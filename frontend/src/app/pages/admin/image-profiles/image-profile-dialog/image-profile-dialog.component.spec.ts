import { HttpErrorResponse } from '@angular/common/http';
import { provideZonelessChangeDetection } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import {
  MAT_DIALOG_DATA,
  MatDialogModule,
  MatDialogRef,
} from '@angular/material/dialog';
import { detectMapping } from '@utils/comfy-workflow';
import {
  type AdminImageModelProfile,
  AdminImageModelProfileProvider,
  AdminImageProfilesService,
  type AdminListImageProviders200ResponseInner,
  AIImageGenerationService,
  AIProvidersService,
  CreateImageModelProfileRequestProvider,
  type FalaiModelMetadata,
  FalaiModelMetadataSizeMode,
  FalaiModelMetadataStatus,
  type ImageModelInfo,
  ImageProviderType,
} from 'api-client';
import { NEVER, type Observable, of, Subject, throwError } from 'rxjs';
import { vi } from 'vitest';

import { IMAGE_EDIT_WORKFLOW } from '../../../../../testing/comfy-workflows';
import { translocoTestProvider } from '../../../../../testing/transloco-test-provider';
import {
  ImageProfileDialogComponent,
  type ImageProfileDialogData,
} from './image-profile-dialog.component';

describe('ImageProfileDialogComponent', () => {
  let component: ImageProfileDialogComponent;
  let fixture: ComponentFixture<ImageProfileDialogComponent>;
  let mockDialogRef: { close: ReturnType<typeof vi.fn> };
  let mockAiImageService: {
    getDefaultTextToImageModels: ReturnType<typeof vi.fn>;
  };
  let mockAiProvidersService: {
    getOpenaiImageModels: ReturnType<typeof vi.fn>;
    getOpenRouterImageModels: ReturnType<typeof vi.fn>;
    getFalaiModels: ReturnType<typeof vi.fn>;
    getWorkersAiImageModels: ReturnType<typeof vi.fn>;
    getStableDiffusionModels: ReturnType<typeof vi.fn>;
    getFalaiModelMetadata: ReturnType<typeof vi.fn>;
  };

  const mockProviders: AdminListImageProviders200ResponseInner[] = [
    { id: 'openai', name: 'OpenAI' },
    { id: 'openrouter', name: 'OpenRouter' },
    { id: 'falai', name: 'Fal.ai' },
    { id: 'stable-diffusion', name: 'Stable Diffusion' },
    { id: 'comfyui', name: 'ComfyUI' },
  ];

  const mockModels: ImageModelInfo[] = [
    {
      id: 'black-forest-labs/flux-pro',
      name: 'FLUX Pro',
      provider: ImageProviderType.Openrouter,
      supportedSizes: ['1024x1024', '1024x768'],
      supportsQuality: false,
      supportsStyle: false,
      maxImages: 1,
    },
    {
      id: 'black-forest-labs/flux-schnell',
      name: 'FLUX Schnell',
      provider: ImageProviderType.Openrouter,
      supportedSizes: ['1024x1024'],
      supportsQuality: false,
      supportsStyle: false,
      maxImages: 1,
    },
    {
      id: 'stability-ai/sdxl',
      name: 'Stable Diffusion XL',
      provider: ImageProviderType.Openrouter,
      supportedSizes: ['1024x1024'],
      supportsQuality: false,
      supportsStyle: false,
      maxImages: 1,
    },
  ];

  const openAiModel = (id: string, name: string): ImageModelInfo => ({
    id,
    name,
    provider: ImageProviderType.Openai,
    description: `${name} by name`,
    supportedSizes: ['1024x1024'],
    supportsQuality: true,
    supportsStyle: false,
    maxImages: 10,
  });
  /** What the server knows by name. */
  const OPENAI_MODELS = [
    openAiModel('gpt-image-2.6-flare', 'GPT Image 2.6 Flare'),
    openAiModel('gpt-image-2.6-sunburst', 'GPT Image 2.6 Sunburst'),
  ];
  /** What OpenAI answers when it is asked for its models. */
  const listedModels = (...ids: string[]) =>
    of({ models: ids.map(id => ({ id, name: id })), cached: false });

  const createComponent = async (
    data: ImageProfileDialogData,
    modelMetadata: Observable<Partial<FalaiModelMetadata>> = NEVER
  ) => {
    mockDialogRef = { close: vi.fn() };
    mockAiImageService = {
      getDefaultTextToImageModels: vi.fn().mockReturnValue(
        of({
          providers: { openai: { name: 'OpenAI', models: OPENAI_MODELS } },
        })
      ),
    };
    // Mock the new dynamic model fetching service
    const mockImageModels = mockModels.map(m => ({
      id: m.id,
      name: m.name,
      description: m.description,
      provider: m.provider,
    }));
    mockAiProvidersService = {
      getOpenaiImageModels: vi
        .fn()
        .mockReturnValue(listedModels('gpt-image-2', 'gpt-image-2.6-flare')),
      getOpenRouterImageModels: vi
        .fn()
        .mockReturnValue(of({ models: mockImageModels, cached: false })),
      getFalaiModels: vi
        .fn()
        .mockReturnValue(of({ models: mockImageModels, cached: false })),
      getWorkersAiImageModels: vi
        .fn()
        .mockReturnValue(of({ models: mockImageModels, cached: false })),
      getStableDiffusionModels: vi
        .fn()
        .mockReturnValue(listedModels('dreamshaper_8', 'sd_xl_base_1.0')),
      getFalaiModelMetadata: vi.fn().mockReturnValue(modelMetadata),
    };

    await TestBed.configureTestingModule({
      imports: [
        translocoTestProvider(),
        ImageProfileDialogComponent,
        MatDialogModule,
      ],
      providers: [
        provideZonelessChangeDetection(),
        { provide: MAT_DIALOG_DATA, useValue: data },
        { provide: MatDialogRef, useValue: mockDialogRef },
        { provide: AIImageGenerationService, useValue: mockAiImageService },
        { provide: AIProvidersService, useValue: mockAiProvidersService },
        {
          provide: AdminImageProfilesService,
          useValue: {
            adminInspectComfyUiWorkflow: () =>
              of({ choices: [], unknownNodes: [] }),
          },
        },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(ImageProfileDialogComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  };

  describe('create mode', () => {
    beforeEach(async () => {
      await createComponent({
        mode: 'create',
        providers: mockProviders,
      });
    });

    it('should be in create mode', () => {
      expect(component.isEditMode).toBe(false);
    });

    it('should require name and provider', () => {
      expect(component.form().valid()).toBe(false);

      component.form.name().value.set('Test Profile');
      component.form.provider().value.set('openai');
      component.form.modelId().value.set('gpt-image-2.6-flare');

      expect(component.form().valid()).toBe(true);
    });

    it('should submit form with values', () => {
      component.model.set({
        name: 'Test Profile',
        description: 'A test profile',
        provider: 'openai',
        modelId: 'gpt-image-2.6-flare',
        enabled: true,
        supportsImageInput: false,
        supportsCustomResolutions: false,
        usesAspectRatioOnly: false,
        supportedSizes: [],
        defaultSizeRow: component.noDefaultSize,
        unlistedDefaultSize: null,
        sortOrder: 0,
        modelConfigJson: '',
      });

      component.onSubmit();

      expect(mockDialogRef.close).toHaveBeenCalledWith({
        name: 'Test Profile',
        description: 'A test profile',
        provider: CreateImageModelProfileRequestProvider.Openai,
        modelId: 'gpt-image-2.6-flare',
        enabled: true,
        supportsImageInput: false,
        supportsCustomResolutions: false,
        supportedSizes: undefined,
        defaultSize: undefined,
        sortOrder: 0,
        modelConfig: undefined,
        usesAspectRatioOnly: false,
      });
    });

    it.each(['{"quality": }', '[1]', '"hd"', 'null'])(
      'refuses the model options %s and shows why',
      json => {
        component.form.name().value.set('Test Profile');
        component.form.provider().value.set('openai');
        component.form.modelId().value.set('gpt-image-2.6-flare');
        component.toggleModelConfig();
        component.form.modelConfigJson().value.set(json);

        // Folding the field away would hide why Save is disabled
        component.toggleModelConfig();
        component.onSubmit();
        fixture.detectChanges();

        expect(mockDialogRef.close).not.toHaveBeenCalled();
        expect(
          (fixture.nativeElement as HTMLElement).querySelector(
            '[data-testid="model-config-error"]'
          )?.textContent
        ).toContain('JSON object');
      }
    );

    it('should cancel dialog', () => {
      component.onCancel();
      expect(mockDialogRef.close).toHaveBeenCalledWith();
    });
  });

  describe('edit mode', () => {
    const existingProfile: AdminImageModelProfile = {
      id: 'profile-1',
      name: 'GPT Image 1 High Quality',
      description: 'High-quality images',
      provider: AdminImageModelProfileProvider.Openai,
      modelId: 'gpt-image-1',
      enabled: true,
      supportsImageInput: false,
      supportsNegativePrompt: false,
      supportsCustomResolutions: false,
      supportedSizes: ['1024x1024', '1792x1024'],
      defaultSize: '1024x1024',
      sortOrder: 5,
      modelConfig: { quality: 'hd' },
      createdAt: '2024-01-01T00:00:00Z',
      updatedAt: '2024-01-01T00:00:00Z',
      usesAspectRatioOnly: false,
      creditCost: 1,
    };

    beforeEach(async () => {
      await createComponent({
        mode: 'edit',
        profile: existingProfile,
        providers: mockProviders,
      });
    });

    it('keeps the size "auto" of an OpenAI profile', async () => {
      TestBed.resetTestingModule();
      await createComponent({
        mode: 'edit',
        profile: {
          ...existingProfile,
          supportedSizes: ['1024x1024', 'auto'],
          defaultSize: 'auto',
        },
        providers: mockProviders,
      });
      component.onSubmit();
      expect(mockDialogRef.close).toHaveBeenCalledWith(
        expect.objectContaining({
          supportedSizes: ['1024x1024', 'auto'],
          defaultSize: 'auto',
        })
      );
    });

    it('should be in edit mode', () => {
      expect(component.isEditMode).toBe(true);
    });

    it('should populate form with existing values', () => {
      expect(component.model().name).toBe('GPT Image 1 High Quality');
      expect(component.model().description).toBe('High-quality images');
      expect(component.model().provider).toBe('openai');
      expect(component.model().modelId).toBe('gpt-image-1');
      expect(component.model().enabled).toBe(true);
      expect(component.model().sortOrder).toBe(5);
    });

    it('should populate sizes array', () => {
      expect(component.sizesArray).toHaveLength(2);
      expect(component.sizesArray[0]).toBe('1024x1024');
      expect(component.sizesArray[1]).toBe('1792x1024');
    });

    it('should show model config when profile has config', () => {
      expect(component.showModelConfig()).toBe(true);
    });

    it('clears the fields that were emptied', () => {
      component.model.update(model => ({
        ...model,
        description: ' ',
        supportedSizes: [],
        modelConfigJson: '',
      }));

      component.onSubmit();

      expect(mockDialogRef.close).toHaveBeenCalledWith(
        expect.objectContaining({
          description: null,
          supportedSizes: null,
          defaultSize: null,
          modelConfig: null,
        })
      );
    });
  });

  it.each(['openai', 'openrouter', 'falai', 'stable-diffusion', 'workersai'])(
    'should let an administrator say whether a model of %s takes images',
    async provider => {
      await createComponent({ mode: 'create', providers: mockProviders });
      component.form.provider().value.set(provider);
      component.onProviderChange();
      fixture.detectChanges();
      const before = component.model().supportsImageInput;

      (fixture.nativeElement as HTMLElement)
        .querySelector<HTMLButtonElement>(
          '[data-testid="profile-image-input-toggle"] button'
        )
        ?.click();

      expect(component.model().supportsImageInput).toBe(!before);
    }
  );

  describe('sizes management', () => {
    beforeEach(async () => {
      await createComponent({
        mode: 'create',
        providers: mockProviders,
      });
    });

    it('should add size', () => {
      expect(component.sizesArray).toHaveLength(0);
      component.addSize();
      expect(component.sizesArray).toHaveLength(1);
    });

    it('should remove size', () => {
      component.addSize();
      component.addSize();
      expect(component.sizesArray).toHaveLength(2);

      component.removeSize(0);
      expect(component.sizesArray).toHaveLength(1);
    });
  });

  describe('model config toggle', () => {
    beforeEach(async () => {
      await createComponent({
        mode: 'create',
        providers: mockProviders,
      });
    });

    it('should toggle model config visibility', () => {
      expect(component.showModelConfig()).toBe(false);
      component.toggleModelConfig();
      expect(component.showModelConfig()).toBe(true);
      component.toggleModelConfig();
      expect(component.showModelConfig()).toBe(false);
    });
  });

  describe('model browsing', () => {
    beforeEach(async () => {
      await createComponent({
        mode: 'create',
        providers: mockProviders,
      });
    });

    it('should not allow browsing before a provider is chosen', () => {
      expect(component.canBrowseModels()).toBe(false);
    });

    it.each(['openai', 'openrouter', 'falai', 'workersai', 'stable-diffusion'])(
      'should allow browsing for %s',
      provider => {
        component.form.provider().value.set(provider);
        expect(component.canBrowseModels()).toBe(true);
      }
    );

    it('should load models when provider is browsable', async () => {
      component.form.provider().value.set('openrouter');
      await component.loadModelsForProvider();

      expect(
        mockAiProvidersService.getOpenRouterImageModels
      ).toHaveBeenCalled();
      expect(component.availableModels()).toHaveLength(3);
    });

    it('should not load models before a provider is chosen', async () => {
      await component.loadModelsForProvider();

      expect(
        mockAiProvidersService.getOpenRouterImageModels
      ).not.toHaveBeenCalled();
      expect(mockAiProvidersService.getFalaiModels).not.toHaveBeenCalled();
      expect(component.availableModels()).toHaveLength(0);
    });

    it('should handle model loading error gracefully', async () => {
      mockAiProvidersService.getOpenRouterImageModels.mockReturnValue(
        throwError(() => new Error('API Error'))
      );
      component.form.provider().value.set('openrouter');
      await component.loadModelsForProvider();

      expect(component.availableModels()).toHaveLength(0);
      expect(component.isLoadingModels()).toBe(false);
    });

    it('should filter models by search term', async () => {
      component.form.provider().value.set('openrouter');
      await component.loadModelsForProvider();

      component.modelSearchTerm.set('flux');
      const filtered = component.filteredModels();

      expect(filtered).toHaveLength(2);
      expect(filtered[0].name).toBe('FLUX Pro');
      expect(filtered[1].name).toBe('FLUX Schnell');
    });

    it('should filter models by ID', async () => {
      component.form.provider().value.set('openrouter');
      await component.loadModelsForProvider();

      component.modelSearchTerm.set('stability');
      const filtered = component.filteredModels();

      expect(filtered).toHaveLength(1);
      expect(filtered[0].id).toBe('stability-ai/sdxl');
    });

    it('should select a model and keep the sizes of its provider', async () => {
      component.form.provider().value.set('openrouter');
      component.onProviderChange();
      const sizes = component.sizesArray;
      await component.loadModelsForProvider();

      component.selectModel('black-forest-labs/flux-pro');

      expect(component.model().modelId).toBe('black-forest-labs/flux-pro');
      expect(component.sizesArray).toEqual(sizes);
      expect(sizes).toContain('16:9');
    });

    it('should call loadModelsForProvider on provider change for browsable providers', () => {
      // Set provider to openrouter (a browsable provider)
      component.form.provider().value.set('openrouter');
      const loadSpy = vi.spyOn(component, 'loadModelsForProvider');
      component.onProviderChange();
      expect(loadSpy).toHaveBeenCalled();
    });

    it('should not call loadModelsForProvider immediately for Fal.ai (waits for category)', () => {
      component.form.provider().value.set('falai');
      const loadSpy = vi.spyOn(component, 'loadModelsForProvider');
      component.onProviderChange();
      expect(loadSpy).not.toHaveBeenCalled();
    });

    it('should keep filtering by text typed while the list was loading', async () => {
      const response = new Subject<{ models: unknown[]; cached: boolean }>();
      mockAiProvidersService.getOpenRouterImageModels.mockReturnValue(response);
      component.form.provider().value.set('openrouter');
      const loading = component.loadModelsForProvider();

      component.onModelSearchInput({
        target: { value: 'stability' },
      } as unknown as Event);
      response.next({ models: mockModels, cached: false });
      response.complete();
      await loading;

      expect(component.filteredModels().map(m => m.id)).toEqual([
        'stability-ai/sdxl',
      ]);
    });

    it('should list every model in provider order when nothing is typed', async () => {
      const many = Array.from({ length: 120 }, (_, i) => ({
        id: `vendor/model-${i}`,
        name: `Model ${120 - i}`,
      }));
      mockAiProvidersService.getOpenRouterImageModels.mockReturnValue(
        of({ models: many, cached: false })
      );
      component.form.provider().value.set('openrouter');
      await component.loadModelsForProvider();

      const listed = component.filteredModels();
      expect(listed).toHaveLength(120);
      expect(listed[0].id).toBe('vendor/model-0');
    });

    it('should load the model list only once on focus', async () => {
      component.form.provider().value.set('openrouter');
      component.ensureModelsLoaded();
      await vi.waitFor(() => {
        expect(component.availableModels()).toHaveLength(3);
      });
      component.ensureModelsLoaded();

      expect(
        mockAiProvidersService.getOpenRouterImageModels
      ).toHaveBeenCalledTimes(1);
    });

    it('should name the profile after the selected model when the name is empty', async () => {
      component.form.provider().value.set('openrouter');
      await component.loadModelsForProvider();
      component.selectModel('black-forest-labs/flux-schnell');
      expect(component.model().name).toBe('FLUX Schnell');
    });

    it('should keep a name the admin already entered', async () => {
      component.form.provider().value.set('openrouter');
      component.form.name().value.set('Covers');
      await component.loadModelsForProvider();
      component.selectModel('black-forest-labs/flux-schnell');
      expect(component.model().name).toBe('Covers');
    });

    it('should drop a list that comes after another provider was chosen', async () => {
      const slow = new Subject<{ models: unknown[]; cached: boolean }>();
      mockAiProvidersService.getOpenRouterImageModels.mockReturnValue(slow);
      component.form.provider().value.set('openrouter');
      const loading = component.loadModelsForProvider();

      component.form.provider().value.set('falai');
      component.onProviderChange();
      expect(component.isLoadingModels()).toBe(false);
      slow.next({ models: mockModels, cached: false });
      slow.complete();
      await loading;

      expect(component.availableModels()).toEqual([]);
    });
  });

  describe('a list that is missing', () => {
    const OLLAMA = 'http://192.168.1.20:11434/v1';
    const WEBUI = 'http://192.168.1.20:7860';
    const answered = (error: string) =>
      throwError(
        () => new HttpErrorResponse({ status: 502, error: { error } })
      );

    const choose = async (provider: string) => {
      component.form.provider().value.set(provider);
      component.onProviderChange();
      if (provider === 'falai')
        component.onFalaiCategoryChange('image-to-image');
      await loaded();
    };
    const loaded = () =>
      vi.waitFor(
        () => {
          expect(component.isLoadingModels()).toBe(false);
          fixture.detectChanges();
        },
        { interval: 1 }
      );
    const offered = () => component.availableModels().map(({ id }) => id);
    const problem = () =>
      (fixture.nativeElement as HTMLElement).querySelector(
        '[data-testid="profile-list-problem"] span'
      )?.textContent;

    beforeEach(async () => {
      vi.spyOn(console, 'error').mockImplementation(() => undefined);
      await createComponent({
        mode: 'create',
        providers: mockProviders,
        ownServers: { openai: '', 'stable-diffusion': WEBUI },
      });
    });

    it.each([
      ['openrouter', 'getOpenRouterImageModels', []],
      ['falai', 'getFalaiModels', []],
      ['workersai', 'getWorkersAiImageModels', []],
      // Its models are known by name
      ['openai', 'getOpenaiImageModels', OPENAI_MODELS.map(({ id }) => id)],
    ] as const)('should say why for %s', async (provider, list, ids) => {
      mockAiProvidersService[list].mockReturnValue(
        answered('It answered 401 Unauthorized.')
      );
      await choose(provider);

      expect(problem()).toBe(
        "The list of models couldn't be loaded, but you can type the ID of one. It answered 401 Unauthorized."
      );
      expect(offered()).toEqual(ids);
    });

    it('should do without a reason when nothing came back', async () => {
      mockAiProvidersService.getOpenRouterImageModels.mockReturnValue(
        throwError(() => new HttpErrorResponse({ status: 0 }))
      );
      await choose('openrouter');
      expect(problem()).toContain('The request failed.');
    });

    it("should name the WebUI's address, and leave the choice to the WebUI", async () => {
      mockAiProvidersService.getStableDiffusionModels.mockReturnValue(
        answered('Stable Diffusion answered 404 Not Found.')
      );
      await choose('stable-diffusion');

      expect(problem()).toContain(
        `There is no list of models from ${WEBUI}. Stable Diffusion answered 404 Not Found.`
      );
      expect(problem()).toContain('was started with --api');
      expect(offered()).toEqual(['sd-default']);
    });

    it('should ask again when somebody comes back to the field', async () => {
      mockAiProvidersService.getStableDiffusionModels.mockReturnValueOnce(
        answered("Stable Diffusion can't be reached.")
      );
      await choose('stable-diffusion');

      component.ensureModelsLoaded();
      await loaded();
      component.ensureModelsLoaded();

      expect(problem()).toBeUndefined();
      expect(offered()).toHaveLength(3);
      expect(
        mockAiProvidersService.getStableDiffusionModels
      ).toHaveBeenCalledTimes(2);
    });

    it('should be forgotten with the provider', async () => {
      mockAiProvidersService.getOpenRouterImageModels.mockReturnValue(
        answered('OpenRouter answered 401 Unauthorized.')
      );
      await choose('openrouter');
      await choose('stable-diffusion');
      expect(problem()).toBeUndefined();
    });

    describe("of a server of one's own", () => {
      beforeEach(() => {
        component.data.ownServers = { openai: OLLAMA };
      });

      it("should not offer OpenAI's models in its place", async () => {
        mockAiProvidersService.getOpenaiImageModels.mockReturnValue(
          answered('The server answered 404 Not Found.')
        );
        await choose('openai');

        expect(problem()).toContain(
          `There is no list of models from ${OLLAMA}. The server answered 404 Not Found.`
        );
        expect(problem()).toContain('The address usually ends with /v1.');
        expect(offered()).toEqual([]);
      });

      it('should be no problem when it only has none', async () => {
        mockAiProvidersService.getOpenaiImageModels.mockReturnValue(
          listedModels()
        );
        await choose('openai');

        expect(problem()).toBeUndefined();
        expect(offered()).toEqual([]);
      });
    });
  });

  describe('models of the Stable Diffusion WebUI', () => {
    beforeEach(async () => {
      await createComponent({ mode: 'create', providers: mockProviders });
      component.form.provider().value.set('stable-diffusion');
      await component.loadModelsForProvider();
    });

    it('should come after the one that is set there', () => {
      expect(component.availableModels()).toEqual([
        {
          id: 'sd-default',
          name: 'Stable Diffusion',
          description: 'The model that is set in your WebUI',
        },
        { id: 'dreamshaper_8', name: 'dreamshaper_8' },
        { id: 'sd_xl_base_1.0', name: 'sd_xl_base_1.0' },
      ]);
    });

    it.each([true, false])(
      'should leave it to the administrator whether they take images: %s',
      supportsImageInput => {
        component.form.supportsImageInput().value.set(supportsImageInput);
        component.selectModel('dreamshaper_8');

        expect(component.model()).toMatchObject({
          name: 'dreamshaper_8',
          modelId: 'dreamshaper_8',
          supportsImageInput,
        });
      }
    );
  });

  describe('models of OpenAI', () => {
    const offered = () => component.availableModels().map(({ id }) => id);

    beforeEach(async () => {
      await createComponent({ mode: 'create', providers: mockProviders });
      component.form.provider().value.set('openai');
    });

    it('should offer the picture models that OpenAI lists now, named ones first', async () => {
      await component.loadModelsForProvider();

      // Without the named one that isn't listed
      expect(component.availableModels()).toEqual([
        {
          id: 'gpt-image-2.6-flare',
          name: 'GPT Image 2.6 Flare',
          description: 'GPT Image 2.6 Flare by name',
          supportsImageInput: true,
        },
        { id: 'gpt-image-2', name: 'gpt-image-2', supportsImageInput: true },
      ]);
    });

    it('should take over what Open WebUI says about its models', async () => {
      const laptop = {
        id: 'laptop:flux-dev',
        name: 'flux-dev',
        description: 'The laptop',
        supportsImageInput: false,
      };
      mockAiProvidersService.getOpenaiImageModels.mockReturnValue(
        of({ models: [{ ...laptop, provider: 'openai' }], cached: false })
      );
      component.onProviderChange();
      await component.loadModelsForProvider();
      expect(component.availableModels()).toEqual([laptop]);

      component.selectModel(laptop.id);
      expect(component.model()).toMatchObject({
        name: 'flux-dev',
        modelId: laptop.id,
        supportsImageInput: false,
      });
    });

    it.each([
      ['refuses to list its models', throwError(() => new Error('403'))],
      ['lists none', listedModels()],
    ])(
      'should offer the named models when the server %s',
      async (_, answer) => {
        vi.spyOn(console, 'error').mockImplementation(() => undefined);
        mockAiProvidersService.getOpenaiImageModels.mockReturnValue(answer);
        await component.loadModelsForProvider();
        expect(offered()).toEqual(OPENAI_MODELS.map(({ id }) => id));
      }
    );

    it('should fill in the sizes and ask for the list when OpenAI is chosen', async () => {
      component.onProviderChange();

      expect(component.model()).toMatchObject({
        supportedSizes: ['1024x1024', '1024x1536', '1536x1024', 'auto'],
        defaultSizeRow: 0,
        supportsImageInput: true,
      });
      await vi.waitFor(() => expect(offered()).toHaveLength(2), {
        interval: 1,
      });
    });

    it('should save an ID that is typed', () => {
      component.onProviderChange();
      component.form.name().value.set('Newest');
      component.form.modelId().value.set(' gpt-image-9 ');
      component.onSubmit();

      expect(mockDialogRef.close).toHaveBeenCalledWith(
        expect.objectContaining({
          modelId: 'gpt-image-9',
          defaultSize: '1024x1024',
        })
      );
    });
  });

  describe('sizes of a stored profile', () => {
    const profile: AdminImageModelProfile = {
      id: 'profile-2',
      name: 'Covers',
      description: null,
      provider: AdminImageModelProfileProvider.Falai,
      modelId: 'vendor/covers',
      enabled: true,
      supportsImageInput: true,
      supportsNegativePrompt: false,
      supportsCustomResolutions: true,
      supportedSizes: ['1024x1024', '1024x1536', '1536x1024'],
      defaultSize: '1024x1536',
      sortOrder: 0,
      modelConfig: null,
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
      usesAspectRatioOnly: false,
      creditCost: 1,
    };
    const edit = (
      changes: Partial<AdminImageModelProfile> = {},
      modelMetadata?: Observable<Partial<FalaiModelMetadata>>
    ) =>
      createComponent(
        {
          mode: 'edit',
          profile: { ...profile, ...changes },
          providers: mockProviders,
        },
        modelMetadata
      );
    const setSize = (row: number, size: string) =>
      component.model.update(m => ({
        ...m,
        supportedSizes: m.supportedSizes.map((old, i) =>
          i === row ? size : old
        ),
      }));
    const saved = () => {
      component.onSubmit();
      return mockDialogRef.close.mock.calls[0]?.[0] as
        Partial<AdminImageModelProfile> | undefined;
    };

    it('should show the model and its type', async () => {
      await edit();
      expect(component.selectedFalaiCategory()).toBe('image-to-image');
      const input = (
        fixture.nativeElement as HTMLElement
      ).querySelector<HTMLInputElement>('[data-testid="profile-model-input"]');
      expect(input?.value).toBe('vendor/covers');
    });

    it('should show the type of a model that makes images from a text and takes others along', async () => {
      const metadata = new Subject<{ category: string }>();
      await edit({}, metadata);
      expect(component.selectedFalaiCategory()).toBe('image-to-image');

      metadata.next({ category: 'text-to-image' });
      metadata.complete();
      await fixture.whenStable();

      expect(component.selectedFalaiCategory()).toBe('text-to-image');
      expect(saved()).toMatchObject({ supportsImageInput: true });
    });

    it('should keep a type that was chosen while the model was looked up', async () => {
      const metadata = new Subject<{ category: string }>();
      await edit({}, metadata);

      component.onFalaiCategoryChange('image-to-image');
      metadata.next({ category: 'text-to-image' });
      metadata.complete();
      await fixture.whenStable();

      expect(component.selectedFalaiCategory()).toBe('image-to-image');
    });

    it('should save an unchanged profile as it was', async () => {
      await edit();
      expect(saved()).toMatchObject({
        supportedSizes: profile.supportedSizes,
        defaultSize: '1024x1536',
      });
    });

    it('should keep the default when its size is corrected', async () => {
      await edit();
      setSize(1, '1024x1600');
      expect(saved()).toMatchObject({
        supportedSizes: ['1024x1024', '1024x1600', '1536x1024'],
        defaultSize: '1024x1600',
      });
    });

    it.each([
      ['another size', 0, '1024x1536'],
      ['the default itself', 1, '1024x1024'],
    ])(
      'should still have a default after %s is removed',
      async (_, row, size) => {
        await edit();
        component.removeSize(row);
        expect(saved()?.defaultSize).toBe(size);
      }
    );

    it('should save no default when none is wanted', async () => {
      await edit();
      component.form.defaultSizeRow().value.set(component.noDefaultSize);
      expect(saved()?.defaultSize).toBeNull();
    });

    it('should keep a default that has no list', async () => {
      await edit({ supportedSizes: null });
      expect(saved()).toMatchObject({
        supportedSizes: null,
        defaultSize: '1024x1536',
      });
    });

    it.each([
      ['1024 x 1536', '1024x1536'],
      ['1024×1536', '1024x1536'],
      ['1024X1536', '1024x1536'],
      [' 16:9 ', '16:9'],
      ['16:9@2K', '16:9@2K'],
      ['auto', 'auto'],
    ])('should save the size "%s" as %s', async (typed, size) => {
      await edit();
      setSize(1, typed);
      expect(saved()).toMatchObject({
        supportedSizes: ['1024x1024', size, '1536x1024'],
        defaultSize: size,
      });
    });

    it.each(['1024', 'large', '1024x', '16:9@', '1024x1024x1024'])(
      'should not save the size "%s"',
      async size => {
        await edit();
        setSize(1, size);
        expect(saved()).toBeUndefined();
      }
    );

    it('should say at once which stored size cannot be used', async () => {
      await edit({ supportedSizes: ['1024x1024', 'square'] });
      fixture.detectChanges();
      const rows = (fixture.nativeElement as HTMLElement).querySelectorAll(
        '.size-row'
      );
      expect(rows[0].querySelector('mat-error')).toBeNull();
      expect(rows[1].querySelector('mat-error')?.textContent).toContain(
        '1024x1024, 16:9 or auto'
      );
    });
  });

  describe('Fal.ai model metadata', () => {
    const chooseModel = (id: string, name: string) => {
      component.availableModels.set([{ id, name, supportsImageInput: false }]);
      component.selectModel(id);
    };

    const metadata = (
      overrides: Partial<FalaiModelMetadata>
    ): FalaiModelMetadata => ({
      id: 'google/nano-banana-2.1',
      name: 'Nano Banana 2.1',
      description: '',
      category: 'text-to-image',
      status: FalaiModelMetadataStatus.Active,
      supportsImageInput: false,
      supportsCustomResolutions: false,
      supportedSizes: ['16:9@1K', '16:9@2K', '1:1@1K', '1:1@2K'],
      supportedAspectRatios: ['16:9', '1:1'],
      supportedResolutions: ['1K', '2K'],
      sizeMode: FalaiModelMetadataSizeMode.AspectRatio,
      usesAspectRatioOnly: true,
      defaultSize: '1:1@1K',
      ...overrides,
    });

    beforeEach(async () => {
      await createComponent({ mode: 'create', providers: mockProviders });
      component.form.provider().value.set('falai');
      component.onProviderChange();
    });

    it('should fill sizes and size flags for an aspect-ratio model', async () => {
      mockAiProvidersService.getFalaiModelMetadata.mockReturnValue(
        of(metadata({}))
      );

      chooseModel('google/nano-banana-2.1', 'Nano Banana 2.1');
      await vi.waitFor(() => {
        expect(component.isLoadingModelMetadata()).toBe(false);
      });

      expect(mockAiProvidersService.getFalaiModelMetadata).toHaveBeenCalledWith(
        'google/nano-banana-2.1'
      );
      const value = component.model();
      expect(value.name).toBe('Nano Banana 2.1');
      expect(value.supportedSizes).toEqual([
        '16:9@1K',
        '16:9@2K',
        '1:1@1K',
        '1:1@2K',
      ]);
      expect(value.supportedSizes[value.defaultSizeRow]).toBe('1:1@1K');
      expect(value.usesAspectRatioOnly).toBe(true);
      expect(value.supportsCustomResolutions).toBe(false);
    });

    it.each([
      [FalaiModelMetadataSizeMode.AspectRatio, ['1:1@1K']],
      [FalaiModelMetadataSizeMode.Unknown, []],
    ])(
      'should note that a model takes images, its sizes being %s',
      async (sizeMode, supportedSizes) => {
        mockAiProvidersService.getFalaiModelMetadata.mockReturnValue(
          of(metadata({ sizeMode, supportedSizes, supportsImageInput: true }))
        );

        chooseModel('google/nano-banana-2.1', 'Nano Banana 2.1');
        await vi.waitFor(() => {
          expect(component.isLoadingModelMetadata()).toBe(false);
        });

        expect(component.model().supportsImageInput).toBe(true);
      }
    );

    it('should mark a dimensions model as supporting custom resolutions', async () => {
      mockAiProvidersService.getFalaiModelMetadata.mockReturnValue(
        of(
          metadata({
            id: 'openai/gpt-image-2',
            sizeMode: FalaiModelMetadataSizeMode.Dimensions,
            usesAspectRatioOnly: false,
            supportsCustomResolutions: true,
            supportedSizes: ['1024x1024', '1536x1024'],
            defaultSize: undefined,
          })
        )
      );

      chooseModel('openai/gpt-image-2', 'GPT Image 2');
      await vi.waitFor(() => {
        expect(component.model().supportedSizes).toEqual([
          '1024x1024',
          '1536x1024',
        ]);
      });

      expect(component.model().defaultSizeRow).toBe(0);
      expect(component.model().usesAspectRatioOnly).toBe(false);
      expect(component.model().supportsCustomResolutions).toBe(true);
    });

    it('should leave sizes alone when the schema has no size input', async () => {
      component.model.update(m => ({ ...m, supportedSizes: ['1024x1024'] }));
      mockAiProvidersService.getFalaiModelMetadata.mockReturnValue(
        of(
          metadata({
            sizeMode: FalaiModelMetadataSizeMode.Unknown,
            supportedSizes: [],
            usesAspectRatioOnly: false,
          })
        )
      );

      chooseModel('vendor/odd-model', 'Odd');
      await vi.waitFor(() => {
        expect(component.isLoadingModelMetadata()).toBe(false);
      });

      expect(component.model().supportedSizes).toEqual(['1024x1024']);
      expect(component.model().usesAspectRatioOnly).toBe(false);
    });

    it('should ignore a late answer for a model that is no longer selected', async () => {
      const first = new Subject<FalaiModelMetadata>();
      mockAiProvidersService.getFalaiModelMetadata
        .mockReturnValueOnce(first)
        .mockReturnValueOnce(
          of(
            metadata({
              id: 'krea/v2/large/text-to-image',
              supportedSizes: ['1:1', '16:9'],
              defaultSize: '1:1',
            })
          )
        );

      chooseModel('google/nano-banana-2.1', 'Nano Banana 2.1');
      chooseModel('krea/v2/large/text-to-image', 'Krea 2 Large');
      await vi.waitFor(() => {
        expect(component.model().supportedSizes).toEqual(['1:1', '16:9']);
      });

      first.next(metadata({}));
      first.complete();

      expect(component.model().supportedSizes).toEqual(['1:1', '16:9']);
      expect(component.isLoadingModelMetadata()).toBe(false);
    });

    it('should keep the form usable when the schema cannot be read', async () => {
      const consoleSpy = vi
        .spyOn(console, 'error')
        .mockImplementation(() => undefined);
      mockAiProvidersService.getFalaiModelMetadata.mockReturnValue(
        throwError(() => new Error('502'))
      );

      chooseModel('vendor/model', 'Vendor Model');
      await vi.waitFor(() => {
        expect(component.isLoadingModelMetadata()).toBe(false);
      });

      expect(component.model().modelId).toBe('vendor/model');
      expect(component.model().supportedSizes).toEqual([]);
      consoleSpy.mockRestore();
    });

    it('should drop the sizes of the model before when the new one names none', async () => {
      mockAiProvidersService.getFalaiModelMetadata
        .mockReturnValueOnce(of(metadata({})))
        .mockReturnValueOnce(of(null));
      chooseModel('google/nano-banana-2.1', 'Nano Banana 2.1');
      await vi.waitFor(() => {
        expect(component.model().usesAspectRatioOnly).toBe(true);
      });

      chooseModel('vendor/odd-model', 'Odd');
      await vi.waitFor(() => {
        expect(component.isLoadingModelMetadata()).toBe(false);
      });

      expect(component.model()).toMatchObject({
        supportedSizes: [],
        defaultSizeRow: component.noDefaultSize,
        usesAspectRatioOnly: false,
      });
    });

    it('should keep the sizes when the same model is chosen again', async () => {
      mockAiProvidersService.getFalaiModelMetadata.mockReturnValue(of(null));
      chooseModel('vendor/odd-model', 'Odd');
      component.model.update(m => ({ ...m, supportedSizes: ['1024x1024'] }));

      chooseModel('vendor/odd-model', 'Odd');
      await vi.waitFor(() => {
        expect(component.isLoadingModelMetadata()).toBe(false);
      });

      expect(component.model().supportedSizes).toEqual(['1024x1024']);
    });

    it('should list the models of the type that was chosen last', async () => {
      const slow = new Subject<{ models: unknown[]; cached: boolean }>();
      mockAiProvidersService.getFalaiModels
        .mockReturnValueOnce(slow)
        .mockReturnValueOnce(listedModels('vendor/edit'));

      component.onFalaiCategoryChange('text-to-image');
      component.onFalaiCategoryChange('image-to-image');
      await vi.waitFor(() => {
        expect(component.isLoadingModels()).toBe(false);
      });
      slow.next({ models: mockModels, cached: false });
      slow.complete();
      await Promise.resolve();

      expect(component.availableModels()).toEqual([
        { id: 'vendor/edit', name: 'vendor/edit', supportsImageInput: true },
      ]);
    });

    it('should not read model metadata for other providers', async () => {
      component.form.provider().value.set('openrouter');
      component.onProviderChange();
      await component.loadModelsForProvider();
      component.selectModel(mockModels[0].id);
      expect(component.model().modelId).toBe(mockModels[0].id);
      expect(
        mockAiProvidersService.getFalaiModelMetadata
      ).not.toHaveBeenCalled();
    });
  });

  describe('own servers', () => {
    const WORKFLOW = {
      '6': { class_type: 'CLIPTextEncode', inputs: { text: '%prompt%' } },
    };
    const byTestId = <T extends HTMLElement>(id: string) =>
      (fixture.nativeElement as HTMLElement).querySelector<T>(
        `[data-testid="${id}"]`
      );
    const choose = (provider: string) => {
      component.form.name().value.set('Mine');
      component.form.provider().value.set(provider);
      component.onProviderChange();
      fixture.detectChanges();
    };

    it('takes any model ID for an OpenAI-compatible server', async () => {
      await createComponent({ mode: 'create', providers: mockProviders });
      choose('openai');
      const input = byTestId<HTMLInputElement>('profile-model-input')!;
      input.value = 'my-flux';
      input.dispatchEvent(new Event('input'));

      component.onSubmit();

      expect(mockDialogRef.close).toHaveBeenCalledWith(
        expect.objectContaining({ provider: 'openai', modelId: 'my-flux' })
      );
    });

    it('needs a workflow with the prompt connected for ComfyUI', async () => {
      await createComponent({ mode: 'create', providers: mockProviders });
      // Options that ComfyUI doesn't have must not block it out of sight
      component.form.modelConfigJson().value.set('{');
      choose('comfyui');
      expect(byTestId('profile-workflow-editor')).toBeTruthy();
      expect(byTestId('profile-model-id-input')).toBeNull();
      expect(byTestId('toggle-model-config')).toBeNull();
      expect(component.canSubmit()).toBe(false);

      component.workflow.set(WORKFLOW);
      component.onSubmit();
      expect(mockDialogRef.close).not.toHaveBeenCalled();

      component.nodes.set({ prompt: [['6', 'text']] });
      expect(component.canSubmit()).toBe(true);
    });

    it('saves the workflow, its mapping and what they decide', async () => {
      await createComponent({ mode: 'create', providers: mockProviders });
      choose('comfyui');
      const nodes = detectMapping(IMAGE_EDIT_WORKFLOW);
      component.workflow.set(IMAGE_EDIT_WORKFLOW);
      component.nodes.set(nodes);
      component.onSubmit();

      expect(mockDialogRef.close).toHaveBeenCalledWith(
        expect.objectContaining({
          modelId: 'qwen_image_2.1_turbo_int8_convrot.safetensors',
          modelConfig: { workflow: IMAGE_EDIT_WORKFLOW, nodes },
          supportsImageInput: true,
          supportedSizes: ['auto'],
          defaultSize: 'auto',
        })
      );
    });

    it('lists sizes only for a workflow that takes one', async () => {
      await createComponent({ mode: 'create', providers: mockProviders });
      choose('comfyui');
      component.workflow.set(WORKFLOW);
      component.nodes.set({ prompt: [['6', 'text']] });
      expect(component.listsSizes()).toBe(false);

      component.nodes.set({
        prompt: [['6', 'text']],
        width: [['5', 'width']],
        height: [['5', 'height']],
      });
      expect(component.listsSizes()).toBe(true);
      component.addSize();
      component.form.supportedSizes[0]().value.set('832x1248');
      component.onSubmit();
      expect(mockDialogRef.close).toHaveBeenCalledWith(
        expect.objectContaining({
          modelId: 'custom-workflow',
          supportedSizes: ['832x1248'],
          supportsImageInput: false,
        })
      );
    });

    it.each([
      ['an empty', ''],
      ['an impossible', 'huge'],
    ])(
      'is not blocked by %s size once the sizes are hidden',
      async (_, size) => {
        await createComponent({ mode: 'create', providers: mockProviders });
        choose('comfyui');
        component.workflow.set(WORKFLOW);
        component.nodes.set({
          prompt: [['6', 'text']],
          width: [['5', 'width']],
        });
        component.model.update(model => ({ ...model, supportedSizes: [size] }));
        expect(component.canSubmit()).toBe(false);
        component.nodes.set({ prompt: [['6', 'text']] });
        expect(component.canSubmit()).toBe(true);
      }
    );

    it('drops the workflow when the provider changes', async () => {
      await createComponent({ mode: 'create', providers: mockProviders });
      choose('comfyui');
      component.workflow.set(WORKFLOW);
      choose('stable-diffusion');
      expect(component.workflow()).toBeNull();
      component.form.modelId().value.set('sd');
      component.onSubmit();
      expect(mockDialogRef.close).toHaveBeenCalledWith(
        expect.objectContaining({ modelId: 'sd', modelConfig: undefined })
      );
    });

    const saved = (modelConfig: Record<string, unknown>) =>
      createComponent({
        mode: 'edit',
        providers: mockProviders,
        profile: {
          id: 'comfy',
          name: 'Mine',
          provider: AdminImageModelProfileProvider.Comfyui,
          modelId: 'flux.safetensors',
          supportedSizes: ['auto'],
          defaultSize: 'auto',
          modelConfig,
        } as unknown as AdminImageModelProfile,
      });

    it('opens a saved workflow as it was connected', async () => {
      const nodes = { prompt: [['5', 'text']] };
      await saved({ workflow: WORKFLOW, nodes });
      expect(component.workflow()).toEqual(WORKFLOW);
      expect(component.nodes()).toEqual(nodes);
      expect(component.model().modelConfigJson).toBe('');
      expect(component.showModelConfig()).toBe(false);
      expect(component.sizesArray).toEqual([]);
    });

    it('opens a workflow with placeholders from before the mapping', async () => {
      const loader = (file: string) => ({
        ...WORKFLOW,
        '4': { class_type: 'UNETLoader', inputs: { unet_name: file } },
      });
      await saved({ workflow: loader('%model%') });
      expect(component.workflow()).toEqual(loader('flux.safetensors'));
      expect(component.nodes().prompt).toEqual([['6', 'text']]);
      expect(component.canSubmit()).toBe(true);
    });
  });
});
