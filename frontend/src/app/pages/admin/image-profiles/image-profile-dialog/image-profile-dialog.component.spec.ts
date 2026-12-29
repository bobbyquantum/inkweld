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
import { of, Subject, throwError } from 'rxjs';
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
    getProviderModels: ReturnType<typeof vi.fn>;
  };
  let mockAiProvidersService: {
    getOpenRouterImageModels: ReturnType<typeof vi.fn>;
    getFalaiModels: ReturnType<typeof vi.fn>;
    getWorkersAiImageModels: ReturnType<typeof vi.fn>;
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

  const createComponent = async (data: ImageProfileDialogData) => {
    mockDialogRef = { close: vi.fn() };
    mockAiImageService = {
      getProviderModels: vi.fn().mockReturnValue(of({ models: mockModels })),
    };
    // Mock the new dynamic model fetching service
    const mockImageModels = mockModels.map(m => ({
      id: m.id,
      name: m.name,
      description: m.description,
      provider: m.provider,
    }));
    mockAiProvidersService = {
      getOpenRouterImageModels: vi
        .fn()
        .mockReturnValue(of({ models: mockImageModels, cached: false })),
      getFalaiModels: vi
        .fn()
        .mockReturnValue(of({ models: mockImageModels, cached: false })),
      getWorkersAiImageModels: vi
        .fn()
        .mockReturnValue(of({ models: mockImageModels, cached: false })),
      getFalaiModelMetadata: vi.fn(),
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
      component.form.modelId().value.set('gpt-image-1');

      expect(component.form().valid()).toBe(true);
    });

    it('should submit form with values', () => {
      component.model.set({
        name: 'Test Profile',
        description: 'A test profile',
        provider: 'openai',
        modelId: 'gpt-image-1',
        enabled: true,
        supportsImageInput: false,
        supportsCustomResolutions: false,
        usesAspectRatioOnly: false,
        supportedSizes: [],
        defaultSize: '',
        sortOrder: 0,
        modelConfigJson: '',
      });

      component.onSubmit();

      expect(mockDialogRef.close).toHaveBeenCalledWith({
        name: 'Test Profile',
        description: 'A test profile',
        provider: CreateImageModelProfileRequestProvider.Openai,
        modelId: 'gpt-image-1',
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
        component.form.modelId().value.set('gpt-image-1');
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
        defaultSize: '',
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

    it('should not allow browsing for non-browsable providers', () => {
      component.form.provider().value.set('openai');
      expect(component.canBrowseModels()).toBe(false);
    });

    it('should allow browsing for OpenRouter', () => {
      component.form.provider().value.set('openrouter');
      expect(component.canBrowseModels()).toBe(true);
    });

    it('should allow browsing for Fal.ai', () => {
      component.form.provider().value.set('falai');
      expect(component.canBrowseModels()).toBe(true);
    });

    it('should load models when provider is browsable', async () => {
      component.form.provider().value.set('openrouter');
      await component.loadModelsForProvider();

      expect(
        mockAiProvidersService.getOpenRouterImageModels
      ).toHaveBeenCalled();
      expect(component.availableModels()).toHaveLength(3);
    });

    it('should not load models when provider is not browsable', async () => {
      component.form.provider().value.set('openai');
      await component.loadModelsForProvider();

      expect(
        mockAiProvidersService.getOpenRouterImageModels
      ).not.toHaveBeenCalled();
      expect(mockAiProvidersService.getFalaiModels).not.toHaveBeenCalled();
      expect(component.availableModels()).toBe(component.openaiModels);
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

    it('should select model and populate form', async () => {
      component.form.provider().value.set('openrouter');
      await component.loadModelsForProvider();

      const model = mockModels[0];
      component.selectModel(model);

      expect(component.model().modelId).toBe('black-forest-labs/flux-pro');
      expect(component.sizesArray).toHaveLength(2);
      expect(component.sizesArray[0]).toBe('1024x1024');
      expect(component.model().defaultSize).toBe('1024x1024');
    });

    it('should display model name correctly', () => {
      const model = mockModels[0];
      expect(component.displayModel(model)).toBe('FLUX Pro');
    });

    it('should handle model without name in display', () => {
      const model = { id: 'some-model' } as unknown as ImageModelInfo;
      expect(component.displayModel(model)).toBe('');
    });

    it('should call loadModelsForProvider on provider change for browsable providers', () => {
      // Set provider to openrouter (a browsable provider)
      component.form.provider().value.set('openrouter');
      const loadSpy = vi.spyOn(component, 'loadModelsForProvider');
      component.onProviderChange();
      expect(loadSpy).toHaveBeenCalled();
    });

    it('should not call loadModelsForProvider for OpenAI (uses hardcoded models)', () => {
      component.form.provider().value.set('openai');
      const loadSpy = vi.spyOn(component, 'loadModelsForProvider');
      component.onProviderChange();
      expect(loadSpy).not.toHaveBeenCalled();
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

    it('should name the profile after the selected model when the name is empty', () => {
      component.form.provider().value.set('openrouter');
      component.selectModel(mockModels[1]);
      expect(component.model().name).toBe('FLUX Schnell');
    });

    it('should keep a name the admin already entered', () => {
      component.form.provider().value.set('openrouter');
      component.form.name().value.set('Covers');
      component.selectModel(mockModels[1]);
      expect(component.model().name).toBe('Covers');
    });
  });

  describe('Fal.ai model metadata', () => {
    const falModel = (id: string, name: string): ImageModelInfo => ({
      id,
      name,
      provider: ImageProviderType.Falai,
      supportedSizes: [],
      supportsQuality: false,
      supportsStyle: false,
      maxImages: 4,
    });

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

      component.selectModel(
        falModel('google/nano-banana-2.1', 'Nano Banana 2.1')
      );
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
      expect(value.defaultSize).toBe('1:1@1K');
      expect(value.usesAspectRatioOnly).toBe(true);
      expect(value.supportsCustomResolutions).toBe(false);
    });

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

      component.selectModel(falModel('openai/gpt-image-2', 'GPT Image 2'));
      await vi.waitFor(() => {
        expect(component.model().supportedSizes).toEqual([
          '1024x1024',
          '1536x1024',
        ]);
      });

      expect(component.model().defaultSize).toBe('1024x1024');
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

      component.selectModel(falModel('vendor/odd-model', 'Odd'));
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

      component.selectModel(
        falModel('google/nano-banana-2.1', 'Nano Banana 2.1')
      );
      component.selectModel(
        falModel('krea/v2/large/text-to-image', 'Krea 2 Large')
      );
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

      component.selectModel(falModel('vendor/model', 'Vendor Model'));
      await vi.waitFor(() => {
        expect(component.isLoadingModelMetadata()).toBe(false);
      });

      expect(component.model().modelId).toBe('vendor/model');
      expect(component.model().supportedSizes).toEqual([]);
      consoleSpy.mockRestore();
    });

    it('should not read model metadata for other providers', () => {
      component.form.provider().value.set('openrouter');
      component.onProviderChange();
      component.selectModel(mockModels[0]);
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

    it('is not blocked by an empty size once the sizes are hidden', async () => {
      await createComponent({ mode: 'create', providers: mockProviders });
      choose('comfyui');
      component.workflow.set(WORKFLOW);
      component.nodes.set({
        prompt: [['6', 'text']],
        width: [['5', 'width']],
      });
      component.addSize();
      expect(component.canSubmit()).toBe(false);
      component.nodes.set({ prompt: [['6', 'text']] });
      expect(component.canSubmit()).toBe(true);
    });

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
