import { Clipboard } from '@angular/cdk/clipboard';
import { CommonModule } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  linkedSignal,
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
import { RetryNoticeComponent } from '@components/retry-notice/retry-notice.component';
import { TranslocoModule, TranslocoService } from '@jsverse/transloco';
import { LocalStorageService } from '@services/local/local-storage.service';
import { shortenLongest } from '@utils/string-utils';
import { firstValueFrom } from 'rxjs';

import { AIImageGenerationService } from '../../../api-client/api/ai-image-generation.service';
import { AITextGenerationService } from '../../../api-client/api/ai-text-generation.service';
import { ImageProfilesService } from '../../../api-client/api/image-profiles.service';
import {
  type CustomImageSize,
  type GeneratedImage,
  type ImageGenerateRequest,
  ImageGenerateRequestQuality,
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
  hasUnsavedImages,
  ImageGenerationService,
  isRunning,
  missingImages,
} from '../../services/ai/image-generation.service';
import { LoggerService } from '../../services/core/logger.service';
import { SystemConfigService } from '../../services/core/system-config.service';
import { ProjectStateService } from '../../services/project/project-state.service';
import { UnifiedUserService } from '../../services/user/unified-user.service';
import { AppearanceService } from '../../services/worldbuilding/appearance.service';
import { WorldbuildingService } from '../../services/worldbuilding/worldbuilding.service';

export interface ImageGenerationDialogData {
  /** The person's own text. Without one the dialog writes the prompt. */
  prompt?: string;
  /** Pre-selected worldbuilding element IDs */
  selectedElementIds?: string[];
  /** Whether this is for cover generation (affects sizing) */
  forCover?: boolean;
  /** A job that failed, to ask for its images again */
  retryOf?: GenerationJob;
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

interface SizeOption {
  value: string;
  label: string;
  /** "-" when it isn't known before the image is made */
  megapixels: string;
  isCustom?: boolean;
}

/**
 * An aspect-ratio size: "16:9", "2.35:1", or with a resolution "16:9@4K" /
 * "1:1@512sq". Groups: 1 ratio, 2 width part, 3 height part, 4 resolution.
 */
const ASPECT_RATIO_SIZE_PATTERN =
  /^((\d+(?:\.\d+)?):(\d+(?:\.\d+)?))(?:@([A-Za-z0-9]+))?$/;

/** The size for covers, where a profile offers it. */
const COVER_SIZE = '768x1344';

/** Width by height of a book cover, 1600 by 2560 pixels. */
const COVER_ASPECT_RATIO = 1600 / 2560;

/** The longest prompt that the server accepts. */
const MAX_PROMPT_LENGTH = 16_000;

/** The prompt, and what the dialog had filled in last. */
interface PromptDraft {
  text: string;
  filledIn: string;
}

/** Width by height of a size such as "16:9@4K" or "1920x1080". */
function aspectRatioOf(size: string): number | null {
  const [width, height] =
    ASPECT_RATIO_SIZE_PATTERN.exec(size)?.slice(2, 4) ?? size.split('x');
  const ratio = Number(width) / Number(height);
  return ratio > 0 && Number.isFinite(ratio) ? ratio : null;
}

/** The size that a cover loses least of when it is cut to its shape. */
function nearestToCover(sizes: string[]): string | null {
  const distances = sizes.flatMap(size => {
    const ratio = aspectRatioOf(size);
    if (ratio === null) return [];
    return [{ size, distance: Math.abs(Math.log(ratio / COVER_ASPECT_RATIO)) }];
  });
  const nearest = Math.min(...distances.map(({ distance }) => distance));
  return distances.find(({ distance }) => distance === nearest)?.size ?? null;
}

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
    RetryNoticeComponent,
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
  /** The server didn't say what there is to make pictures with */
  readonly isLoadFailed = signal(false);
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
  readonly selectedProvider = signal<ImageProviderType | null>(null);
  readonly selectedModel = signal<string | null>(null);
  readonly imageCount = signal<number>(this.data.retryOf?.request.n ?? 1);
  readonly selectedSize = signal<string>('1024x1024');
  readonly quality = signal<ImageGenerateRequestQuality>(
    this.data.retryOf?.request.quality ?? ImageGenerateRequestQuality.Standard
  );
  readonly negativePrompt = signal<string>(
    this.data.retryOf?.request.negativePrompt ?? ''
  );

  readonly takesNegativePrompt = computed(() => {
    const provider = this.selectedProfile()?.provider;
    return (
      provider === PublicImageModelProfileProvider.StableDiffusion ||
      provider === PublicImageModelProfileProvider.Comfyui
    );
  });

  // Selected worldbuilding elements (from selector component)
  readonly selectedWorldbuildingElements = signal<
    WorldbuildingElementSelection[]
  >([]);

  /** Loadable address of each selected element's picture, by its reference. */
  readonly referencePreviews = signal<Record<string, string | null>>({});

  /** Whether there is a model that can use the elements' images as references */
  readonly canUseReferences = computed(() =>
    this.profiles().some(({ supportsImageInput }) => supportsImageInput)
  );

  /** Whether the chosen model can */
  readonly usesReferences = computed(
    () => this.selectedProfile()?.supportsImageInput ?? false
  );

  /** Whether images are switched on that the chosen model can't use */
  readonly leavesReferencesOut = computed(
    () =>
      !this.usesReferences() &&
      this.selectedWorldbuildingElements().some(
        ({ includeReference }) => includeReference
      )
  );

  /** Elements whose image was switched off when this was tried before */
  readonly withoutReferenceIds = (
    this.data.retryOf?.request.worldbuildingContext ?? []
  )
    .filter(({ role }) => role !== WorldbuildingContextRole.Reference)
    .map(({ elementId }) => elementId);

  /** The prompt that the dialog writes for the chosen elements */
  readonly autoPrompt = computed(() => this.buildAutoPrompt());

  /** Follows the chosen elements, except when a person wrote the text. */
  private readonly draft = linkedSignal<string, PromptDraft>({
    source: this.autoPrompt,
    computation: (filledIn, previous) => {
      const draft = previous?.value ?? {
        text: this.data.retryOf?.request.prompt ?? this.data.prompt ?? '',
        filledIn: '',
      };
      const notOwn = ['', draft.filledIn, filledIn].map(text => text.trim());
      return notOwn.includes(draft.text.trim())
        ? { text: filledIn, filledIn }
        : draft;
    },
  });

  readonly prompt = computed(() => this.draft().text);
  readonly maxPromptLength = MAX_PROMPT_LENGTH;

  /** Whether the text for the chosen elements would be another one */
  readonly canFillIn = computed(
    () => this.autoPrompt() !== '' && this.autoPrompt() !== this.prompt()
  );

  /** Whether a text that a person changed is about a former choice */
  readonly isAboutFormerChoice = computed(() => {
    const { filledIn } = this.draft();
    return (
      this.canFillIn() && filledIn !== '' && filledIn !== this.autoPrompt()
    );
  });

  /** What "Undo" brings back, until a person changes the text */
  private readonly replaced = signal<PromptDraft | null>(null);
  readonly canUndo = computed(() => this.replaced() !== null);

  /** After "Improve with AI", "Undo" already brings the filled in text back */
  readonly offersFillIn = computed(
    () => this.isAboutFormerChoice() || (this.canFillIn() && !this.canUndo())
  );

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

  readonly hasImages = computed(() => {
    const job = this.currentJob();
    return job?.status === 'completed' && job.images.length > 0;
  });

  /** What to say when fewer images came than were asked for */
  readonly missing = computed(() => {
    const job = this.currentJob();
    return job ? missingImages(job) : undefined;
  });

  /** Whether the media library misses some of the images */
  readonly isUnsaved = computed(() => {
    const job = this.currentJob();
    return !!job && hasUnsavedImages(job);
  });

  // Generation results (for selection in generating stage)
  readonly selectedImageIndex = signal<number>(0);

  // Custom sizes loaded from backend
  readonly customSizes = signal<CustomImageSize[]>([]);

  private sizeName(key: string): string {
    return this.transloco.translate(`media.imageGeneration.sizes.${key}`);
  }

  // Default size options based on OpenRouter/Gemini supported aspect ratios
  readonly defaultSizeOptions: SizeOption[] = [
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

  /** How a size of a profile is offered, null when it can't be read. */
  private sizeOption(size: string): SizeOption | null {
    const known = this.defaultSizeOptions.find(({ value }) => value === size);
    if (known) return known;

    const dimensions = /^(\d+)x(\d+)$/.exec(size);
    if (dimensions) {
      const [width, height] = dimensions.slice(1).map(Number);
      const custom = this.customSizes().find(
        s => s.width === width && s.height === height
      );
      const pixels = `${width}×${height}`;
      return {
        value: size,
        label: custom ? `${pixels} (${custom.name})` : pixels,
        megapixels: ((width * height) / 1_000_000).toFixed(2),
        ...(custom && { isCustom: true }),
      };
    }

    // Neither has a number of pixels that is known before
    const label =
      size === 'auto'
        ? this.sizeName('auto')
        : this.parseAspectRatioSize(size)?.label;
    return label ? { value: size, label, megapixels: '-' } : null;
  }

  /**
   * Get aspect ratio dimensions for SVG preview from a size value.
   * Returns width and height normalized to fit within a 20x20 viewbox.
   */
  getAspectRatioPreview(sizeValue: string): { width: number; height: number } {
    const ratio = aspectRatioOf(sizeValue) ?? 1;
    return ratio >= 1
      ? { width: 16, height: Math.round(16 / ratio) }
      : { width: Math.round(16 * ratio), height: 16 };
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
   * The sizes to choose from: those of the selected profile, or, when it
   * names none, the usual ones and those that an administrator added. The
   * server refuses a size that a profile's own list leaves out.
   *
   * Handles both dimension format (1920x1080) and aspect ratio format (16:9@4K)
   */
  readonly sizeOptions = computed(() => {
    const listed = this.sizeOptionsFor(
      this.selectedProfile()?.supportedSizes ?? []
    );
    if (listed.length > 0) return listed;

    const usual = this.defaultSizeOptions.map(({ value }) => value);
    const added = this.customSizes().map(s => `${s.width}x${s.height}`);
    return this.sizeOptionsFor([...new Set([...usual, ...added])]);
  });

  private sizeOptionsFor(sizes: string[]): SizeOption[] {
    return sizes
      .map(size => this.sizeOption(size))
      .filter(option => option !== null);
  }

  constructor() {
    // A profile may not offer the size that is chosen
    effect(() => {
      const profile = this.selectedProfile();
      const sizes = this.sizeOptions().map(({ value }) => value);
      if (!profile || sizes.includes(this.selectedSize())) return;
      this.selectedSize.set(this.sizeInstead(profile, sizes));
    });

    if (this.data.forCover) this.selectedSize.set(COVER_SIZE);
  }

  /** What to use when the chosen size isn't among those of the profile. */
  private sizeInstead(
    { defaultSize }: PublicImageModelProfile,
    sizes: string[]
  ): string {
    const upright = this.data.forCover ? nearestToCover(sizes) : null;
    if (upright) return upright;
    return defaultSize && sizes.includes(defaultSize) ? defaultSize : sizes[0];
  }

  ngOnInit(): void {
    void this.loadConfiguration();
    void this.loadCustomSizes();
  }

  ngOnDestroy(): void {
    const jobId = this.currentJobId();
    if (jobId) this.generationService.release(jobId);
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
    if (!this.canGenerate()) void this.loadConfiguration(true);
  }

  /**
   * Load what there is to make pictures with. `quiet` leaves the steps on
   * screen, which keeps the selected elements.
   */
  async loadConfiguration(quiet = false): Promise<void> {
    this.isLoadFailed.set(false);
    // Profiles depend on the status for filtering
    const isLoaded =
      (await this.loadStatus(quiet)) && (await this.loadProfiles(quiet));
    this.isLoadFailed.set(!isLoaded && !quiet);
  }

  /** Load enabled image model profiles; false when they didn't come. */
  private async loadProfiles(quiet: boolean): Promise<boolean> {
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

      // The first one, or the one that was asked before
      const request = this.data.retryOf?.request;
      const profile =
        profiles.find(({ id }) => id === request?.profileId) ?? profiles[0];
      if (profile) {
        this.logger.info(
          'ImageGenDialog',
          `Selecting profile: ${profile.name}`,
          { profile }
        );
        this.onProfileChange(profile);
        if (request?.size) this.selectedSize.set(request.size);
      } else {
        this.logger.warn(
          'ImageGenDialog',
          'No profiles available after loading'
        );
      }
      return true;
    } catch (err) {
      this.logger.error('ImageGenDialog', 'Failed to load image profiles', err);
      return false;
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

    // A cover is upright, whatever the profile's usual size is
    const size = this.data.forCover ? COVER_SIZE : profile.defaultSize;
    if (size) this.selectedSize.set(size);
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

  private async loadStatus(quiet: boolean): Promise<boolean> {
    this.isLoadingStatus.set(!quiet);

    try {
      const status = await firstValueFrom(
        this.aiImageService.getImageGenerationStatus()
      );
      this.status.set(status);
      return true;
    } catch (err) {
      console.error('Failed to load image generation status:', err);
      return false;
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
   * Navigate to the prompt editing stage, with a prompt for the chosen
   * elements unless there is a text already
   */
  goToPromptStage(): void {
    if (!this.prompt().trim()) this.followChoice();
    this.stage.set('edit-prompt');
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
        this.replaceDraft({ ...this.draft(), text: to });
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

  undo(): void {
    const former = this.replaced();
    if (!former) return;
    this.replaced.set(null);
    this.draft.set(former);
    // What the dialog had written itself follows the chosen elements
    if (former.text === former.filledIn) this.followChoice();
  }

  setPrompt(text: string): void {
    this.draft.update(draft => ({ ...draft, text }));
    this.replaced.set(null);
  }

  /** Puts the text for the chosen elements in the place of what is there. */
  fillInPrompt(): void {
    const filledIn = this.autoPrompt();
    this.replaceDraft({ text: filledIn, filledIn });
  }

  private replaceDraft(draft: PromptDraft): void {
    const former = this.draft();
    this.replaced.set(former.text.trim() ? former : null);
    this.draft.set(draft);
  }

  private followChoice(): void {
    const filledIn = this.autoPrompt();
    this.draft.set({ text: filledIn, filledIn });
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
   * The prompt for what is chosen, a line for each fact so that people can
   * take one out. Long texts are cut when it gets longer than allowed.
   */
  private buildAutoPrompt(): string {
    const elements = this.selectedWorldbuildingElements();
    const blocks = elements.map(element => this.describeElement(element));
    if (elements.length > 1) {
      blocks.unshift([
        this.transloco.translate('media.imageGeneration.scenePrompt'),
      ]);
    }
    if (this.data.forCover) blocks.unshift(this.describeCover());

    // An empty line between them
    const lines = blocks.flatMap((block, index) =>
      index > 0 ? ['', ...block] : block
    );
    return shortenLongest(lines, MAX_PROMPT_LENGTH - lines.length).join('\n');
  }

  private describeCover(): string[] {
    const project = this.projectState.project();
    if (!project) return [];
    const { title, description } = project;
    const task = this.transloco.translate<string>(
      'media.imageGeneration.coverPrompt',
      { title }
    );
    return description ? [task, description] : [task];
  }

  private describeElement(element: WorldbuildingElementSelection): string[] {
    const { name, description, data } = element;
    const lines = [name];
    if (element.includeDescription && description) lines.push(description);
    if (!element.includeData || !data) return lines;
    // A template can have a field for the name too
    const fields = Object.entries(data).filter(([, value]) => value !== name);
    return [
      ...lines,
      ...fields.map(([label, value]) =>
        value === true ? label : `${label}: ${value}`
      ),
    ];
  }

  /**
   * What the server tells the model about the chosen elements beside the
   * prompt. Of one that the prompt was filled in with it's only the name, or
   * the model would still hear about a line that a person took out.
   */
  private buildWorldbuildingContext(
    elements: WorldbuildingElementSelection[],
    prompt: string
  ): WorldbuildingContext[] {
    const lines = new Set(prompt.split('\n'));
    const isFilledIn = (element: WorldbuildingElementSelection) =>
      this.describeElement(element).some(line => lines.has(line));

    return elements.map(element => ({
      elementId: element.id,
      name: element.name,
      type: element.typeLabel || element.type,
      role: element.includeReference
        ? WorldbuildingContextRole.Reference
        : WorldbuildingContextRole.Subject,
      data: isFilledIn(element)
        ? {}
        : {
            ...(element.includeDescription &&
              element.description && { description: element.description }),
            ...(element.includeData && element.data),
          },
    }));
  }

  /**
   * The second click of a double click on Next lands here, before anybody has
   * seen the prompt, and an image costs money.
   */
  onGenerateClick(event: MouseEvent): void {
    if (event.detail < 2) this.generate();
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
    const worldbuildingContext = this.buildWorldbuildingContext(
      elements,
      prompt
    );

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
    if (this.data.retryOf) {
      this.generationService.removeJob(this.data.retryOf.id);
    }
  }

  /**
   * Go back to prompt stage (only if not actively generating)
   */
  goBack(): void {
    // Can't go back during active generation
    if (this.isBackDisabled()) return;

    const job = this.currentJob();
    this.stage.set('edit-prompt');
    this.currentJobId.set(null);
    this.selectedImageIndex.set(0);

    // What a failed one was asked for is still in the fields
    if (job?.status === 'failed') this.generationService.removeJob(job.id);
    else if (job) this.generationService.release(job.id);
  }

  /**
   * Check if back button should be disabled
   */
  isBackDisabled(): boolean {
    const job = this.currentJob();
    return !!job && isRunning(job);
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

    const mediaId = job.savedMediaIds[this.selectedImageIndex()] ?? undefined;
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
    if (this.isBackDisabled()) {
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
