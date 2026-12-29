import { Clipboard } from '@angular/cdk/clipboard';
import { CommonModule } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  type OnDestroy,
  type OnInit,
  signal,
  viewChild,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import {
  MAT_DIALOG_DATA,
  MatDialogModule,
  MatDialogRef,
} from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatSelectModule } from '@angular/material/select';
import { MatSnackBar, MatSnackBarModule } from '@angular/material/snack-bar';
import { type MatStepper, MatStepperModule } from '@angular/material/stepper';
import { MatTooltipModule } from '@angular/material/tooltip';
import { RouterLink } from '@angular/router';
import { TranslocoModule, TranslocoService } from '@jsverse/transloco';
import { LocalStorageService } from '@services/local/local-storage.service';
import { formatWorldbuildingFields } from '@utils/worldbuilding.utils';
import { firstValueFrom } from 'rxjs';

import { AIImageGenerationService } from '../../../api-client/api/ai-image-generation.service';
import { AITextGenerationService } from '../../../api-client/api/ai-text-generation.service';
import { ImageProfilesService } from '../../../api-client/api/image-profiles.service';
import {
  type CustomImageSize,
  type GeneratedImage,
  type ImageGenerateRequest,
  ImageGenerateRequestQuality,
  ImageGenerateRequestStyle,
  type ImageGenerateResponse,
  type ImageGenerationStatus,
  ImageProviderType,
  type PublicImageModelProfile,
  PublicImageModelProfileProvider,
  type WorldbuildingContext,
  WorldbuildingContextRole,
} from '../../../api-client/model/models';
import {
  type SelectionChangeEvent,
  type WorldbuildingElementSelection,
  WorldbuildingElementSelectorComponent,
} from '../../components/worldbuilding-element-selector/worldbuilding-element-selector.component';
import {
  type GenerationJob,
  ImageGenerationService,
} from '../../services/ai/image-generation.service';
import { LoggerService } from '../../services/core/logger.service';
import { SystemConfigService } from '../../services/core/system-config.service';
import { ProjectStateService } from '../../services/project/project-state.service';
import { UnifiedUserService } from '../../services/user/unified-user.service';
import { AppearanceService } from '../../services/worldbuilding/appearance.service';
import { WorldbuildingService } from '../../services/worldbuilding/worldbuilding.service';

export interface ImageGenerationDialogData {
  /** Pre-fill prompt */
  prompt?: string;
  /** Pre-selected worldbuilding element IDs */
  selectedElementIds?: string[];
  /** Whether this is for cover generation (affects sizing) */
  forCover?: boolean;
}

export interface ImageGenerationDialogResult {
  /** Whether user confirmed/saved the image */
  saved: boolean;
  /** The generated image data (base64 or URL) */
  imageData?: string;
  /**
   * The project media item the generator saved this image as, when known.
   * Callers that store a reference should use it rather than saving the
   * image a second time.
   */
  mediaId?: string;
  /** The generation response */
  response?: ImageGenerateResponse;
}

/** The most text the server takes when it improves a prompt. */
const MAX_IMPROVE_LENGTH = 10_000;

type DialogStage = 'select-elements' | 'edit-prompt' | 'generating';

/**
 * An aspect-ratio size: "16:9", "2.35:1", or with a resolution "16:9@4K" /
 * "1:1@512sq". Groups: 1 ratio, 2 width part, 3 height part, 4 resolution.
 */
const ASPECT_RATIO_SIZE_PATTERN =
  /^((\d+(?:\.\d+)?):(\d+(?:\.\d+)?))(?:@([A-Za-z0-9]+))?$/;

@Component({
  selector: 'app-image-generation-dialog',
  templateUrl: './image-generation-dialog.component.html',
  styleUrls: ['./image-generation-dialog.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(window:focus)': 'onWindowFocus()' },
  imports: [
    CommonModule,
    MatDialogModule,
    MatButtonModule,
    MatButtonToggleModule,
    MatFormFieldModule,
    MatInputModule,
    MatSelectModule,
    MatIconModule,
    MatProgressBarModule,
    MatProgressSpinnerModule,
    MatStepperModule,
    MatTooltipModule,
    MatSnackBarModule,
    RouterLink,
    TranslocoModule,
    WorldbuildingElementSelectorComponent,
  ],
})
export class ImageGenerationDialogComponent implements OnInit, OnDestroy {
  private readonly dialogRef = inject(
    MatDialogRef<ImageGenerationDialogComponent>
  );
  protected readonly data = inject<ImageGenerationDialogData>(MAT_DIALOG_DATA);
  private readonly aiImageService = inject(AIImageGenerationService);
  private readonly imageProfilesService = inject(ImageProfilesService);
  private readonly aiTextService = inject(AITextGenerationService);
  private readonly systemConfig = inject(SystemConfigService);
  private readonly userService = inject(UnifiedUserService);
  private readonly clipboard = inject(Clipboard);
  private readonly generationService = inject(ImageGenerationService);
  private readonly projectState = inject(ProjectStateService);
  private readonly worldbuildingService = inject(WorldbuildingService);
  private readonly appearanceService = inject(AppearanceService);
  private readonly snackBar = inject(MatSnackBar);
  private readonly logger = inject(LoggerService);
  private readonly transloco = inject(TranslocoService);
  private readonly localStorage = inject(LocalStorageService);

  // Stepper reference for programmatic control
  readonly stepper = viewChild<MatStepper>('stepper');

  // Provider type constants for template
  readonly ImageProviderType = ImageProviderType;

  // Dialog stage: 'select-elements' | 'edit-prompt' | 'generating'
  readonly stage = signal<DialogStage>('select-elements');

  // Stepper index computed from stage
  readonly stepperIndex = computed(() => {
    switch (this.stage()) {
      case 'select-elements':
        return 0;
      case 'edit-prompt':
        return 1;
      case 'generating':
        return 2;
      default:
        return 0;
    }
  });

  // Status & loading states
  readonly isLoadingStatus = signal(true);
  readonly isLoadingProfiles = signal(false);
  readonly error = signal<string | null>(null);

  // Image model profiles for simplified selection
  readonly profiles = signal<PublicImageModelProfile[]>([]);
  readonly selectedProfile = signal<PublicImageModelProfile | null>(null);

  // Current generation job (when in generating stage)
  readonly currentJobId = signal<string | null>(null);
  readonly currentJob = computed(() => {
    const jobId = this.currentJobId();
    if (!jobId) return null;
    return this.generationService.getJob(jobId) ?? null;
  });

  // Provider status (used to check if image generation is available)
  readonly status = signal<ImageGenerationStatus | null>(null);

  // Form state (provider and model are set from profile)
  readonly prompt = signal<string>(this.data.prompt || '');
  readonly selectedProvider = signal<ImageProviderType | null>(null);
  readonly selectedModel = signal<string | null>(null);
  readonly imageCount = signal<number>(1);
  readonly selectedSize = signal<string>('1024x1024');
  readonly quality = signal<ImageGenerateRequestQuality>(
    ImageGenerateRequestQuality.Standard
  );
  readonly style = signal<ImageGenerateRequestStyle>(
    ImageGenerateRequestStyle.Vivid
  );
  readonly negativePrompt = signal<string>('');

  readonly takesNegativePrompt = computed(
    () => this.selectedProfile()?.supportsNegativePrompt ?? false
  );

  // Selected worldbuilding elements (from selector component)
  readonly selectedWorldbuildingElements = signal<
    WorldbuildingElementSelection[]
  >([]);

  /** Loadable address of each selected element's picture, by its reference. */
  readonly referencePreviews = signal<Record<string, string | null>>({});

  // Auto-generated prompt based on selections
  readonly autoPrompt = computed(() => this.buildAutoPrompt());

  /** What this dialog last wrote into the prompt, and what it built on. */
  private composedPrompt: { base: string; text: string } | null = null;

  /** Whether the server has a text model that can rewrite the prompt. */
  readonly canImprovePrompt = this.systemConfig.isAiImagePromptEnabled;
  readonly isImprovingPrompt = signal(false);
  /** Text AI is switched on, but the server can't use it as it is set up. */
  private readonly improveUnavailable = signal(false);
  readonly needsTextSetup = computed(
    () => !this.canImprovePrompt() || this.improveUnavailable()
  );

  /** Admins get links to the settings, everyone else is told to ask one. */
  readonly isAdmin = computed(
    () => this.userService.currentUser()?.isAdmin === true
  );
  /** An admin has opened the settings, which may change what is offered. */
  private setupOpened = false;

  private readonly improvement = signal<{ from: string; to: string } | null>(
    null
  );
  /** Undo is offered until the improved prompt is edited. */
  readonly canUndoImprovement = computed(
    () => this.improvement()?.to === this.prompt()
  );

  /**
   * A prompt can be written, improved and copied without a model profile.
   * Only generating the image here needs one.
   */
  readonly canGenerate = computed(() => !!this.selectedProfile());
  readonly canNavigateToGenerate = computed(
    () => this.stage() === 'generating'
  );
  readonly isGenerationActive = computed(() => {
    const job = this.currentJob();
    return job?.status === 'pending' || job?.status === 'generating';
  });

  // Generation results (for selection in generating stage)
  readonly selectedImageIndex = signal<number>(0);

  // Poll interval for job updates
  private pollInterval: ReturnType<typeof setInterval> | null = null;

  // Custom sizes loaded from backend
  readonly customSizes = signal<CustomImageSize[]>([]);

  private sizeName(key: string): string {
    return this.transloco.translate(`media.imageGeneration.sizes.${key}`);
  }

  // Default size options based on OpenRouter/Gemini supported aspect ratios
  readonly defaultSizeOptions: {
    value: string;
    label: string;
    megapixels: string;
    isCustom?: boolean;
  }[] = [
    {
      value: '1024x1024',
      label: this.sizeName('square'),
      megapixels: '1.05',
    },
    {
      value: '832x1248',
      label: this.sizeName('portrait23'),
      megapixels: '1.04',
    },
    {
      value: '1248x832',
      label: this.sizeName('landscape32'),
      megapixels: '1.04',
    },
    {
      value: '864x1184',
      label: this.sizeName('portrait34'),
      megapixels: '1.02',
    },
    {
      value: '1184x864',
      label: this.sizeName('landscape43'),
      megapixels: '1.02',
    },
    {
      value: '896x1152',
      label: this.sizeName('portrait45'),
      megapixels: '1.03',
    },
    {
      value: '1152x896',
      label: this.sizeName('landscape54'),
      megapixels: '1.03',
    },
    {
      value: '768x1344',
      label: this.sizeName('tall916'),
      megapixels: '1.03',
    },
    {
      value: '1344x768',
      label: this.sizeName('wide169'),
      megapixels: '1.03',
    },
    {
      value: '1536x672',
      label: this.sizeName('ultrawide219'),
      megapixels: '1.03',
    },
    // Fal.ai extended sizes
    {
      value: '1920x1080',
      label: this.sizeName('hdLandscape'),
      megapixels: '2.07',
    },
    {
      value: '1080x1920',
      label: this.sizeName('hdPortrait'),
      megapixels: '2.07',
    },
    {
      value: '1600x2560',
      label: this.sizeName('ebookCover'),
      megapixels: '4.10',
    },
    {
      value: '2560x1600',
      label: this.sizeName('wideEbook'),
      megapixels: '4.10',
    },
  ];

  /**
   * Parse an aspect ratio size string and return label info.
   * Supports formats:
   * - "16:9@4K", "1:1@512sq" -> ratio with resolution qualifier (Fal.ai)
   * - "16:9", "2.35:1" -> plain ratio (OpenRouter, Fal.ai models without a resolution)
   */
  private parseAspectRatioSize(size: string): {
    ratio: string;
    resolution?: string;
    label: string;
  } | null {
    const match = ASPECT_RATIO_SIZE_PATTERN.exec(size);
    if (!match) return null;
    const [, ratio, , , resolution] = match;
    return resolution
      ? { ratio, resolution, label: `${ratio} @ ${resolution}` }
      : { ratio, label: ratio };
  }

  /**
   * Get aspect ratio dimensions for SVG preview from a size value.
   * Returns width and height normalized to fit within a 20x20 viewbox.
   */
  getAspectRatioPreview(sizeValue: string): { width: number; height: number } {
    // Ratio, with or without a resolution: "16:9", "2.35:1", "16:9@4K"
    const ratioMatch = ASPECT_RATIO_SIZE_PATTERN.exec(sizeValue);
    if (ratioMatch) {
      const w = Number.parseFloat(ratioMatch[2]);
      const h = Number.parseFloat(ratioMatch[3]);
      return this.normalizeToViewbox(w, h, 16);
    }

    // Check if it's a dimension format like "1920x1080"
    const dimMatch = /^(\d+)x(\d+)$/.exec(sizeValue);
    if (dimMatch) {
      const w = Number.parseInt(dimMatch[1], 10);
      const h = Number.parseInt(dimMatch[2], 10);
      return this.normalizeToViewbox(w, h, 16);
    }

    // Default to square
    return { width: 16, height: 16 };
  }

  /**
   * Normalize dimensions to fit within a max size while preserving aspect ratio.
   */
  private normalizeToViewbox(
    w: number,
    h: number,
    maxSize: number
  ): { width: number; height: number } {
    const ratio = w / h;
    if (ratio >= 1) {
      // Wider than tall
      return { width: maxSize, height: Math.round(maxSize / ratio) };
    } else {
      // Taller than wide
      return { width: Math.round(maxSize * ratio), height: maxSize };
    }
  }

  /**
   * Get the label for the currently selected size.
   */
  getSelectedSizeLabel(): string {
    const size = this.selectedSize();
    const options = this.sizeOptions();
    const match = options.find(o => String(o.value) === size);
    return match?.label ?? size;
  }

  /**
   * Build size options based on:
   * 1. Selected profile's supported sizes (if configured)
   * 2. Custom sizes from admin configuration
   * 3. Default size options as fallback
   *
   * Handles both dimension format (1920x1080) and aspect ratio format (16:9@4K)
   */
  readonly sizeOptions = computed(() => {
    const sizes = this.selectedProfile()?.supportedSizes ?? [];
    // A ComfyUI workflow that sets its own size leaves nothing to choose
    return sizes.length === 1 && sizes[0] === 'auto'
      ? [{ value: 'auto', label: this.sizeName('auto'), megapixels: '-' }]
      : this.listedSizes();
  });

  private readonly listedSizes = computed(() => {
    const profile = this.selectedProfile();
    const custom = this.customSizes();

    // Get supported sizes from the profile, or empty array
    const supportedSizes = profile?.supportedSizes ?? [];

    // Build options list
    const options: {
      value: string;
      label: string;
      megapixels: string;
      isCustom?: boolean;
    }[] = [];

    // First, add sizes from the profile's supported sizes
    for (const size of supportedSizes) {
      // Check if this is an aspect ratio format (e.g., "16:9@4K")
      const aspectRatio = this.parseAspectRatioSize(size);
      if (aspectRatio) {
        options.push({
          value: size,
          label: aspectRatio.label,
          megapixels: '-', // Not applicable for aspect ratio format
        });
      } else {
        // Dimension format - check if we have a default label
        const defaultOption = this.defaultSizeOptions.find(
          d => d.value === size
        );
        if (defaultOption) {
          options.push(defaultOption);
        } else {
          // Parse dimensions
          const match = size.match(/^(\d+)x(\d+)$/);
          if (match) {
            const w = Number.parseInt(match[1], 10);
            const h = Number.parseInt(match[2], 10);
            const mp = (w * h) / 1_000_000;
            options.push({
              value: size,
              label: `${w}×${h}`,
              megapixels: mp.toFixed(2),
            });
          }
        }
      }
    }

    // If no profile sizes configured, use defaults
    if (options.length === 0) {
      options.push(...this.defaultSizeOptions);
    }

    // Add custom sizes (only for dimension-based profiles)
    const hasAspectRatioSizes = supportedSizes.some(
      s => this.parseAspectRatioSize(s) !== null
    );
    if (!hasAspectRatioSizes) {
      const customOptions = custom.map(cs => {
        const mp = (cs.width * cs.height) / 1_000_000;
        return {
          value: `${cs.width}x${cs.height}`,
          label: `${cs.width}×${cs.height} (${cs.name})`,
          megapixels: mp.toFixed(2),
          isCustom: true,
        };
      });

      // Filter out any custom sizes that match existing options
      const existingValues = new Set(options.map(o => o.value));
      const uniqueCustom = customOptions.filter(
        c => !existingValues.has(c.value)
      );
      options.push(...uniqueCustom);
    }

    return options;
  });

  constructor() {
    // When profile changes, update size options if needed
    effect(() => {
      const profile = this.selectedProfile();
      if (profile) {
        const options = this.sizeOptions();
        if (options.length > 0) {
          const currentSize = this.selectedSize();
          // Check if current size is still valid for this profile
          const isValid = options.some(o => o.value === currentSize);
          if (!isValid) {
            // Reset to profile's default size or first option
            const defaultSize = profile.defaultSize;
            if (defaultSize && options.some(o => o.value === defaultSize)) {
              this.selectedSize.set(defaultSize);
            } else {
              this.selectedSize.set(options[0].value);
            }
          }
        }
      }
    });

    // Default to cover sizes and prepopulate prompt if forCover
    if (this.data.forCover) {
      this.selectedSize.set('768x1344');

      // Prepopulate prompt with project info if no prompt provided
      if (!this.data.prompt) {
        const project = this.projectState.project();
        if (project) {
          let coverPrompt = `Generate a front cover image for "${project.title}"`;
          if (project.description) {
            coverPrompt += `: ${project.description}`;
          }
          coverPrompt +=
            '. Create an evocative, visually striking book cover that captures the essence of the story.';
          this.prompt.set(coverPrompt);
        }
      }
    }
  }

  ngOnInit(): void {
    // Load status first, then profiles (profiles depend on status for filtering)
    void this.loadStatus().then(() => void this.loadProfiles());
    void this.loadCustomSizes();
  }

  ngOnDestroy(): void {
    this.stopPolling();
  }

  /** The settings open in a new tab, so that the prompt isn't lost. */
  onSetupOpened(): void {
    this.setupOpened = true;
  }

  /** Back from the settings: offer what has been set up there. */
  onWindowFocus(): void {
    if (!this.setupOpened) return;
    this.setupOpened = false;
    this.improveUnavailable.set(false);
    this.systemConfig.refreshSystemFeatures();
    if (!this.canGenerate()) {
      void this.loadStatus(true).then(() => this.loadProfiles(true));
    }
  }

  /**
   * Load enabled image model profiles. `quiet` leaves the steps on screen,
   * which keeps the selected elements.
   */
  private async loadProfiles(quiet = false): Promise<void> {
    this.logger.debug('ImageGenDialog', 'loadProfiles() called');
    this.isLoadingProfiles.set(!quiet);

    try {
      this.logger.debug(
        'ImageGenDialog',
        'Fetching profiles from imageProfilesService.listImageProfiles()'
      );
      const allProfiles =
        (await firstValueFrom(this.imageProfilesService.listImageProfiles())) ??
        [];

      this.logger.info(
        'ImageGenDialog',
        `Received ${allProfiles.length} profiles from API`,
        { profiles: allProfiles }
      );

      // Filter out profiles from disabled providers
      const status = this.status();
      const enabledProviders = new Set<string>(
        status?.providers
          .filter(p => p.enabled && p.available)
          .map(p => p.type) ?? []
      );

      const profiles = allProfiles.filter(p =>
        enabledProviders.has(p.provider)
      );

      if (profiles.length < allProfiles.length) {
        this.logger.info(
          'ImageGenDialog',
          `Filtered out ${allProfiles.length - profiles.length} profiles from disabled providers`
        );
      }

      // Note: supportsImageInput means the model CAN accept image input (for image-to-image),
      // not that it requires one. All profiles can be used for text-to-image generation.
      this.profiles.set(profiles);
      this.logger.debug(
        'ImageGenDialog',
        `Set profiles signal with ${profiles.length} profiles`
      );

      // If profiles exist, select the first one by default
      if (profiles.length > 0) {
        this.logger.info(
          'ImageGenDialog',
          `Selecting first profile: ${profiles[0].name}`,
          { profile: profiles[0] }
        );
        this.selectedProfile.set(profiles[0]);
        this.applyProfileSettings(profiles[0]);
      } else {
        this.logger.warn(
          'ImageGenDialog',
          'No profiles available after loading'
        );
      }
    } catch (err) {
      this.logger.error('ImageGenDialog', 'Failed to load image profiles', err);
      this.profiles.set([]);
    } finally {
      this.isLoadingProfiles.set(false);
      this.logger.debug('ImageGenDialog', 'loadProfiles() completed');
    }
  }

  /** Apply settings from a selected profile */
  applyProfileSettings(profile: PublicImageModelProfile): void {
    // Set provider and model from profile
    // Cast through unknown since the enums have same values but different types
    this.selectedProvider.set(profile.provider as unknown as ImageProviderType);
    this.selectedModel.set(profile.modelId);

    // Set default size if specified, unless we're in forCover mode
    // (forCover mode has its own portrait size preference)
    if (profile.defaultSize && !this.data.forCover) {
      this.selectedSize.set(profile.defaultSize);
    }
  }

  /** Handle profile selection change */
  onProfileChange(profile: PublicImageModelProfile): void {
    this.selectedProfile.set(profile);
    this.applyProfileSettings(profile);
  }

  /** Load custom image sizes from the backend */
  private async loadCustomSizes(): Promise<void> {
    try {
      const response = await firstValueFrom(
        this.aiImageService.getCustomImageSizes()
      );
      this.customSizes.set(response?.sizes || []);
    } catch (err) {
      // Non-critical - just use default sizes
      console.warn('Failed to load custom sizes:', err);
      this.customSizes.set([]);
    }
  }

  private async loadStatus(quiet = false): Promise<void> {
    this.isLoadingStatus.set(!quiet);
    this.error.set(null);

    try {
      const status = await firstValueFrom(
        this.aiImageService.getImageGenerationStatus()
      );
      this.status.set(status);
    } catch (err) {
      console.error('Failed to load image generation status:', err);
      this.error.set(
        this.transloco.translate('media.imageGeneration.configLoadFailed')
      );
    } finally {
      this.isLoadingStatus.set(false);
    }
  }

  /**
   * Handle worldbuilding element selection changes from the selector component
   */
  onWorldbuildingSelectionChange(event: SelectionChangeEvent): void {
    this.selectedWorldbuildingElements.set(event.elements);
    void this.loadReferencePreviews(event.elements);
  }

  /** Resolve the elements' `media://` pictures to addresses an img can load. */
  private async loadReferencePreviews(
    elements: WorldbuildingElementSelection[]
  ): Promise<void> {
    const project = this.projectState.project();
    if (!project) return;
    const known = this.referencePreviews();
    const loaded = await Promise.all(
      elements
        .filter(el => el.imageUrl && !known[el.imageUrl])
        .map(async el => ({
          reference: el.imageUrl!,
          url: await this.appearanceService.resolveImageReference(
            el.imageUrl!,
            project.username,
            project.slug
          ),
        }))
    );
    this.referencePreviews.update(previews => {
      const next = { ...previews };
      for (const { reference, url } of loaded) next[reference] = url;
      return next;
    });
  }

  /**
   * Navigate to the prompt editing stage
   */
  goToPromptStage(): void {
    this.composePrompt();
    this.stage.set('edit-prompt');
  }

  /**
   * Write the chosen elements into the prompt. A prompt that this dialog
   * wrote follows the selection; one that the author has edited is kept.
   */
  private composePrompt(): void {
    const current = this.prompt().trim();
    const base =
      this.composedPrompt?.text === current
        ? this.composedPrompt.base
        : current;
    const elements = this.selectedWorldbuildingElements();
    const autoPrompt = this.buildAutoPrompt();

    let text = base;
    if (!base) {
      text = autoPrompt;
    } else if (
      this.data.forCover &&
      elements.length > 0 &&
      // Don't repeat what the cover prompt already describes
      !elements.some(el => base.includes(el.name))
    ) {
      text = `${base}\n\n${autoPrompt}`;
    }

    this.composedPrompt = { base, text: text.trim() };
    if (text !== current) this.prompt.set(text);
  }

  /** Copy the prompt, to use it in another image tool. */
  copyPrompt(): void {
    // The CDK's clipboard also works on servers reached over plain http,
    // where browsers don't offer navigator.clipboard.
    const copied = this.clipboard.copy(this.prompt());
    this.snackBar.open(
      this.transloco.translate(
        copied
          ? 'media.imageGeneration.promptCopied'
          : 'media.imageGeneration.promptCopyFailed'
      ),
      this.transloco.translate('close'),
      { duration: 3000 }
    );
  }

  /** Have the server's text model rewrite the prompt for an image model. */
  async improvePrompt(): Promise<void> {
    const from = this.prompt();
    if (!from.trim() || this.isImprovingPrompt()) return;

    this.error.set(null);
    if (from.length > MAX_IMPROVE_LENGTH) {
      this.error.set(
        this.transloco.translate('media.imageGeneration.promptTooLong', {
          max: MAX_IMPROVE_LENGTH,
        })
      );
      return;
    }

    const elements = this.selectedWorldbuildingElements();
    this.isImprovingPrompt.set(true);
    try {
      const { optimizedPrompt: to } = await firstValueFrom(
        this.aiTextService.optimizeImagePrompt({ rawInput: from })
      );
      // An answer for a prompt or a selection that has changed since is dropped
      if (
        this.prompt() === from &&
        this.selectedWorldbuildingElements() === elements
      ) {
        this.improvement.set({ from, to });
        this.prompt.set(to);
      }
    } catch (err) {
      this.logger.error('ImageGenDialog', 'Failed to improve the prompt', err);
      this.improveUnavailable.set(
        err instanceof HttpErrorResponse && err.status === 503
      );
      this.error.set(
        serverMessage(err) ??
          this.transloco.translate('media.imageGeneration.improveFailed')
      );
    } finally {
      this.isImprovingPrompt.set(false);
    }
  }

  undoImprovement(): void {
    const improvement = this.improvement();
    if (!improvement) return;
    this.prompt.set(improvement.from);
    this.improvement.set(null);
  }

  /**
   * Navigate back to element selection stage
   */
  goToSelectStage(): void {
    this.stage.set('select-elements');
  }

  /**
   * Handle stepper step change (when user clicks on step header)
   */
  onStepChange(event: { selectedIndex: number }): void {
    const targetIndex = event.selectedIndex;
    const currentIndex = this.stepperIndex();

    // The stepper also reports the steps this dialog moves to by itself
    if (targetIndex === currentIndex) return;

    // Don't allow navigation during active generation
    if (this.isGenerationActive()) {
      this.resetStepperTo(currentIndex);
      this.snackBar.open(
        this.transloco.translate('media.imageGeneration.waitForGeneration'),
        this.transloco.translate('close'),
        {
          duration: 3000,
        }
      );
      return;
    }

    if (targetIndex === 0) {
      // Always allow going back to step 1
      this.stage.set('select-elements');
    } else if (targetIndex === 1) {
      this.goToPromptStage();
    } else if (targetIndex === 2) {
      // Can only go to generate step if already generating (via Generate button)
      if (!this.canNavigateToGenerate()) {
        this.resetStepperTo(currentIndex);
        this.snackBar.open(
          this.transloco.translate('media.imageGeneration.clickGenerate'),
          this.transloco.translate('close'),
          {
            duration: 3000,
          }
        );
        return;
      }
      // Already in generating stage, just stay there
    }
  }

  /**
   * Reset stepper to a specific index
   */
  private resetStepperTo(index: number): void {
    const stepper = this.stepper();
    if (stepper) {
      // Use setTimeout to reset after Angular's change detection
      setTimeout(() => {
        stepper.selectedIndex = index;
      }, 0);
    }
  }

  /**
   * Build an automatic prompt based on selected elements and their toggles
   */
  private buildAutoPrompt(): string {
    const elements = this.selectedWorldbuildingElements();
    if (elements.length === 0) {
      return this.data.prompt || '';
    }

    const parts: string[] = [];

    // Add intro for multiple elements
    if (elements.length > 1) {
      parts.push('Create a scene combining the following elements');
    }

    for (const el of elements) {
      const elementParts: string[] = [];

      // Add element name
      elementParts.push(el.name);

      // Add description if enabled
      if (el.includeDescription && el.description) {
        elementParts.push(el.description);
      }

      // Add data fields if enabled
      if (el.includeData && el.data) {
        const dataFields = this.formatWorldbuildingData(el.data);
        if (dataFields) {
          elementParts.push(dataFields);
        }
      }

      if (elementParts.length > 0) {
        parts.push(elementParts.join('. '));
      }
    }

    return parts.join('. ');
  }

  /**
   * Format worldbuilding data into a prompt-friendly string
   */
  private formatWorldbuildingData(data: Record<string, unknown>): string {
    return formatWorldbuildingFields(data);
  }

  /**
   * Build WorldbuildingContext array from selected elements
   */
  private buildWorldbuildingContext(
    elements: WorldbuildingElementSelection[]
  ): WorldbuildingContext[] {
    return elements.map(el => {
      // Build the context with proper typing
      const context: WorldbuildingContext = {
        elementId: el.id,
        name: el.name,
        type: el.type,
        // Map toggles to a role - if includeReference is on, use Reference role
        role: el.includeReference
          ? WorldbuildingContextRole.Reference
          : WorldbuildingContextRole.Subject,
        data: {},
      };

      // Copy data fields if includeData is enabled
      if (el.includeData && el.data) {
        for (const [key, value] of Object.entries(el.data)) {
          context.data[key] = value as null;
        }
      }

      return context;
    });
  }

  /**
   * Start generation - switches to generating stage and starts background job
   */
  generate(): void {
    const profile = this.selectedProfile();
    const provider = this.selectedProvider();
    const prompt = this.prompt().trim();

    if (!prompt) {
      this.snackBar.open(
        this.transloco.translate('media.imageGeneration.enterPrompt'),
        this.transloco.translate('close'),
        { duration: 3000 }
      );
      return;
    }

    if (!profile || !provider) {
      this.snackBar.open(
        this.transloco.translate('media.imageGeneration.selectModelProfile'),
        this.transloco.translate('close'),
        {
          duration: 3000,
        }
      );
      return;
    }

    const project = this.projectState.project();
    if (!project?.username || !project?.slug) {
      this.snackBar.open(
        this.transloco.translate('media.imageGeneration.noProjectContext'),
        this.transloco.translate('close'),
        { duration: 3000 }
      );
      return;
    }

    this.error.set(null);

    // Build worldbuilding context from selected elements
    const elements = this.selectedWorldbuildingElements();
    const worldbuildingContext = this.buildWorldbuildingContext(elements);

    // Build the projectKey for server-side reference image loading
    const projectKey = `${project.username}/${project.slug}`;

    const request: ImageGenerateRequest = {
      prompt,
      profileId: profile.id,
      projectKey, // Send projectKey so server can load reference images
      n: this.imageCount(),
      size: this.selectedSize(),
      worldbuildingContext:
        worldbuildingContext.length > 0 ? worldbuildingContext : undefined,
    };

    // Provider-specific options that can override profile defaults
    if (profile.provider === PublicImageModelProfileProvider.Openai) {
      request.quality = this.quality();
      request.style = this.style();
    }

    if (this.takesNegativePrompt()) {
      const negPrompt = this.negativePrompt().trim();
      if (negPrompt) {
        request.negativePrompt = negPrompt;
      }
    }

    // Switch to generating stage
    this.stage.set('generating');

    // Start background generation — pass provider type for streaming detection
    const jobId = this.generationService.startGeneration(projectKey, request, {
      forCover: this.data.forCover,
      providerType: profile.provider,
    });
    this.currentJobId.set(jobId);

    // Start polling for job updates
    this.startPolling();
  }

  /**
   * Go back to prompt stage (only if not actively generating)
   */
  goBack(): void {
    const job = this.currentJob();
    if (job && (job.status === 'generating' || job.status === 'saving')) {
      // Can't go back during active generation
      return;
    }
    this.stage.set('edit-prompt');
    this.currentJobId.set(null);
    this.selectedImageIndex.set(0);
    this.stopPolling();
  }

  /**
   * Check if back button should be disabled
   */
  isBackDisabled(): boolean {
    const job = this.currentJob();
    return !!job && (job.status === 'generating' || job.status === 'saving');
  }

  /**
   * Start polling for job updates
   */
  private startPolling(): void {
    this.stopPolling();
    // Poll every 500ms for updates
    this.pollInterval = setInterval(() => {
      const job = this.generationService.getJob(this.currentJobId() ?? '');
      if (job && (job.status === 'completed' || job.status === 'failed')) {
        this.stopPolling();
      }
    }, 500);
  }

  private stopPolling(): void {
    if (this.pollInterval) {
      clearInterval(this.pollInterval);
      this.pollInterval = null;
    }
  }

  selectImage(index: number): void {
    this.selectedImageIndex.set(index);
  }

  getSelectedImage(): GeneratedImage | null {
    const job = this.currentJob();
    if (!job || job.images.length === 0) return null;
    const index = this.selectedImageIndex();
    return job.images[index] || null;
  }

  getImageUrl(image: GeneratedImage): string {
    if (image.url) {
      return image.url;
    }
    if (image.b64Json) {
      return `data:image/png;base64,${image.b64Json}`;
    }
    return '';
  }

  /**
   * Use selected image and close dialog.
   *
   * `imageData` in the result must be a DATA URL — consumers (cover save,
   * cropper) decode it as base64. Providers that return a hosted `url`
   * instead of `b64Json` (fal.ai, Workers AI) used to leak that raw URL
   * here, which downstream `base64ToBlob` calls choked on silently. Resolve
   * everything to a data URL: b64 directly, otherwise from the blob the
   * generation service already saved to local media, otherwise by fetching
   * the URL. Never close with `saved: true` and unusable imageData.
   */
  async saveAndClose(): Promise<void> {
    const job = this.currentJob();
    const selectedImage = this.getSelectedImage();
    if (!selectedImage || !job) {
      this.snackBar.open(
        this.transloco.translate('media.imageGeneration.noImageSelected'),
        this.transloco.translate('close'),
        { duration: 3000 }
      );
      return;
    }

    const mediaId = this.savedMediaIdFor(job);
    const imageData = await this.resolveImageDataUrl(
      job,
      selectedImage,
      mediaId
    );

    if (!imageData) {
      this.snackBar.open(
        this.transloco.translate('media.imageGeneration.imageDataUnavailable'),
        this.transloco.translate('close'),
        { duration: 5000 }
      );
      return;
    }

    const result: ImageGenerationDialogResult = {
      saved: true,
      imageData,
      ...(mediaId ? { mediaId } : {}),
      response: job.response,
    };

    this.dialogRef.close(result);
  }

  /**
   * The media id the generation service saved the selected image under.
   * savedMediaIds is only reliably index-aligned with job.images when every
   * save succeeded (failed saves are skipped, compacting the array), so the
   * index is only trusted when the lengths match.
   */
  private savedMediaIdFor(job: GenerationJob): string | undefined {
    return job.savedMediaIds.length === job.images.length
      ? job.savedMediaIds[this.selectedImageIndex()]
      : undefined;
  }

  /**
   * Resolve the selected image to a data URL: base64 directly, otherwise
   * from the blob the generation service already saved to local media,
   * otherwise by fetching the hosted URL. Returns null when no usable
   * payload can be produced.
   */
  private async resolveImageDataUrl(
    job: GenerationJob,
    selectedImage: GeneratedImage,
    mediaId: string | undefined
  ): Promise<string | null> {
    if (selectedImage.b64Json) {
      return `data:image/png;base64,${selectedImage.b64Json}`;
    }

    try {
      let blob: Blob | null = null;
      if (mediaId) {
        blob = await this.localStorage.getMedia(job.projectKey, mediaId);
      }
      if (!blob && selectedImage.url) {
        const response = await fetch(selectedImage.url);
        if (response.ok) blob = await response.blob();
      }
      if (blob) {
        return await blobToDataUrl(blob);
      }
    } catch (err) {
      this.logger.error('ImageGenDialog', 'Failed to resolve image data', err);
    }
    return null;
  }

  /**
   * Close dialog without selecting - generation continues in background
   */
  cancel(): void {
    const job = this.currentJob();
    if (job && (job.status === 'generating' || job.status === 'saving')) {
      this.snackBar.open(
        this.transloco.translate('media.imageGeneration.backgroundContinue'),
        this.transloco.translate('ok'),
        {
          duration: 4000,
        }
      );
    }

    const result: ImageGenerationDialogResult = { saved: false };
    this.dialogRef.close(result);
  }

  getProviderIcon(provider: ImageProviderType | string): string {
    const providerStr = String(provider);
    switch (providerStr) {
      case 'openai':
        return 'auto_awesome';
      case 'openrouter':
        return 'hub';
      case 'falai':
        return 'bolt';
      case 'stable-diffusion':
        return 'brush';
      case 'comfyui':
        return 'account_tree';
      default:
        return 'image';
    }
  }

  getProviderLabel(provider: ImageProviderType | string): string {
    const providerStr = String(provider);
    switch (providerStr) {
      case 'openai':
        return 'OpenAI';
      case 'openrouter':
        return 'OpenRouter';
      case 'falai':
        return 'Fal.ai';
      case 'stable-diffusion':
        return 'Stable Diffusion';
      case 'comfyui':
        return 'ComfyUI';
      default:
        return providerStr;
    }
  }

  getSizeLabel(size: string): string {
    const option = this.sizeOptions().find(s => String(s.value) === size);
    return option?.label ?? size;
  }

  getModelName(): string {
    const profile = this.selectedProfile();
    if (profile) {
      return profile.name;
    }
    const modelId = this.selectedModel();
    return modelId ?? 'Default';
  }

  formatElementData(data: Record<string, unknown> | undefined): string {
    if (!data) return 'No data available';
    return JSON.stringify(data, null, 2);
  }

  /**
   * Get the appropriate icon for a worldbuilding element type
   */
  getElementIcon(schemaId: string): string {
    return this.worldbuildingService.getSchemaIcon(schemaId);
  }

  /**
   * Truncate prompt for summary display
   */
  truncatePrompt(prompt: string, maxLength = 200): string {
    if (prompt.length <= maxLength) return prompt;
    return prompt.substring(0, maxLength) + '...';
  }
}

/** What the server itself says went wrong, if it said anything. */
function serverMessage(err: unknown): string | null {
  if (!(err instanceof HttpErrorResponse)) return null;
  const message = (err.error as { error?: unknown } | null)?.error;
  return typeof message === 'string' && message ? message : null;
}

/** Read a blob into a data URL via FileReader. */
function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => resolve(reader.result as string);
    reader.onerror = () => reject(new Error('Failed to read image'));
    reader.readAsDataURL(blob);
  });
}
