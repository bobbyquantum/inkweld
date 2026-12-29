import { Clipboard } from '@angular/cdk/clipboard';
import { HttpErrorResponse } from '@angular/common/http';
import { provideZonelessChangeDetection, signal } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { MatSnackBar } from '@angular/material/snack-bar';
import { provideRouter } from '@angular/router';
import { of, Subject, throwError } from 'rxjs';
import { type MockedObject, vi } from 'vitest';

import { AIImageGenerationService } from '../../../api-client/api/ai-image-generation.service';
import { AITextGenerationService } from '../../../api-client/api/ai-text-generation.service';
import { ImageProfilesService } from '../../../api-client/api/image-profiles.service';
import {
  type CustomSizesResponse,
  ImageGenerateRequestQuality,
  type ImageGenerationStatus,
  ImageProviderType,
  type PublicImageModelProfile,
  PublicImageModelProfileProvider,
  WorldbuildingContextRole,
} from '../../../api-client/model/models';
import { translocoTestProvider } from '../../../testing/transloco-test-provider';
import { type WorldbuildingElementSelection } from '../../components/worldbuilding-element-selector/worldbuilding-element-selector.component';
import {
  type GenerationJob,
  ImageGenerationService,
} from '../../services/ai/image-generation.service';
import { SystemConfigService } from '../../services/core/system-config.service';
import { LocalStorageService } from '../../services/local/local-storage.service';
import { ProjectStateService } from '../../services/project/project-state.service';
import { UnifiedUserService } from '../../services/user/unified-user.service';
import { AppearanceService } from '../../services/worldbuilding/appearance.service';
import { WorldbuildingService } from '../../services/worldbuilding/worldbuilding.service';
import {
  ImageGenerationDialogComponent,
  type ImageGenerationDialogData,
} from './image-generation-dialog.component';

describe('ImageGenerationDialogComponent', () => {
  let component: ImageGenerationDialogComponent;
  let fixture: ComponentFixture<ImageGenerationDialogComponent>;
  let dialogRef: MockedObject<MatDialogRef<ImageGenerationDialogComponent>>;
  let aiImageService: MockedObject<AIImageGenerationService>;
  let imageProfilesService: MockedObject<ImageProfilesService>;
  let generationService: MockedObject<ImageGenerationService>;
  let projectState: MockedObject<ProjectStateService>;
  let worldbuildingService: MockedObject<WorldbuildingService>;
  let snackBar: MockedObject<MatSnackBar>;
  const canImprove = signal(true);
  const optimizeImagePrompt = vi.fn();
  const currentUser = signal({ isAdmin: false });
  const refreshSystemFeatures = vi.fn();
  const copy = vi.fn();

  const mockStatus: ImageGenerationStatus = {
    available: true,
    defaultProvider: ImageProviderType.Openrouter,
    providers: [
      {
        type: ImageProviderType.Openrouter,
        name: 'OpenRouter',
        enabled: true,
        available: true,
        models: [],
      },
      {
        type: ImageProviderType.Openai,
        name: 'OpenAI',
        enabled: true,
        available: true,
        models: [],
      },
    ],
  };

  const mockProfiles: PublicImageModelProfile[] = [
    {
      id: 'profile-1',
      name: 'Test Profile 1',
      description: 'A test profile',
      provider: PublicImageModelProfileProvider.Openrouter,
      modelId: 'model-1',
      supportsImageInput: false,
      supportsNegativePrompt: false,
      supportsCustomResolutions: false,
      supportedSizes: ['1024x1024', '1920x1080'],
      defaultSize: '1024x1024',
      enabled: true,
      sortOrder: 0,
      usesAspectRatioOnly: false,
      creditCost: 1,
    },
    {
      id: 'profile-2',
      name: 'Test Profile 2',
      description: null,
      provider: PublicImageModelProfileProvider.Openai,
      modelId: 'gpt-image-1',
      supportsImageInput: false,
      supportsNegativePrompt: false,
      supportsCustomResolutions: false,
      supportedSizes: ['1024x1024', '1792x1024'],
      defaultSize: '1024x1024',
      enabled: true,
      sortOrder: 1,
      usesAspectRatioOnly: false,
      creditCost: 1,
    },
  ];

  const mockProject = {
    id: 'proj-1',
    username: 'testuser',
    slug: 'test-project',
    title: 'Test Project',
    description: 'A test project',
  };

  const mockDialogData: ImageGenerationDialogData = {
    prompt: 'A beautiful sunset over mountains',
  };

  beforeEach(async () => {
    canImprove.set(true);
    currentUser.set({ isAdmin: false });
    refreshSystemFeatures.mockReset();
    optimizeImagePrompt.mockReset();
    copy.mockReset().mockReturnValue(true);
    dialogRef = {
      close: vi.fn(),
    } as unknown as MockedObject<MatDialogRef<ImageGenerationDialogComponent>>;

    aiImageService = {
      getImageGenerationStatus: vi.fn().mockReturnValue(of(mockStatus)),
      getCustomImageSizes: vi
        .fn()
        .mockReturnValue(of({ sizes: [] } as CustomSizesResponse)),
      generateImage: vi.fn().mockReturnValue(
        of({
          images: [{ b64Json: 'base64data', revisedPrompt: 'revised' }],
        })
      ),
    } as unknown as MockedObject<AIImageGenerationService>;

    imageProfilesService = {
      listImageProfiles: vi.fn().mockReturnValue(of(mockProfiles)),
    } as unknown as MockedObject<ImageProfilesService>;

    generationService = {
      startGeneration: vi.fn().mockReturnValue('job-123'),
      getJob: vi.fn().mockReturnValue(null),
      release: vi.fn(),
      removeJob: vi.fn(),
      jobs: signal<GenerationJob[]>([]),
      activeJobs: signal<GenerationJob[]>([]),
    } as unknown as MockedObject<ImageGenerationService>;

    projectState = {
      project: vi.fn().mockReturnValue(mockProject),
      elements: vi.fn().mockReturnValue([]),
    } as unknown as MockedObject<ProjectStateService>;

    worldbuildingService = {
      getWorldbuildingData: vi.fn().mockResolvedValue(null),
      getSchemaIcon: vi.fn().mockReturnValue('category'),
    } as unknown as MockedObject<WorldbuildingService>;

    snackBar = {
      open: vi.fn(),
    } as unknown as MockedObject<MatSnackBar>;

    await createDialog(mockDialogData);
  });

  /** The dialog as a caller opens it with `data`. */
  async function createDialog(data: ImageGenerationDialogData): Promise<void> {
    TestBed.resetTestingModule();
    await TestBed.configureTestingModule({
      imports: [translocoTestProvider(), ImageGenerationDialogComponent],
      providers: [
        provideZonelessChangeDetection(),
        { provide: MatDialogRef, useValue: dialogRef },
        { provide: MAT_DIALOG_DATA, useValue: data },
        { provide: AIImageGenerationService, useValue: aiImageService },
        { provide: ImageProfilesService, useValue: imageProfilesService },
        { provide: ImageGenerationService, useValue: generationService },
        { provide: ProjectStateService, useValue: projectState },
        { provide: WorldbuildingService, useValue: worldbuildingService },
        { provide: MatSnackBar, useValue: snackBar },
        { provide: Clipboard, useValue: { copy } },
        provideRouter([]),
        { provide: UnifiedUserService, useValue: { currentUser } },
        {
          provide: AITextGenerationService,
          useValue: { optimizeImagePrompt },
        },
        {
          provide: SystemConfigService,
          useValue: {
            isAiImagePromptEnabled: canImprove,
            refreshSystemFeatures,
          },
        },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(ImageGenerationDialogComponent);
    component = fixture.componentInstance;
  }

  afterEach(() => {
    vi.restoreAllMocks();
  });

  /**
   * Helper to wait for promises to resolve
   */
  async function flushPromises(): Promise<void> {
    await new Promise(resolve => setTimeout(resolve, 0));
  }

  it('should initialize with provided prompt', () => {
    expect(component.prompt()).toBe('A beautiful sunset over mountains');
  });

  it('should load generation status on init', async () => {
    fixture.detectChanges();
    await flushPromises();

    expect(aiImageService.getImageGenerationStatus).toHaveBeenCalled();
    expect(component.status()).toEqual(mockStatus);
  });

  it('should auto-select default provider', async () => {
    fixture.detectChanges();
    await flushPromises();

    expect(component.selectedProvider()).toBe(ImageProviderType.Openrouter);
  });

  it('should load profiles on init', async () => {
    fixture.detectChanges();
    await flushPromises();

    expect(imageProfilesService.listImageProfiles).toHaveBeenCalled();
    expect(component.profiles()).toHaveLength(2);
  });

  it.each([
    [
      'status',
      () => aiImageService.getImageGenerationStatus as ReturnType<typeof vi.fn>,
    ],
    [
      'profiles',
      () => imageProfilesService.listImageProfiles as ReturnType<typeof vi.fn>,
    ],
  ])(
    'should offer to try again when the %s could not be loaded',
    async (_, request) => {
      const window = fixture.nativeElement as HTMLElement;
      request().mockReturnValueOnce(throwError(() => new Error('down')));
      fixture.detectChanges();
      await flushPromises();
      fixture.detectChanges();
      // And not "disabled" or "no profiles", which sends people to the admin
      expect(window.querySelector('.disabled-notice')).toBeNull();

      window
        .querySelector<HTMLElement>('[data-testid="retry-notice-button"]')
        ?.click();
      await flushPromises();
      fixture.detectChanges();

      expect(window.querySelector('app-retry-notice')).toBeNull();
      expect(component.profiles()).toHaveLength(2);
    }
  );

  it('should include image-to-image profiles (supportsImageInput=true) since they also support text-to-image', async () => {
    // Add an image-to-image profile to the mock data
    const profilesWithImageToImage: PublicImageModelProfile[] = [
      ...mockProfiles,
      {
        id: 'profile-img2img',
        name: 'Image-to-Image Profile',
        description: 'Supports image input',
        provider: PublicImageModelProfileProvider.Openrouter, // Use an enabled provider
        modelId: 'openrouter/imagen-edit',
        supportsImageInput: true, // This should NOT be filtered out - it can still do text-to-image
        supportsNegativePrompt: false,
        supportsCustomResolutions: false,
        supportedSizes: ['1024x1024'],
        defaultSize: '1024x1024',
        enabled: true,
        sortOrder: 2,
        usesAspectRatioOnly: false,
        creditCost: 1,
      },
    ];

    (imageProfilesService.listImageProfiles as any).mockReturnValue(
      of(profilesWithImageToImage)
    );

    fixture.detectChanges();
    await flushPromises();

    // All profiles should be included - supportsImageInput means it CAN accept image input,
    // not that it requires one. These profiles can still be used for text-to-image generation.
    expect(component.profiles()).toHaveLength(3);
    expect(component.profiles().some(p => p.supportsImageInput === true)).toBe(
      true
    );
  });

  describe('form stage', () => {
    beforeEach(async () => {
      fixture.detectChanges();
      await flushPromises();
      // Manually set up provider and model for form tests
      component.selectedProvider.set(ImageProviderType.Openrouter);
      component.selectedModel.set('model-1');
    });

    it('should not call generate when prompt is empty', () => {
      component.setPrompt('');
      component.generate();

      // Should not call startGeneration when validation fails
      expect(generationService.startGeneration).not.toHaveBeenCalled();
    });

    it('should not call generate when no provider selected', () => {
      component.selectedProvider.set(null);
      component.generate();

      // Should not call startGeneration when validation fails
      expect(generationService.startGeneration).not.toHaveBeenCalled();
    });

    it('should not ask OpenAI for a style, which its models do not have', () => {
      component.onProfileChange(mockProfiles[1]);
      component.generate();

      const [, request] = generationService.startGeneration.mock.calls[0];
      expect(request).toHaveProperty('quality');
      expect(request).not.toHaveProperty('style');
    });

    it('should start generation and switch to generating stage', () => {
      component.generate();

      expect(generationService.startGeneration).toHaveBeenCalledWith(
        'testuser/test-project',
        expect.objectContaining({
          prompt: 'A beautiful sunset over mountains',
          profileId: 'profile-1',
          n: 1,
          size: '1024x1024',
        }),
        { forCover: undefined, providerType: 'openrouter' }
      );
      expect(component.stage()).toBe('generating');
      expect(component.currentJobId()).toBe('job-123');
    });
  });

  describe('generating stage', () => {
    const mockCompletedJob: GenerationJob = {
      id: 'job-123',
      projectKey: 'testuser/test-project',
      request: {
        prompt: 'test',
        profileId: 'profile-1',
        size: '1024x1024',
      },
      status: 'completed',
      message: 'Generation complete',
      images: [
        { b64Json: 'base64data1', revisedPrompt: 'revised 1', index: 0 },
        { b64Json: 'base64data2', revisedPrompt: 'revised 2', index: 1 },
      ],
      response: {
        created: Date.now(),
        data: [
          { b64Json: 'base64data1', revisedPrompt: 'revised 1', index: 0 },
          { b64Json: 'base64data2', revisedPrompt: 'revised 2', index: 1 },
        ],
        provider: ImageProviderType.Openrouter,
        model: 'test-model',
        request: { prompt: 'test' },
      },
      createdAt: new Date(),
      savedMediaIds: ['media-1', 'media-2'],
    };

    beforeEach(async () => {
      fixture.detectChanges();
      await flushPromises();

      generationService.getJob.mockReturnValue(mockCompletedJob);
      component.generate();
    });

    it('should say when fewer images came than were asked for', () => {
      const notice = () => {
        fixture.detectChanges();
        const page = fixture.nativeElement as HTMLElement;
        return page.querySelector('[data-testid="image-gen-fewer"]');
      };
      expect(notice()).toBeNull();

      const { images, request, response } = mockCompletedJob;
      generationService.getJob.mockReturnValue({
        ...mockCompletedJob,
        request: { ...request, n: 4 },
        response: {
          ...response!,
          data: [...images, { textContent: 'Too many requests', index: 2 }],
        },
      });
      component.currentJobId.set('job-124');

      expect(notice()?.textContent).toContain(
        '2 of 4 images were made. Too many requests'
      );
    });

    it('should get selected image', () => {
      const image = component.getSelectedImage();
      expect(image?.b64Json).toBe('base64data1');

      component.selectImage(1);
      const image2 = component.getSelectedImage();
      expect(image2?.b64Json).toBe('base64data2');
    });

    it('should generate image URL from base64', () => {
      const image = mockCompletedJob.images[0];
      const url = component.getImageUrl(image);
      expect(url).toBe('data:image/png;base64,base64data1');
    });

    it('should generate image URL from url property', () => {
      const image = { url: 'https://example.com/image.png', index: 0 };
      const url = component.getImageUrl(image);
      expect(url).toBe('https://example.com/image.png');
    });

    it('should close dialog with saved result when saveAndClose is called', async () => {
      await component.saveAndClose();

      // mediaId names the copy the generator saved, so callers can
      // reference it instead of storing the image again.
      expect(dialogRef.close).toHaveBeenCalledWith({
        saved: true,
        imageData: 'data:image/png;base64,base64data1',
        mediaId: 'media-1',
        response: mockCompletedJob.response,
      });
    });

    it('names no media item for an image that could not be stored', async () => {
      generationService.getJob.mockReturnValue({
        ...mockCompletedJob,
        savedMediaIds: [null, 'media-2'],
      });

      await component.saveAndClose();

      expect(dialogRef.close).toHaveBeenCalledWith({
        saved: true,
        imageData: 'data:image/png;base64,base64data1',
        response: mockCompletedJob.response,
      });
    });

    it.each([
      [['media-1', 'media-2'], 'Images automatically saved'],
      [['media-1', null], "Couldn't save to the Media Library"],
    ])('should say what the library has: %s', (savedMediaIds, notice) => {
      generationService.getJob.mockReturnValue({
        ...mockCompletedJob,
        savedMediaIds,
      });
      component.currentJobId.set('job-124');
      fixture.detectChanges();

      expect(
        (fixture.nativeElement as HTMLElement).querySelector(
          '.auto-saved-notice'
        )?.textContent
      ).toContain(notice);
    });

    it('should let go of the images when the dialog is gone', () => {
      fixture.destroy();

      expect(generationService.release).toHaveBeenCalledExactlyOnceWith(
        'job-123'
      );
    });

    it('should let go of the images on the way back', () => {
      component.goBack();

      expect(generationService.release).toHaveBeenCalledExactlyOnceWith(
        'job-123'
      );
      expect(generationService.removeJob).not.toHaveBeenCalled();
    });

    it('should forget a failed job on the way back', () => {
      generationService.getJob.mockReturnValue({
        ...mockCompletedJob,
        status: 'failed',
        images: [],
      });

      component.goBack();

      expect(generationService.removeJob).toHaveBeenCalledExactlyOnceWith(
        'job-123'
      );
    });

    it('should close dialog without saving when cancel is called', () => {
      component.cancel();

      expect(dialogRef.close).toHaveBeenCalledWith({ saved: false });
    });

    it('resolves url-only images to a data URL via the saved local media blob', async () => {
      // Providers like fal.ai / Workers AI return a hosted url, not b64Json.
      // Consumers decode imageData as base64, so saveAndClose must resolve a
      // data URL from the blob the generation service already saved locally.
      const urlJob: GenerationJob = {
        ...mockCompletedJob,
        images: [{ url: 'https://cdn.example.com/img.png', index: 0 }],
        savedMediaIds: ['media-1'],
      };
      generationService.getJob.mockReturnValue(urlJob);
      const localStorageService = TestBed.inject(LocalStorageService);
      const blob = new Blob(['fake-image-bytes'], { type: 'image/png' });
      const getMediaSpy = vi
        .spyOn(localStorageService, 'getMedia')
        .mockResolvedValue(blob);

      await component.saveAndClose();

      expect(getMediaSpy).toHaveBeenCalledWith(
        'testuser/test-project',
        'media-1'
      );
      expect(dialogRef.close).toHaveBeenCalledWith(
        expect.objectContaining({
          saved: true,
          imageData: expect.stringMatching(/^data:/),
        })
      );
    });

    it('refuses to close claiming success when no image data can be resolved', async () => {
      // Neither the library nor the address has the image, so the dialog must
      // NOT close with saved: true.
      const urlJob: GenerationJob = {
        ...mockCompletedJob,
        images: [
          { url: 'https://cdn.example.com/a.png', index: 0 },
          { url: 'https://cdn.example.com/b.png', index: 1 },
        ],
        savedMediaIds: [null, 'media-2'],
      };
      generationService.getJob.mockReturnValue(urlJob);
      const localStorageService = TestBed.inject(LocalStorageService);
      const getMediaSpy = vi
        .spyOn(localStorageService, 'getMedia')
        .mockResolvedValue(null);
      const fetchSpy = vi
        .spyOn(globalThis, 'fetch')
        .mockRejectedValue(new Error('unreachable'));
      // The component's MatSnackBarModule import shadows the TestBed-level
      // MatSnackBar mock, so spy on the component's actual instance.
      const snackSpy = vi.spyOn(
        (component as unknown as { snackBar: { open: () => unknown } })
          .snackBar,
        'open'
      );

      await component.saveAndClose();

      // Index misaligned → local media not trusted by index.
      expect(getMediaSpy).not.toHaveBeenCalled();
      expect(dialogRef.close).not.toHaveBeenCalled();
      expect(snackSpy).toHaveBeenCalled();

      fetchSpy.mockRestore();
    });
  });

  describe('prompt', () => {
    const element = (name: string): WorldbuildingElementSelection =>
      ({
        id: name,
        name,
        type: 'WORLDBUILDING',
        schemaId: 'character-v1',
        includeReference: false,
        includeDescription: true,
        includeData: false,
        description: `${name} has silver hair`,
      }) as unknown as WorldbuildingElementSelection;
    const byTestId = <T extends HTMLElement>(id: string) =>
      (fixture.nativeElement as HTMLElement).querySelector<T>(
        `[data-testid="${id}"]`
      );
    const select = (...names: string[]) =>
      component.selectedWorldbuildingElements.set(names.map(element));

    async function open(profiles = mockProfiles): Promise<void> {
      imageProfilesService.listImageProfiles.mockReturnValue(
        of(profiles) as never
      );
      component.setPrompt('');
      fixture.detectChanges();
      await flushPromises();
      fixture.detectChanges();
    }

    it('can be written and copied without an image profile', async () => {
      await open([]);
      select('Elara');
      fixture.detectChanges();

      byTestId<HTMLButtonElement>('image-gen-next-button')!.click();
      fixture.detectChanges();

      expect(component.prompt()).toContain('Elara has silver hair');
      expect(byTestId('image-gen-no-profile')).toBeTruthy();
      expect(byTestId('image-gen-generate-button')).toBeNull();

      const message = vi.spyOn(component['snackBar'], 'open');
      byTestId<HTMLButtonElement>('image-gen-copy-button')!.click();
      expect(copy).toHaveBeenCalledWith(component.prompt());
      expect(message).toHaveBeenCalledWith(
        'Prompt copied',
        expect.any(String),
        expect.any(Object)
      );
    });

    it('offers to generate as soon as there is a profile', async () => {
      await open();
      component.goToPromptStage();
      fixture.detectChanges();

      expect(byTestId('image-gen-no-profile')).toBeNull();
      expect(byTestId('image-gen-generate-button')).toBeTruthy();
    });

    it('says so when the browser refuses to copy', async () => {
      await open();
      copy.mockReturnValue(false);
      const message = vi.spyOn(component['snackBar'], 'open');
      component.copyPrompt();
      expect(message.mock.calls[0][0]).toContain('could not be copied');
    });

    it('follows the selection until the author edits it', async () => {
      await open();
      select('Elara');
      component.goToPromptStage();
      component.goToSelectStage();
      select('Mira');
      component.onStepChange({ selectedIndex: 1 });
      expect(component.prompt()).toContain('Mira');
      expect(component.prompt()).not.toContain('Elara');

      component.setPrompt('Mira on a cliff');
      component.goToSelectStage();
      select('Elara');
      component.goToPromptStage();
      expect(component.prompt()).toBe('Mira on a cliff');
    });

    it('is improved by the text model, and the change can be undone', async () => {
      await open([]);
      optimizeImagePrompt.mockReturnValue(
        of({ optimizedPrompt: 'Portrait, silver hair, dusk' })
      );
      component.setPrompt('Elara, silver hair');
      component.goToPromptStage();
      fixture.detectChanges();

      byTestId<HTMLButtonElement>('image-gen-improve-button')!.click();
      await flushPromises();
      fixture.detectChanges();

      expect(optimizeImagePrompt).toHaveBeenCalledWith({
        rawInput: 'Elara, silver hair',
      });
      expect(component.prompt()).toBe('Portrait, silver hair, dusk');

      byTestId<HTMLButtonElement>('image-gen-undo-button')!.click();
      expect(component.prompt()).toBe('Elara, silver hair');
      expect(component.canUndo()).toBe(false);
    });

    it('is not offered for improvement without a text model', async () => {
      canImprove.set(false);
      await open();
      component.goToPromptStage();
      fixture.detectChanges();
      expect(byTestId('image-gen-improve-button')).toBeNull();
      expect(byTestId('image-gen-copy-button')).toBeTruthy();
    });

    it('tells everyone but admins to ask for what is not set up', async () => {
      canImprove.set(false);
      await open([]);
      component.goToPromptStage();
      fixture.detectChanges();

      expect(byTestId('image-gen-no-profile')!.textContent).toContain(
        'Ask your administrator'
      );
      expect(byTestId('image-gen-no-text-ai')!.textContent).toContain(
        'Ask your administrator'
      );
      expect(byTestId('image-gen-setup-profiles')).toBeNull();
      expect(byTestId('image-gen-setup-text')).toBeNull();
    });

    it('takes admins to the settings, and offers what they set up', async () => {
      currentUser.set({ isAdmin: true });
      canImprove.set(false);
      await open([]);
      select('Elara');
      component.goToPromptStage();
      fixture.detectChanges();

      const profileLink = byTestId<HTMLAnchorElement>(
        'image-gen-setup-profiles'
      )!;
      expect(profileLink.getAttribute('href')).toBe('/admin/ai');
      expect(profileLink.target).toBe('_blank');
      expect(byTestId('image-gen-setup-text')!.getAttribute('href')).toBe(
        '/admin/ai-text'
      );

      profileLink.addEventListener('click', event => event.preventDefault());
      profileLink.click();
      imageProfilesService.listImageProfiles.mockReturnValue(
        of(mockProfiles) as never
      );
      refreshSystemFeatures.mockImplementation(() => canImprove.set(true));
      window.dispatchEvent(new Event('focus'));
      expect(component.isLoadingStatus()).toBe(false);
      expect(component.isLoadingProfiles()).toBe(false);
      await flushPromises();
      fixture.detectChanges();

      expect(component.prompt()).toContain('Elara');
      expect(component.selectedWorldbuildingElements()).toHaveLength(1);
      expect(byTestId('image-gen-generate-button')).toBeTruthy();
      expect(byTestId('image-gen-improve-button')).toBeTruthy();
      expect(byTestId('image-gen-no-profile')).toBeNull();
      expect(byTestId('image-gen-no-text-ai')).toBeNull();
    });

    it('keeps the prompt when the server does not answer on the way back', async () => {
      await open([]);
      component.setPrompt('A tower by the sea');
      component.goToPromptStage();
      component.onSetupOpened();
      imageProfilesService.listImageProfiles.mockReturnValueOnce(
        throwError(() => new Error('down'))
      );

      window.dispatchEvent(new Event('focus'));
      await flushPromises();
      fixture.detectChanges();

      expect(byTestId('image-gen-prompt-input')).toBeTruthy();
    });

    it('does not reload when the settings were not opened', async () => {
      await open([]);
      window.dispatchEvent(new Event('focus'));
      expect(refreshSystemFeatures).not.toHaveBeenCalled();
      expect(imageProfilesService.listImageProfiles).toHaveBeenCalledTimes(1);
    });

    it('takes admins to the image providers when there is none', async () => {
      currentUser.set({ isAdmin: true });
      aiImageService.getImageGenerationStatus.mockReturnValue(
        of({ available: false, providers: [] }) as never
      );
      await open([]);
      component.goToPromptStage();
      fixture.detectChanges();
      expect(byTestId('image-gen-copy-button')).toBeTruthy();
      expect(byTestId('image-gen-setup-profiles')!.textContent).toContain(
        'Turn on image generation'
      );
      expect(byTestId('image-gen-setup-providers')!.getAttribute('href')).toBe(
        '/admin/ai-providers'
      );
    });

    it("shows the server's reason when improving fails", async () => {
      await open();
      component.setPrompt('Elara');
      optimizeImagePrompt.mockReturnValueOnce(
        throwError(
          () =>
            new HttpErrorResponse({
              status: 503,
              error: { error: 'No model is chosen for image prompts.' },
            })
        )
      );
      await component.improvePrompt();
      expect(component.error()).toBe('No model is chosen for image prompts.');
      expect(component.needsTextSetup()).toBe(true);
      expect(component.prompt()).toBe('Elara');

      optimizeImagePrompt.mockReturnValueOnce(
        throwError(() => new Error('offline'))
      );
      await component.improvePrompt();
      expect(component.error()).toContain('could not be improved');
      expect(component.needsTextSetup()).toBe(false);
      expect(component.isImprovingPrompt()).toBe(false);
    });

    it('is not sent when it is longer than the server takes', async () => {
      await open();
      component.setPrompt('a'.repeat(10_001));
      await component.improvePrompt();
      expect(optimizeImagePrompt).not.toHaveBeenCalled();
      expect(component.error()).toContain('too long');
    });

    it('drops an improvement of a prompt that has changed since', async () => {
      await open();
      const answer = new Subject<{ optimizedPrompt: string }>();
      optimizeImagePrompt.mockReturnValue(answer);
      component.setPrompt('Elara');
      const improving = component.improvePrompt();
      component.setPrompt('Mira');
      answer.next({ optimizedPrompt: 'Elara at dusk' });
      answer.complete();
      await improving;
      expect(component.prompt()).toBe('Mira');
    });

    it('drops an improvement when other elements were chosen meanwhile', async () => {
      await open();
      const answer = new Subject<{ optimizedPrompt: string }>();
      optimizeImagePrompt.mockReturnValue(answer);
      select('Elara');
      component.goToPromptStage();
      const improving = component.improvePrompt();
      component.goToSelectStage();
      select('Mira');
      answer.next({ optimizedPrompt: 'Elara at dusk' });
      answer.complete();
      await improving;
      component.goToPromptStage();
      expect(component.prompt()).toContain('Mira');
      expect(component.prompt()).not.toContain('Elara');
    });

    it('sends what to avoid to ComfyUI', async () => {
      const profile: PublicImageModelProfile = {
        ...mockProfiles[0],
        provider: PublicImageModelProfileProvider.Comfyui,
        supportsNegativePrompt: true,
      };
      await open();
      component.onProfileChange(profile);
      component.setPrompt('Elara');
      component.negativePrompt.set('blurry');
      component.generate();
      expect(generationService.startGeneration).toHaveBeenCalledWith(
        'testuser/test-project',
        expect.objectContaining({ negativePrompt: 'blurry' }),
        { forCover: undefined, providerType: 'comfyui' }
      );
    });
  });

  it('offers only the size of the workflow, and no field nothing reads', () => {
    component.onProfileChange({
      ...mockProfiles[0],
      provider: PublicImageModelProfileProvider.Comfyui,
      supportedSizes: ['auto'],
      defaultSize: 'auto',
    });
    expect(component.sizeOptions().map(size => size.value)).toEqual(['auto']);
    expect(component.takesNegativePrompt()).toBe(false);
  });

  describe('forCover mode', () => {
    beforeEach(async () => {
      await createDialog({ forCover: true });
      fixture.detectChanges();
    });

    it('should use portrait size for cover generation', () => {
      expect(component.selectedSize()).toBe('768x1344');
    });

    it.each([
      ['1024x1536', ['1024x1024', '1536x1024', '1024x1536', 'auto']],
      ['2:3@1K', ['1:1@1K', '16:9@1K', '9:16@1K', '2:3@1K', '2:3@4K']],
      ['1024x1024', ['1536x1024', '1024x1024']],
      ['auto', ['auto']],
    ])(
      'should take %s where the profile has no such size',
      async (upright, supportedSizes) => {
        await flushPromises();

        component.onProfileChange({
          ...mockProfiles[1],
          supportedSizes,
          defaultSize: supportedSizes[0],
        });
        fixture.detectChanges();

        expect(component.selectedSize()).toBe(upright);
      }
    );

    it('should auto-generate cover prompt from project info', () => {
      const prompt = component.prompt();
      expect(prompt).toContain('Test Project');
      expect(prompt).toContain('front cover image');
    });

    it('should pass forCover option to generation service', async () => {
      await flushPromises();
      // Select a profile to enable generation
      component.selectedProfile.set(mockProfiles[0]);
      component.generate();

      expect(generationService.startGeneration).toHaveBeenCalledWith(
        'testuser/test-project',
        expect.any(Object),
        { forCover: true, providerType: expect.any(String) }
      );
    });
  });

  describe('helper methods', () => {
    beforeEach(async () => {
      fixture.detectChanges();
      await flushPromises();
    });

    it('should get correct provider label', () => {
      expect(component.getProviderLabel('openai')).toBe('OpenAI');
      expect(component.getProviderLabel('openrouter')).toBe('OpenRouter');
      expect(component.getProviderLabel('stable-diffusion')).toBe(
        'Stable Diffusion'
      );
      expect(component.getProviderLabel('falai')).toBe('Fal.ai');
      expect(component.getProviderLabel('comfyui')).toBe('ComfyUI');
      expect(component.getProviderLabel('unknown')).toBe('unknown');
    });

    it('should get size label', () => {
      const label = component.getSizeLabel('1024x1024');
      expect(label).toBe('1024×1024 (1:1 Square)');
    });

    it('should get model name when profile is selected', () => {
      // Set up profile selection manually
      component.selectedProfile.set({
        id: 'profile-1',
        name: 'Test Profile',
        description: 'A test profile',
        provider: PublicImageModelProfileProvider.Openrouter,
        modelId: 'model-1',
        supportsImageInput: false,
        supportsNegativePrompt: false,
        supportsCustomResolutions: false,
        supportedSizes: ['1024x1024'],
        defaultSize: '1024x1024',
        enabled: true,
        sortOrder: 0,
        usesAspectRatioOnly: false,
        creditCost: 1,
      });

      const name = component.getModelName();
      expect(name).toBe('Test Profile');
    });

    it('should return model id when no profile selected', () => {
      component.selectedProfile.set(null);
      component.selectedModel.set('model-1');
      const name = component.getModelName();
      expect(name).toBe('model-1');
    });

    it('should return Default when no profile or model selected', () => {
      component.selectedProfile.set(null);
      component.selectedModel.set(null);
      const name = component.getModelName();
      expect(name).toBe('Default');
    });

    it('should truncate long prompts', () => {
      const longPrompt = 'a'.repeat(300);
      const truncated = component.truncatePrompt(longPrompt, 200);
      expect(truncated).toHaveLength(203); // 200 + '...'
      expect(truncated.endsWith('...')).toBe(true);
    });

    it('should not truncate short prompts', () => {
      const shortPrompt = 'short prompt';
      const result = component.truncatePrompt(shortPrompt, 200);
      expect(result).toBe(shortPrompt);
    });

    it('should format element data', () => {
      const data = { name: 'Test', value: 123 };
      const formatted = component.formatElementData(data);
      expect(formatted).toContain('"name"');
      expect(formatted).toContain('"Test"');
    });

    it('should return message for undefined element data', () => {
      const formatted = component.formatElementData(undefined);
      expect(formatted).toBe('No data available');
    });
  });

  describe('custom sizes', () => {
    const profileWithoutSizes: PublicImageModelProfile = {
      id: 'covers',
      name: 'Covers',
      description: null,
      provider: PublicImageModelProfileProvider.Openai,
      modelId: 'gpt-image-2.6-flare',
      supportsImageInput: true,
      supportsNegativePrompt: false,
      supportsCustomResolutions: false,
      supportedSizes: null,
      defaultSize: null,
      enabled: true,
      sortOrder: 0,
      usesAspectRatioOnly: false,
      creditCost: 1,
    };

    beforeEach(async () => {
      fixture.detectChanges();
      await flushPromises();
    });

    it('should load custom sizes on init', () => {
      expect(aiImageService.getCustomImageSizes).toHaveBeenCalled();
    });

    it('should start with default sizes only when no custom sizes', () => {
      component.customSizes.set([]);
      const options = component.sizeOptions();
      // Should have default sizes but no custom ones
      expect(options.length).toBeGreaterThan(0);
      expect(options.every(o => !o.isCustom)).toBe(true);
    });

    it('offers custom sizes only where the server accepts them', () => {
      component.customSizes.set([
        { id: 'banner', name: 'Banner', width: 1920, height: 640 },
        { id: 'poster', name: 'Poster', width: 1600, height: 2400 },
      ]);

      component.selectedProfile.set({
        ...profileWithoutSizes,
        supportedSizes: ['1024x1536', '1600x2400'],
      });
      expect(component.sizeOptions()).toEqual([
        { value: '1024x1536', label: '1024×1536', megapixels: '1.57' },
        {
          value: '1600x2400',
          label: '1600×2400 (Poster)',
          megapixels: '3.84',
          isCustom: true,
        },
      ]);

      component.selectedProfile.set(profileWithoutSizes);
      expect(
        component
          .sizeOptions()
          .filter(o => o.isCustom)
          .map(o => o.label)
      ).toEqual(['1920×640 (Banner)', '1600×2400 (Poster)']);
    });

    it('should merge custom sizes with default sizes', () => {
      component.selectedProfile.set(profileWithoutSizes);
      component.customSizes.set([
        { id: 'custom-1', name: 'My Custom Size', width: 1234, height: 5678 },
      ]);
      const options = component.sizeOptions();
      const customOption = options.find(o => o.isCustom);
      expect(customOption).toBeDefined();
      expect(customOption?.value).toBe('1234x5678');
      expect(customOption?.label).toContain('My Custom Size');
    });

    it('should filter out duplicate custom sizes that match defaults', () => {
      component.selectedProfile.set(profileWithoutSizes);
      // 1024x1024 is a default size
      component.customSizes.set([
        {
          id: 'duplicate',
          name: 'Duplicate Square',
          width: 1024,
          height: 1024,
        },
      ]);
      const options = component.sizeOptions();
      // Should not add a duplicate
      const squareOptions = options.filter(o => o.value === '1024x1024');
      expect(squareOptions).toHaveLength(1);
      expect(squareOptions[0].isCustom).toBeFalsy();
    });

    it('should get size label for custom size', () => {
      component.selectedProfile.set(profileWithoutSizes);
      component.customSizes.set([
        {
          id: 'custom-test',
          name: 'Test Size',
          width: 1111,
          height: 2222,
        },
      ]);
      const label = component.getSizeLabel('1111x2222');
      expect(label).toContain('Test Size');
    });

    it('should show sizes from selected profile supportedSizes', () => {
      // Set up a profile with specific supported sizes
      component.selectedProfile.set({
        id: 'profile-sizes',
        name: 'Test Profile',
        description: null,
        provider: PublicImageModelProfileProvider.Falai,
        modelId: 'test-model',
        supportsImageInput: false,
        supportsNegativePrompt: false,
        supportsCustomResolutions: false,
        supportedSizes: ['1024x1024', '1920x1080'],
        defaultSize: '1024x1024',
        enabled: true,
        sortOrder: 0,
        usesAspectRatioOnly: false,
        creditCost: 1,
      });
      component.customSizes.set([]);

      const options = component.sizeOptions();
      // Should only have the 2 sizes from the profile
      expect(options).toHaveLength(2);
      expect(options.map(o => o.value)).toContain('1024x1024');
      expect(options.map(o => o.value)).toContain('1920x1080');
    });

    it('should let the model choose the size when the profile allows it', () => {
      component.selectedProfile.set({
        id: 'openai-profile',
        name: 'Quick sketches',
        description: null,
        provider: PublicImageModelProfileProvider.Openai,
        modelId: 'gpt-image-2.6-flare',
        supportsImageInput: true,
        supportsNegativePrompt: false,
        supportsCustomResolutions: false,
        // The last one can't be read, neither here nor by the server
        supportedSizes: ['1024x1024', '1024x1536', 'auto', 'square'],
        defaultSize: 'auto',
        enabled: true,
        sortOrder: 0,
        usesAspectRatioOnly: false,
        creditCost: 1,
      });
      fixture.detectChanges();

      expect(component.sizeOptions()).toEqual([
        {
          value: '1024x1024',
          label: '1024×1024 (1:1 Square)',
          megapixels: '1.05',
        },
        { value: '1024x1536', label: '1024×1536', megapixels: '1.57' },
        {
          value: 'auto',
          label: 'Automatic (the model chooses)',
          megapixels: '-',
        },
      ]);
      component.selectedSize.set('auto');
      expect(component.getSelectedSizeLabel()).toBe(
        'Automatic (the model chooses)'
      );
    });

    it('should handle aspect ratio format sizes (e.g., 16:9@4K)', () => {
      // Set up a profile with aspect ratio sizes (like Nano Banana Pro)
      component.selectedProfile.set({
        id: 'aspect-ratio-profile',
        name: 'Aspect Ratio Profile',
        description: null,
        provider: PublicImageModelProfileProvider.Falai,
        modelId: 'aspect-model',
        supportsImageInput: false,
        supportsNegativePrompt: false,
        supportsCustomResolutions: false,
        supportedSizes: ['16:9@4K', '9:16@2K', '1:1@1K'],
        defaultSize: '16:9@4K',
        enabled: true,
        sortOrder: 0,
        usesAspectRatioOnly: false,
        creditCost: 1,
      });
      component.customSizes.set([]);

      const options = component.sizeOptions();
      expect(options).toHaveLength(3);
      // Aspect ratio sizes should have proper labels
      const wideOption = options.find(o => o.value === '16:9@4K');
      expect(wideOption).toBeDefined();
      expect(wideOption?.label).toBe('16:9 @ 4K');
      expect(wideOption?.megapixels).toBe('-'); // N/A for aspect ratio
    });

    it('should label scanned Fal.ai sizes with other resolutions or none', () => {
      component.selectedProfile.set({
        id: 'scanned-profile',
        name: 'Scanned Profile',
        description: null,
        provider: PublicImageModelProfileProvider.Falai,
        modelId: 'krea/v2/large/text-to-image',
        supportsImageInput: false,
        supportsNegativePrompt: false,
        supportsCustomResolutions: false,
        supportedSizes: ['1:1@512sq', '16:9@2k', '2.35:1'],
        defaultSize: '1:1@512sq',
        enabled: true,
        sortOrder: 0,
        usesAspectRatioOnly: true,
        creditCost: 1,
      });
      component.customSizes.set([
        { id: 'custom-1', name: 'Custom', width: 1234, height: 5678 },
      ]);

      const options = component.sizeOptions();
      expect(options.map(o => [o.value, o.label])).toEqual([
        ['1:1@512sq', '1:1 @ 512sq'],
        ['16:9@2k', '16:9 @ 2k'],
        ['2.35:1', '2.35:1'],
      ]);
    });

    it('should not add custom sizes for aspect ratio profiles', () => {
      // Set up an aspect ratio profile
      component.selectedProfile.set({
        id: 'aspect-profile',
        name: 'Aspect Profile',
        description: null,
        provider: PublicImageModelProfileProvider.Falai,
        modelId: 'aspect-model',
        supportsImageInput: false,
        supportsNegativePrompt: false,
        supportsCustomResolutions: false,
        supportedSizes: ['16:9@4K'],
        defaultSize: '16:9@4K',
        enabled: true,
        sortOrder: 0,
        usesAspectRatioOnly: false,
        creditCost: 1,
      });
      // Try to add custom sizes - they should be ignored for aspect ratio profiles
      component.customSizes.set([
        { id: 'custom-1', name: 'Custom', width: 1234, height: 5678 },
      ]);

      const options = component.sizeOptions();
      // Should only have the aspect ratio size, no custom dimension sizes
      expect(options).toHaveLength(1);
      expect(options[0].value).toBe('16:9@4K');
    });

    it('should fall back to defaults when profile has no supportedSizes', () => {
      component.selectedProfile.set({
        id: 'empty-profile',
        name: 'Empty Profile',
        description: null,
        provider: PublicImageModelProfileProvider.Openai,
        modelId: 'gpt-image-1',
        supportsImageInput: false,
        supportsNegativePrompt: false,
        supportsCustomResolutions: false,
        supportedSizes: [],
        defaultSize: null,
        enabled: true,
        sortOrder: 0,
        usesAspectRatioOnly: false,
        creditCost: 1,
      });
      component.customSizes.set([]);

      const options = component.sizeOptions();
      // Should fall back to defaultSizeOptions
      expect(options).toHaveLength(component.defaultSizeOptions.length);
    });

    it('should parse dimension sizes not in defaults', () => {
      component.selectedProfile.set({
        id: 'custom-dim-profile',
        name: 'Custom Dim Profile',
        description: null,
        provider: PublicImageModelProfileProvider.Falai,
        modelId: 'custom-model',
        supportsImageInput: false,
        supportsNegativePrompt: false,
        supportsCustomResolutions: false,
        supportedSizes: ['1234x5678'], // Not in defaults
        defaultSize: '1234x5678',
        enabled: true,
        sortOrder: 0,
        usesAspectRatioOnly: false,
        creditCost: 1,
      });
      component.customSizes.set([]);

      const options = component.sizeOptions();
      expect(options).toHaveLength(1);
      expect(options[0].value).toBe('1234x5678');
      expect(options[0].label).toBe('1234×5678');
      // Megapixels: 1234 * 5678 = 7,006,652 ≈ 7.01 MP
      expect(Number.parseFloat(options[0].megapixels)).toBeCloseTo(7.01, 1);
    });
  });

  describe('worldbuilding elements selection', () => {
    // The worldbuilding selection is now handled by the WorldbuildingElementSelectorComponent
    // These tests verify that the dialog component correctly handles selection changes
    // and includes them in generation requests

    beforeEach(async () => {
      fixture.detectChanges();
      await flushPromises();
    });

    it('should include worldbuilding context in generation request', () => {
      // Set up selection
      const mockSelection: WorldbuildingElementSelection[] = [
        {
          id: 'el-1',
          name: 'Hero',
          type: 'character',
          typeLabel: 'Character',
          includeReference: true,
          includeDescription: true,
          includeData: true,
          hasImage: true,
          description: 'A brave hero',
          data: { Occupation: 'Knight' },
        },
      ];

      component.onWorldbuildingSelectionChange({ elements: mockSelection });
      component.setPrompt('Test prompt');

      component.generate();

      expect(generationService.startGeneration).toHaveBeenCalledWith(
        'testuser/test-project',
        expect.objectContaining({
          worldbuildingContext: [
            expect.objectContaining({
              elementId: 'el-1',
              name: 'Hero',
              type: 'Character',
              data: { description: 'A brave hero', Occupation: 'Knight' },
            }),
          ],
        }),
        expect.any(Object)
      );
    });

    it('should not include worldbuilding context when no elements selected', () => {
      component.setPrompt('Test prompt');
      component.generate();

      expect(generationService.startGeneration).toHaveBeenCalledWith(
        'testuser/test-project',
        expect.objectContaining({
          worldbuildingContext: undefined,
        }),
        expect.any(Object)
      );
    });
  });

  describe('navigation', () => {
    beforeEach(async () => {
      fixture.detectChanges();
      await flushPromises();
    });

    it('should allow going back when job is completed', () => {
      const completedJob: GenerationJob = {
        id: 'job-123',
        projectKey: 'test',
        request: {
          prompt: 'test',
          profileId: 'profile-1',
          size: '1024x1024',
        },
        status: 'completed',
        message: 'Done',
        images: [],
        createdAt: new Date(),
        savedMediaIds: [],
      };
      generationService.getJob.mockReturnValue(completedJob);

      component.generate();
      expect(component.stage()).toBe('generating');

      component.goBack();
      expect(component.stage()).toBe('edit-prompt');
      expect(component.currentJobId()).toBeNull();
    });

    it('should not allow going back during active generation', () => {
      const activeJob: GenerationJob = {
        id: 'job-123',
        projectKey: 'test',
        request: {
          prompt: 'test',
          profileId: 'profile-1',
          size: '1024x1024',
        },
        status: 'generating',
        message: 'Generating...',
        images: [],
        createdAt: new Date(),
        savedMediaIds: [],
      };
      generationService.getJob.mockReturnValue(activeJob);

      component.generate();

      component.goBack();
      expect(component.stage()).toBe('generating'); // Should stay on generating
    });

    it('should correctly report when back is disabled', () => {
      const activeJob: GenerationJob = {
        id: 'job-123',
        projectKey: 'test',
        request: {
          prompt: 'test',
          profileId: 'profile-1',
          size: '1024x1024',
        },
        status: 'generating',
        message: 'Generating...',
        images: [],
        createdAt: new Date(),
        savedMediaIds: [],
      };
      generationService.getJob.mockReturnValue(activeJob);

      component.generate();

      expect(component.isBackDisabled()).toBe(true);
    });

    it('should compute stepperIndex based on stage', () => {
      expect(component.stage()).toBe('select-elements');
      expect(component.stepperIndex()).toBe(0);

      component.goToPromptStage();
      expect(component.stepperIndex()).toBe(1);

      component.generate();
      expect(component.stepperIndex()).toBe(2);
    });

    it('should handle onStepChange to select-elements', () => {
      component.goToPromptStage();
      expect(component.stage()).toBe('edit-prompt');

      component.onStepChange({ selectedIndex: 0 });
      expect(component.stage()).toBe('select-elements');
    });

    it('should handle onStepChange to edit-prompt with profile selected', () => {
      expect(component.selectedProfile()).toBeTruthy();
      expect(component.stage()).toBe('select-elements');

      component.onStepChange({ selectedIndex: 1 });
      expect(component.stage()).toBe('edit-prompt');
    });

    it('should prevent navigating to generating stage (index 2) directly', () => {
      component.goToPromptStage();
      expect(component.stage()).toBe('edit-prompt');
      expect(component.canNavigateToGenerate()).toBe(false);

      // Try to click on generation step directly - should stay on edit-prompt
      component.onStepChange({ selectedIndex: 2 });
      expect(component.stage()).toBe('edit-prompt');
    });

    it('should reach the prompt from the step header without a profile', () => {
      component.selectedProfile.set(null);

      component.onStepChange({ selectedIndex: 1 });
      expect(component.stage()).toBe('edit-prompt');
      expect(component.canGenerate()).toBe(false);
    });

    it('should compute canNavigateToGenerate based on stage', () => {
      expect(component.stage()).toBe('select-elements');
      expect(component.canNavigateToGenerate()).toBe(false);

      component.generate();
      expect(component.stage()).toBe('generating');
      expect(component.canNavigateToGenerate()).toBe(true);
    });

    it('should compute isGenerationActive correctly', () => {
      expect(component.isGenerationActive()).toBe(false);

      // Start generation
      const activeJob: GenerationJob = {
        id: 'job-123',
        projectKey: 'test',
        request: {
          prompt: 'test',
          profileId: 'profile-1',
          size: '1024x1024',
        },
        status: 'generating',
        message: 'Generating...',
        images: [],
        createdAt: new Date(),
        savedMediaIds: [],
      };
      generationService.getJob.mockReturnValue(activeJob);
      component.generate();

      expect(component.isGenerationActive()).toBe(true);
    });

    it('should prevent navigation during active generation', () => {
      const activeJob: GenerationJob = {
        id: 'job-123',
        projectKey: 'test',
        request: {
          prompt: 'test',
          profileId: 'profile-1',
          size: '1024x1024',
        },
        status: 'generating',
        message: 'Generating...',
        images: [],
        createdAt: new Date(),
        savedMediaIds: [],
      };
      generationService.getJob.mockReturnValue(activeJob);
      component.generate();
      expect(component.stage()).toBe('generating');
      expect(component.isGenerationActive()).toBe(true);

      // The component's MatSnackBarModule import shadows the mock above
      const snackSpy = vi.spyOn(component['snackBar'], 'open');

      // Try to go back - should stay on generating
      component.onStepChange({ selectedIndex: 0 });
      expect(component.stage()).toBe('generating');
      expect(snackSpy).toHaveBeenCalledOnce();
    });

    it('should not ask to wait when the dialog itself moves to the generate step', () => {
      vi.spyOn(component, 'isGenerationActive').mockReturnValue(true);
      const snackSpy = vi.spyOn(component['snackBar'], 'open');
      component.stage.set('generating');

      component.onStepChange({ selectedIndex: 2 });

      expect(snackSpy).not.toHaveBeenCalled();
    });
  });

  describe('error handling', () => {
    it('should handle status loading error', async () => {
      // Reset and recreate with undefined status
      TestBed.resetTestingModule();

      const failingAiService = {
        getImageGenerationStatus: vi.fn().mockReturnValue(of(null)),
      };

      await TestBed.configureTestingModule({
        imports: [translocoTestProvider(), ImageGenerationDialogComponent],
        providers: [
          provideZonelessChangeDetection(),
          { provide: MatDialogRef, useValue: dialogRef },
          { provide: MAT_DIALOG_DATA, useValue: mockDialogData },
          { provide: AIImageGenerationService, useValue: failingAiService },
          { provide: ImageGenerationService, useValue: generationService },
          { provide: ImageProfilesService, useValue: imageProfilesService },
          { provide: ProjectStateService, useValue: projectState },
          { provide: WorldbuildingService, useValue: worldbuildingService },
          { provide: MatSnackBar, useValue: snackBar },
          { provide: Clipboard, useValue: { copy } },
          provideRouter([]),
          { provide: UnifiedUserService, useValue: { currentUser } },
          {
            provide: AITextGenerationService,
            useValue: { optimizeImagePrompt },
          },
          {
            provide: SystemConfigService,
            useValue: {
              isAiImagePromptEnabled: canImprove,
              refreshSystemFeatures,
            },
          },
        ],
      }).compileComponents();

      const newFixture = TestBed.createComponent(
        ImageGenerationDialogComponent
      );
      newFixture.detectChanges();
      await flushPromises();

      // Status should be null/undefined
      expect(newFixture.componentInstance.status()).toBeFalsy();
    });

    it('should show snackbar when generation continues in background', async () => {
      fixture.detectChanges();
      await flushPromises();

      const activeJob: GenerationJob = {
        id: 'job-123',
        projectKey: 'test',
        request: {
          prompt: 'test',
          profileId: 'profile-1',
          size: '1024x1024',
        },
        status: 'generating',
        message: 'Generating...',
        images: [],
        createdAt: new Date(),
        savedMediaIds: [],
      };
      generationService.getJob.mockReturnValue(activeJob);
      component.generate();

      const snackSpy = vi.spyOn(
        (component as unknown as { snackBar: { open: () => unknown } })
          .snackBar,
        'open'
      );
      component.cancel();

      expect(snackSpy).toHaveBeenCalledWith(
        'Generation will continue in the background. Check Media tab for results.',
        expect.anything(),
        expect.anything()
      );

      // Dialog should close even during active generation
      expect(dialogRef.close).toHaveBeenCalledWith({ saved: false });
    });

    it('should not close dialog when saveAndClose with no image', async () => {
      fixture.detectChanges();
      await flushPromises();

      const emptyJob: GenerationJob = {
        id: 'job-123',
        projectKey: 'test',
        request: {
          prompt: 'test',
          profileId: 'profile-1',
          size: '1024x1024',
        },
        status: 'completed',
        message: 'Done',
        images: [],
        createdAt: new Date(),
        savedMediaIds: [],
      };
      generationService.getJob.mockReturnValue(emptyJob);
      component.generate();

      await component.saveAndClose();

      // Should not close dialog when no image is selected
      expect(dialogRef.close).not.toHaveBeenCalled();
    });
  });

  it('should have nothing to let go of when no image was asked for', () => {
    fixture.detectChanges();

    fixture.destroy();

    expect(generationService.release).not.toHaveBeenCalled();
  });

  describe('trying a failed job again', () => {
    const failed: GenerationJob = {
      id: 'job-1',
      projectKey: 'testuser/test-project',
      request: {
        prompt: 'A harbour in fog',
        profileId: 'profile-2',
        size: '1024x1536',
        n: 4,
        quality: ImageGenerateRequestQuality.Hd,
        negativePrompt: 'people',
      },
      status: 'failed',
      message: 'Generation failed',
      error: 'No credit left',
      images: [],
      createdAt: new Date(),
      savedMediaIds: [],
    };

    beforeEach(async () => {
      imageProfilesService.listImageProfiles.mockReturnValue(
        of(
          ['profile-1', 'profile-2'].map(id => ({
            ...mockProfiles[0],
            id,
            supportedSizes: ['1024x1024', '1024x1536'],
          }))
        ) as never
      );
      await createDialog({ retryOf: failed });
      fixture.detectChanges();
      await flushPromises();
      fixture.detectChanges();
    });

    it('should start with what was asked for', () => {
      expect(component.prompt()).toBe('A harbour in fog');
      expect(component.selectedProfile()?.id).toBe('profile-2');
      expect(component.selectedSize()).toBe('1024x1536');
      expect(component.imageCount()).toBe(4);
      expect(component.quality()).toBe('hd');
      expect(component.negativePrompt()).toBe('people');
    });

    it('should not send an image that was switched off', async () => {
      const element = (elementId: string, role: WorldbuildingContextRole) => ({
        elementId,
        name: elementId,
        type: 'Character',
        role,
        data: {},
      });
      await createDialog({
        retryOf: {
          ...failed,
          request: {
            ...failed.request,
            worldbuildingContext: [
              element('ada', WorldbuildingContextRole.Reference),
              element('ben', WorldbuildingContextRole.Subject),
            ],
          },
        },
      });

      expect(component.withoutReferenceIds).toEqual(['ben']);
    });

    it('should keep the failed one until images are asked for again', () => {
      expect(generationService.removeJob).not.toHaveBeenCalled();

      component.generate();

      expect(generationService.startGeneration).toHaveBeenCalledOnce();
      expect(generationService.removeJob).toHaveBeenCalledExactlyOnceWith(
        'job-1'
      );
    });
  });

  describe('the prompt for the chosen elements', () => {
    function element(
      name: string,
      data: Record<string, string | true> = {}
    ): WorldbuildingElementSelection {
      return {
        id: name,
        name,
        type: 'WORLDBUILDING',
        schemaId: 'character-v1',
        typeLabel: 'Character',
        hasImage: false,
        data,
        includeReference: false,
        includeDescription: true,
        includeData: true,
      };
    }

    const ada = element('Ada', { Hair: 'red' });
    const ben = element('Ben', { Hair: 'black' });

    const choose = (...elements: WorldbuildingElementSelection[]) =>
      component.onWorldbuildingSelectionChange({ elements });

    const find = (testId: string) =>
      (fixture.nativeElement as HTMLElement).querySelector<HTMLElement>(
        `[data-testid="${testId}"]`
      );

    beforeEach(async () => {
      await createDialog({});
      fixture.detectChanges();
      await flushPromises();
      fixture.detectChanges();
    });

    it('should have a line for each fact', () => {
      choose({
        ...element('Ada', { 'Full Name': 'Ada', Hair: 'red', Retired: true }),
        description: 'A sailor from Port Vane.',
      });

      expect(component.prompt()).toBe(
        'Ada\nA sailor from Port Vane.\nHair: red\nRetired'
      );
    });

    it('should leave out what is switched off', () => {
      choose({
        ...ada,
        description: 'A sailor from Port Vane.',
        includeDescription: false,
        includeData: false,
      });

      expect(component.prompt()).toBe('Ada');
    });

    it('should describe the one that is chosen now, not the one before', () => {
      choose(ada);
      component.goToPromptStage();
      component.generate();
      component.goBack();
      component.goToSelectStage();

      choose(ben);
      component.onStepChange({ selectedIndex: 1 });

      expect(component.stage()).toBe('edit-prompt');
      expect(component.prompt()).toBe('Ben\nHair: black');
      expect(component.canFillIn()).toBe(false);
    });

    it('should describe them all', () => {
      choose(ada, ben);

      expect(component.prompt()).toBe(
        'Create a scene combining the following elements:\n\nAda\nHair: red\n\nBen\nHair: black'
      );
    });

    it('should keep a text that a person changed, and offer to fill it in again', () => {
      choose(ada);
      component.setPrompt('Ada in the rain');
      fixture.detectChanges();
      expect(find('image-gen-prompt-kept')).toBeNull();

      choose(ben);
      fixture.detectChanges();
      expect(component.prompt()).toBe('Ada in the rain');
      expect(find('image-gen-prompt-kept')?.textContent).toBe(
        'This was written before you chose these elements.'
      );

      find('image-gen-fill-in-button')?.click();
      fixture.detectChanges();
      expect(component.prompt()).toBe('Ben\nHair: black');
      expect(find('image-gen-prompt-kept')).toBeNull();
      expect(find('image-gen-fill-in-button')).toBeNull();

      find('image-gen-undo-button')?.click();
      fixture.detectChanges();
      expect(component.prompt()).toBe('Ada in the rain');
      expect(find('image-gen-undo-button')).toBeNull();
    });

    it('should bring back what a person wrote after yet another choice', () => {
      choose(ada);
      component.setPrompt('Ada in the rain');
      component.fillInPrompt();
      choose(ben);
      expect(component.prompt()).toBe('Ben\nHair: black');

      component.undo();
      expect(component.prompt()).toBe('Ada in the rain');
      expect(component.isAboutFormerChoice()).toBe(true);
    });

    it('should undo an improvement with a text for the present choice', async () => {
      optimizeImagePrompt.mockReturnValue(
        of({ optimizedPrompt: 'Portrait, red hair, dusk' })
      );
      choose(ada);
      await component.improvePrompt();
      fixture.detectChanges();
      expect(component.prompt()).toBe('Portrait, red hair, dusk');
      expect(find('image-gen-fill-in-button')).toBeNull();

      choose(ben);
      fixture.detectChanges();
      expect(component.prompt()).toBe('Portrait, red hair, dusk');
      expect(find('image-gen-prompt-kept')).not.toBeNull();
      expect(find('image-gen-fill-in-button')).not.toBeNull();

      find('image-gen-undo-button')?.click();
      expect(component.prompt()).toBe('Ben\nHair: black');
    });

    it('should offer no undo once a person has changed the text', () => {
      choose(ada);
      component.setPrompt('Ada in the rain');
      component.fillInPrompt();
      component.setPrompt('Ada in the snow');

      expect(component.canUndo()).toBe(false);
      component.undo();
      expect(component.prompt()).toBe('Ada in the snow');
    });

    it('should fill in a prompt that a person has emptied', () => {
      choose(ada);
      component.goToPromptStage();
      component.setPrompt(' ');
      component.goToSelectStage();
      component.goToPromptStage();

      expect(component.prompt()).toBe('Ada\nHair: red');

      component.setPrompt('');
      component.fillInPrompt();
      expect(component.prompt()).toBe('Ada\nHair: red');
      expect(component.canUndo()).toBe(false);
    });

    it('should follow a new choice after a failed job about another one', async () => {
      await createDialog({
        retryOf: { request: { prompt: 'Ada\nHair: red' } } as GenerationJob,
      });
      choose(ada);
      expect(component.canFillIn()).toBe(false);

      choose(ben);

      expect(component.prompt()).toBe('Ben\nHair: black');
    });

    it('should not take the place of a text that the dialog was opened with', async () => {
      await createDialog({ prompt: 'A harbour in fog' });
      choose(ada);

      expect(component.prompt()).toBe('A harbour in fog');
      expect(component.canFillIn()).toBe(true);
      expect(component.isAboutFormerChoice()).toBe(false);
    });

    describe('what the server tells the model beside it', () => {
      const facts = () => {
        component.generate();
        return generationService.startGeneration.mock.lastCall?.[1].worldbuildingContext?.map(
          ({ data }) => data
        );
      };

      it('should be nothing that the prompt was filled in with', () => {
        choose({ ...ada, description: 'A sailor from Port Vane.' }, ben);

        expect(facts()).toEqual([{}, {}]);
      });

      it('should not be a line that a person took out', () => {
        choose({ ...ada, description: 'A sailor from Port Vane.' });
        component.setPrompt('Ada, at sea\nA sailor from Port Vane.');

        expect(facts()).toEqual([{}]);
      });

      it('should be what a text of their own leaves out', () => {
        choose(ada, ben);
        component.setPrompt('Ada in the rain\n\nBen\nHair: grey');

        expect(facts()).toEqual([{ Hair: 'red' }, {}]);
      });
    });

    it('should add them to the text for a cover', async () => {
      await createDialog({ forCover: true });
      const cover = component.prompt();
      expect(cover).toMatch(/"Test Project"\..+\nA test project$/);

      choose(ada);
      expect(component.prompt()).toBe(`${cover}\n\nAda\nHair: red`);

      choose();
      expect(component.prompt()).toBe(cover);
    });

    it('should cut long texts to what the server accepts, and keep the short ones', () => {
      const notes = 'She went to sea. '.repeat(600);
      choose(
        element('Ada', { Hair: 'red', Notes: notes }),
        element('Ben', { Notes: notes, Hair: 'black' })
      );

      const prompt = component.prompt();
      expect(prompt.length).toBeLessThanOrEqual(16_000);
      expect(prompt.length).toBeGreaterThan(15_900);
      expect(prompt).toMatch(/Ada\nHair: red\nNotes: She went .+…\n\nBen\n/);
      expect(prompt).toMatch(/Notes: She went .+…\nHair: black$/);
      expect(find('image-gen-prompt-input')?.getAttribute('maxlength')).toBe(
        '16000'
      );
    });
  });

  describe('double clicks', () => {
    const click = (testId: string, detail: number) =>
      (fixture.nativeElement as HTMLElement)
        .querySelector(`[data-testid="${testId}"]`)
        ?.dispatchEvent(new MouseEvent('click', { bubbles: true, detail }));

    beforeEach(async () => {
      fixture.detectChanges();
      await flushPromises();
      fixture.detectChanges();
    });

    it('should not generate with the second click on Next', () => {
      click('image-gen-next-button', 1);
      fixture.detectChanges();
      click('image-gen-generate-button', 2);
      expect(generationService.startGeneration).not.toHaveBeenCalled();

      click('image-gen-generate-button', 1);
      expect(generationService.startGeneration).toHaveBeenCalledTimes(1);
    });

    it('should not have the button that closes the dialog in the place of Generate', () => {
      component.generate();
      fixture.detectChanges();

      const buttons = (
        fixture.nativeElement as HTMLElement
      ).querySelectorAll<HTMLButtonElement>(
        '[data-testid="image-gen-dialog-actions"] button'
      );
      const last = [...buttons].at(-1);
      expect(last?.dataset['testid']).toBe('image-gen-use-image-button');
      expect(last?.disabled).toBe(true);
    });
  });

  describe('getElementIcon', () => {
    beforeEach(async () => {
      fixture.detectChanges();
      await flushPromises();
    });

    it("should use the icon of the element's template", () => {
      worldbuildingService.getSchemaIcon.mockReturnValue('pets');
      expect(component.getElementIcon('creature-v1')).toBe('pets');
      expect(worldbuildingService.getSchemaIcon).toHaveBeenCalledWith(
        'creature-v1'
      );
    });
  });

  const hero = {
    id: 'hero',
    name: 'Hero',
    type: 'WORLDBUILDING',
    schemaId: 'character-v1',
    typeLabel: 'Character',
    hasImage: true,
    imageUrl: 'media://img-hero.png',
    includeReference: true,
    includeDescription: false,
    includeData: false,
  };

  it('should preview reference pictures from their resolved address', async () => {
    const resolve = vi
      .spyOn(TestBed.inject(AppearanceService), 'resolveImageReference')
      .mockResolvedValue('blob:hero');

    component.onWorldbuildingSelectionChange({ elements: [hero] });
    await flushPromises();
    component.onWorldbuildingSelectionChange({ elements: [hero] });
    await flushPromises();

    expect(component.referencePreviews()).toEqual({
      'media://img-hero.png': 'blob:hero',
    });
    expect(resolve).toHaveBeenCalledExactlyOnceWith(
      'media://img-hero.png',
      'testuser',
      'test-project'
    );
  });

  describe('models that take no reference images', () => {
    const query = (selector: string) =>
      (fixture.nativeElement as HTMLElement).querySelector(selector);
    const hint = () =>
      query('[data-testid="image-gen-profile-hint"]')?.textContent.trim();

    async function open(...supportsImageInput: boolean[]): Promise<void> {
      imageProfilesService.listImageProfiles.mockReturnValue(
        of(
          supportsImageInput.map((supports, index) => ({
            ...mockProfiles[0],
            id: `profile-${index}`,
            supportsImageInput: supports,
          }))
        ) as never
      );
      await createDialog({});
      vi.spyOn(
        TestBed.inject(AppearanceService),
        'resolveImageReference'
      ).mockResolvedValue('blob:hero');
      fixture.detectChanges();
      await flushPromises();
      component.onWorldbuildingSelectionChange({ elements: [hero] });
      component.goToPromptStage();
      await flushPromises();
      fixture.detectChanges();
    }

    it('should be told apart from those that do', async () => {
      await open(false, true);

      expect(component.canUseReferences()).toBe(true);
      expect(hint()).toMatch(
        /This model can't use reference images, so it only gets the text\.$/
      );
      expect(query('.image-preview-trigger')).toBeNull();

      component.onProfileChange(component.profiles()[1]);
      fixture.detectChanges();

      expect(hint()).toMatch(/Can use reference images$/);
      expect(query('.image-preview-trigger')).not.toBeNull();
    });

    it('should not be mentioned when there is no image to send', async () => {
      await open(false, true);

      component.onWorldbuildingSelectionChange({
        elements: [{ ...hero, includeReference: false }],
      });
      fixture.detectChanges();

      expect(hint()).toBe('');
    });

    it.each([true, false])(
      'should be told apart when there is only one model: %s',
      async supports => {
        await open(supports);

        expect(component.canUseReferences()).toBe(supports);
        expect(query('.single-profile-info')?.textContent).toMatch(
          supports ? /Can use reference images/ : /^\s*Test Profile 1\s*$/
        );
      }
    );
  });

  describe('getAspectRatioPreview', () => {
    beforeEach(async () => {
      fixture.detectChanges();
      await flushPromises();
    });

    // ratio = width/height; >= 1 → width=16, height=Math.round(16/ratio)
    // ratio < 1 → width=Math.round(16*ratio), height=16
    it.each<{
      title: string;
      aspectRatio: string;
      expected: { width: number; height: number };
    }>([
      {
        title: 'should parse a plain ratio like "16:9"',
        aspectRatio: '16:9',
        expected: { width: 16, height: 9 },
      },
      {
        title: 'should parse a square ratio "1:1"',
        aspectRatio: '1:1',
        expected: { width: 16, height: 16 },
      },
      {
        title: 'should parse a portrait ratio "9:16"',
        aspectRatio: '9:16',
        expected: { width: 9, height: 16 },
      },
      {
        title: 'should parse a ratio with resolution like "16:9@4K"',
        aspectRatio: '16:9@4K',
        expected: { width: 16, height: 9 },
      },
      {
        title: 'should parse a non-K resolution like "9:16@512sq"',
        aspectRatio: '9:16@512sq',
        expected: { width: 9, height: 16 },
      },
      {
        title: 'should parse a decimal ratio like "2.35:1"',
        aspectRatio: '2.35:1',
        expected: { width: 16, height: 7 },
      },
      {
        title: 'should parse a dimension format like "1920x1080"',
        aspectRatio: '1920x1080',
        expected: { width: 16, height: 9 },
      },
      {
        title: 'should return square for unknown format',
        aspectRatio: 'unknown',
        expected: { width: 16, height: 16 },
      },
    ])('$title', ({ aspectRatio, expected }) => {
      const result = component.getAspectRatioPreview(aspectRatio);
      expect(result).toEqual(expected);
    });
  });
});
