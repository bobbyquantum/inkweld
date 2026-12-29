import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  signal,
} from '@angular/core';
import {
  applyEach,
  form,
  FormField,
  required,
  validate,
} from '@angular/forms/signals';
import { MatAutocompleteModule } from '@angular/material/autocomplete';
import { MatButtonModule } from '@angular/material/button';
import { MatCheckboxModule } from '@angular/material/checkbox';
import {
  MAT_DIALOG_DATA,
  MatDialogModule,
  MatDialogRef,
} from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatSelectModule } from '@angular/material/select';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { MatTooltipModule } from '@angular/material/tooltip';
import { TooltipAriaLabelDirective } from '@directives/tooltip-aria-label.directive';
import { TranslocoModule, TranslocoService } from '@jsverse/transloco';
import {
  type ComfyWorkflow,
  isComfyWorkflow,
  mainModel,
  type NodeMapping,
  placeholderMapping,
  withModel,
} from '@utils/comfy-workflow';
import {
  type AdminImageModelProfile,
  AdminImageModelProfileProvider,
  type AdminListImageProviders200ResponseInner,
  AIImageGenerationService,
  AIProvidersService,
  FalaiModelMetadataSizeMode,
  type ImageModelInfo,
  type ImageProviderType,
  type UpdateImageModelProfileRequest,
  type UpdateImageModelProfileRequestProvider,
} from 'api-client';
import { firstValueFrom } from 'rxjs';

import { ComfyWorkflowEditorComponent } from '../comfy-workflow-editor/comfy-workflow-editor.component';

export interface ImageProfileDialogData {
  mode: 'create' | 'edit';
  profile?: AdminImageModelProfile;
  providers: AdminListImageProviders200ResponseInner[];
}

/** Fal.ai category types - must match backend enum */
type FalaiCategory =
  'text-to-image' | 'image-to-image' | 'image-to-video' | 'text-to-video';

/** Extended model info with optional supportsImageInput for internal use */
interface ExtendedImageModelInfo extends ImageModelInfo {
  supportsImageInput?: boolean;
}

interface ImageProfileFormValue {
  name: string;
  description: string;
  provider: string;
  modelId: string;
  enabled: boolean;
  supportsImageInput: boolean;
  supportsCustomResolutions: boolean;
  usesAspectRatioOnly: boolean;
  supportedSizes: string[];
  defaultSize: string;
  sortOrder: number;
  modelConfigJson: string;
}

/** The options as an object, undefined when blank, null when not valid. */
function parseModelConfig(
  json: string
): Record<string, unknown> | undefined | null {
  if (!json.trim()) return undefined;
  try {
    const parsed: unknown = JSON.parse(json);
    return typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown> | null)
      : null;
  } catch {
    return null;
  }
}

/** Stands in for a model ID when a ComfyUI workflow uses several models. */
const WORKFLOW_MODEL_ID = 'custom-workflow';

/** The size of a ComfyUI workflow that sets its own. */
const OWN_SIZE = 'auto';

/** The sizes to edit. For ComfyUI "auto" is none; OpenAI has it as a size. */
function savedSizes(profile: AdminImageModelProfile | undefined): {
  supportedSizes: string[];
  defaultSize: string;
} {
  const sizes = profile?.supportedSizes ?? [];
  const size = profile?.defaultSize ?? '';
  if (profile?.provider !== AdminImageModelProfileProvider.Comfyui) {
    return { supportedSizes: [...sizes], defaultSize: size };
  }
  return {
    supportedSizes: sizes.filter(item => item !== OWN_SIZE),
    defaultSize: size === OWN_SIZE ? '' : size,
  };
}

/** The workflow of a saved ComfyUI profile and how it is connected. */
function savedWorkflow(profile: AdminImageModelProfile | undefined): {
  workflow: ComfyWorkflow | null;
  nodes: NodeMapping;
} {
  const saved: unknown = profile?.modelConfig?.['workflow'];
  if (
    profile?.provider !== AdminImageModelProfileProvider.Comfyui ||
    !isComfyWorkflow(saved)
  ) {
    return { workflow: null, nodes: {} };
  }
  const nodes = profile.modelConfig?.['nodes'] as NodeMapping | undefined;
  return {
    workflow: withModel(saved, profile.modelId),
    nodes: nodes ?? placeholderMapping(saved),
  };
}

/** The other options as JSON: a ComfyUI workflow has its own fields. */
function optionsJson(profile: AdminImageModelProfile | undefined): string {
  const options = { ...profile?.modelConfig };
  if (profile?.provider === AdminImageModelProfileProvider.Comfyui) {
    delete options['workflow'];
    delete options['nodes'];
  }
  return Object.keys(options).length ? JSON.stringify(options, null, 2) : '';
}

@Component({
  selector: 'app-image-profile-dialog',
  imports: [
    ComfyWorkflowEditorComponent,
    TooltipAriaLabelDirective,
    FormField,
    MatAutocompleteModule,
    MatButtonModule,
    MatCheckboxModule,
    MatDialogModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatProgressSpinnerModule,
    MatSelectModule,
    MatSlideToggleModule,
    MatTooltipModule,
    TranslocoModule,
  ],
  templateUrl: './image-profile-dialog.component.html',
  changeDetection: ChangeDetectionStrategy.Eager,
  styleUrl: './image-profile-dialog.component.scss',
})
export class ImageProfileDialogComponent {
  private readonly dialogRef = inject(
    MatDialogRef<ImageProfileDialogComponent>
  );
  private readonly aiImageService = inject(AIImageGenerationService);
  private readonly aiProvidersService = inject(AIProvidersService);
  private readonly transloco = inject(TranslocoService);
  readonly data = inject<ImageProfileDialogData>(MAT_DIALOG_DATA);

  readonly model = signal<ImageProfileFormValue>({
    name: this.data.profile?.name ?? '',
    description: this.data.profile?.description ?? '',
    provider: this.data.profile?.provider ?? '',
    modelId: this.data.profile?.modelId ?? '',
    enabled: this.data.profile?.enabled ?? true,
    supportsImageInput: this.data.profile?.supportsImageInput ?? false,
    supportsCustomResolutions:
      this.data.profile?.supportsCustomResolutions ?? false,
    usesAspectRatioOnly: Boolean(
      this.data.profile?.usesAspectRatioOnly ?? false
    ),
    ...savedSizes(this.data.profile),
    sortOrder: this.data.profile?.sortOrder ?? 0,
    modelConfigJson: optionsJson(this.data.profile),
  });

  private readonly saved = savedWorkflow(this.data.profile);
  /** ComfyUI only: the uploaded workflow, and the inputs Inkweld fills in. */
  readonly workflow = signal(this.saved.workflow);
  readonly nodes = signal(this.saved.nodes);
  readonly workflowReady = computed(
    () => !!this.workflow() && !!this.nodes().prompt?.length
  );
  readonly workflowTakesSize = computed(
    () => !!(this.nodes().width?.length || this.nodes().height?.length)
  );

  readonly form = form(this.model, schemaPath => {
    required(schemaPath.name, {
      message: () => this.message('admin.imageProfile.nameRequired'),
    });
    required(schemaPath.provider, {
      message: () => this.message('admin.imageProfile.providerRequired'),
    });
    required(schemaPath.modelId, {
      // A ComfyUI workflow names its models itself
      when: ({ valueOf }) => valueOf(schemaPath.provider) !== 'comfyui',
      message: () => this.message('admin.imageProfile.modelIdRequired'),
    });
    applyEach(schemaPath.supportedSizes, item => {
      required(item, {
        // Out of sight, an empty size would block saving without a reason
        when: () => this.listsSizes(),
        message: () => this.message('admin.imageProfile.sizeRequired'),
      });
    });
    validate(schemaPath.modelConfigJson, ({ value }) =>
      parseModelConfig(value()) === null
        ? {
            kind: 'json',
            message: this.message('admin.imageProfile.modelConfigInvalid'),
          }
        : undefined
    );
  });

  readonly showModelConfig = signal(false);
  readonly isLoadingModels = signal(false);
  /** Reading the selected Fal.ai model's schema for its sizes */
  readonly isLoadingModelMetadata = signal(false);
  private metadataRequest = 0;
  readonly availableModels = signal<ExtendedImageModelInfo[]>([]);
  readonly modelSearchTerm = signal('');
  readonly selectedFalaiCategory = signal<FalaiCategory>('text-to-image');

  // Providers that support model browsing (require API fetch)
  readonly browsableProviders = ['openrouter', 'falai', 'workersai'];

  // OpenAI's own models, offered as suggestions. A compatible server (Open
  // WebUI, LocalAI) has others, so any model ID can be typed.
  readonly openaiModels: ExtendedImageModelInfo[] = [
    {
      id: 'gpt-image-1',
      name: 'GPT Image 1',
      description:
        'High-quality image generation with excellent prompt understanding',
      provider: 'openai' as ImageProviderType,
      supportedSizes: ['1024x1024', '1024x1536', '1536x1024', 'auto'],
      supportsQuality: true,
      supportsStyle: false,
      maxImages: 10,
      supportsImageInput: true,
    },
    {
      id: 'gpt-image-1-mini',
      name: 'GPT Image 1 Mini',
      description: 'Fast and cost-effective image generation',
      provider: 'openai' as ImageProviderType,
      supportedSizes: ['1024x1024', '1024x1536', '1536x1024', 'auto'],
      supportsQuality: true,
      supportsStyle: false,
      maxImages: 10,
      supportsImageInput: true,
    },
    {
      id: 'gpt-image-1.5',
      name: 'GPT Image 1.5',
      description: 'Latest GPT image model with enhanced capabilities',
      provider: 'openai' as ImageProviderType,
      supportedSizes: ['1024x1024', '1024x1536', '1536x1024', 'auto'],
      supportsQuality: true,
      supportsStyle: false,
      maxImages: 10,
      supportsImageInput: true,
    },
  ];

  // Fal.ai category options
  readonly falaiCategories: {
    value: FalaiCategory;
    label: string;
    supportsImageInput: boolean;
  }[] = [
    {
      value: 'text-to-image',
      label: 'Text to Image',
      supportsImageInput: false,
    },
    {
      value: 'image-to-image',
      label: 'Image to Image',
      supportsImageInput: true,
    },
  ];

  /**
   * OpenRouter supported aspect ratios.
   * All OpenRouter image models use aspect_ratio only, not pixel dimensions.
   * These are stored directly and sent to the API as-is.
   */
  readonly openrouterAspectRatios = [
    '1:1',
    '2:3',
    '3:2',
    '3:4',
    '4:3',
    '4:5',
    '5:4',
    '9:16',
    '16:9',
    '21:9',
  ];

  // Computed: filter models based on search term. Models keep the
  // provider's order (Fal.ai lists the most-used first).
  readonly filteredModels = computed(() => {
    const models = this.availableModels();
    const search = this.modelSearchTerm().trim().toLowerCase();
    if (!search) {
      return models;
    }
    return models.filter(
      m =>
        m.name.toLowerCase().includes(search) ||
        m.id.toLowerCase().includes(search)
    );
  });

  /** Check if current provider is OpenAI or a server compatible with it */
  isOpenAiProvider(): boolean {
    return this.model().provider === 'openai';
  }

  /** Check if current provider is OpenRouter (uses aspect ratio only) */
  isOpenRouterProvider(): boolean {
    return this.model().provider === 'openrouter';
  }

  /** Check if current provider is Fal.ai (needs category selection first) */
  isFalaiProvider(): boolean {
    return this.model().provider === 'falai';
  }

  /** Check if current provider is Workers AI */
  isWorkersAiProvider(): boolean {
    return this.model().provider === 'workersai';
  }

  /** Check if current provider supports model browsing via API */
  canBrowseModels(): boolean {
    const provider = this.model().provider;
    return !!provider && this.browsableProviders.includes(provider);
  }

  /** Check if provider requires manual model ID entry */
  isManualModelEntry(): boolean {
    return this.model().provider === 'stable-diffusion';
  }

  /** Check if current provider is ComfyUI, which draws with a workflow */
  isComfyUiProvider(): boolean {
    return this.model().provider === 'comfyui';
  }

  /** Whether the profile lists sizes, or something else decides on them. */
  listsSizes(): boolean {
    return (
      !this.isOpenRouterProvider() &&
      (!this.isComfyUiProvider() || this.workflowTakesSize())
    );
  }

  canSubmit(): boolean {
    return (
      this.form().valid() && (!this.isComfyUiProvider() || this.workflowReady())
    );
  }

  constructor() {
    if (this.model().modelConfigJson) {
      this.showModelConfig.set(true);
    }
  }

  /** The current language's text for a validation message. */
  private message(key: string): string {
    return this.transloco.translate(key);
  }

  get isEditMode(): boolean {
    return this.data.mode === 'edit';
  }

  get sizesArray(): string[] {
    return this.model().supportedSizes;
  }

  addSize(): void {
    this.model.update(m => ({
      ...m,
      supportedSizes: [...m.supportedSizes, ''],
    }));
  }

  removeSize(index: number): void {
    this.model.update(m => {
      const removed = m.supportedSizes[index];
      const nextSizes = m.supportedSizes.filter((_, i) => i !== index);
      // If the removed size was the current default, clear or reset it.
      const defaultSize =
        removed && m.defaultSize === removed
          ? (nextSizes[0] ?? '')
          : m.defaultSize;
      return { ...m, supportedSizes: nextSizes, defaultSize };
    });
  }

  toggleModelConfig(): void {
    // Folded away, a mistake would keep Save disabled without a reason in sight
    if (this.showModelConfig() && this.form.modelConfigJson().invalid()) {
      this.form.modelConfigJson().markAsTouched();
      return;
    }
    this.showModelConfig.update(v => !v);
  }

  /** Load the model list the first time the model field is focused. */
  ensureModelsLoaded(): void {
    if (this.availableModels().length === 0 && !this.isLoadingModels()) {
      void this.loadModelsForProvider();
    }
  }

  /** Load available models for the selected provider from dynamic API */
  async loadModelsForProvider(): Promise<void> {
    const provider = this.model().provider;
    if (this.isOpenAiProvider()) {
      this.availableModels.set(this.openaiModels);
      return;
    }
    if (!provider || !this.browsableProviders.includes(provider)) {
      this.availableModels.set([]);
      return;
    }

    this.isLoadingModels.set(true);
    try {
      let models: ImageModelInfo[] = [];

      if (provider === 'openrouter') {
        // Fetch from OpenRouter image models API
        const response = await firstValueFrom(
          this.aiProvidersService.getOpenRouterImageModels()
        );
        models =
          response?.models?.map(m => ({
            id: m.id,
            name: m.name,
            description: m.description,
            provider: 'openrouter' as ImageProviderType,
            supportedSizes: [],
            supportsQuality: false,
            supportsStyle: false,
            supportsImageInput: m.supportsImageInput ?? false, // From API
            maxImages: 1,
          })) ?? [];
      } else if (provider === 'falai') {
        // Fetch from Fal.ai models API with selected category
        const category = this.selectedFalaiCategory();
        const response = await firstValueFrom(
          this.aiProvidersService.getFalaiModels(category)
        );
        // Determine supportsImageInput based on category
        const supportsImageInput = category === 'image-to-image';
        models =
          response?.models?.map(m => ({
            id: m.id,
            name: m.name,
            description: m.description,
            provider: 'falai' as ImageProviderType,
            supportedSizes: [],
            supportsQuality: false,
            supportsStyle: false,
            supportsImageInput,
            maxImages: 4,
          })) ?? [];
      } else if (provider === 'workersai') {
        // Fetch from Workers AI image models API
        const response = await firstValueFrom(
          this.aiProvidersService.getWorkersAiImageModels()
        );
        models =
          response?.models?.map(m => ({
            id: m.id,
            name: m.name,
            description: m.description,
            provider: 'workersai' as ImageProviderType,
            // Workers AI FLUX.2 models support various aspect ratios
            supportedSizes: [
              '512x512',
              '1024x1024',
              '1024x768',
              '768x1024',
              '1280x768',
              '768x1280',
              '1536x1024',
              '1024x1536',
            ],
            supportsQuality: false,
            supportsStyle: false,
            supportsImageInput: m.id?.includes('flux-2') ?? false,
            maxImages: 1,
          })) ?? [];
      } else {
        // Other providers list their models through the generic endpoint
        const response = await firstValueFrom(
          this.aiImageService.getProviderModels(provider as ImageProviderType)
        );
        models = response?.models ?? [];
      }

      this.availableModels.set(models);
    } catch (error) {
      console.error('Failed to load models:', error);
      this.availableModels.set([]);
    } finally {
      this.isLoadingModels.set(false);
    }
  }

  /** Handle provider change */
  onProviderChange(): void {
    // Reset models and category when provider changes
    this.availableModels.set([]);
    this.modelSearchTerm.set('');
    this.cancelModelMetadata();
    this.selectedFalaiCategory.set('text-to-image');

    // Atomically clear all provider-specific state before applying the new
    // provider's configuration, so stale sizes/flags don't leak across
    // provider switches.
    this.model.update(m => ({
      ...m,
      modelId: '',
      supportedSizes: [],
      defaultSize: '',
      supportsImageInput: false,
      supportsCustomResolutions: false,
      usesAspectRatioOnly: false,
    }));
    this.workflow.set(null);
    this.nodes.set({});
    // Hidden for ComfyUI, where a mistake in it would block saving unseen
    if (this.isComfyUiProvider()) this.form.modelConfigJson().value.set('');

    // For OpenAI, set available models immediately (hardcoded)
    // All OpenAI image models support image input
    if (this.isOpenAiProvider()) {
      this.availableModels.set(this.openaiModels);
      this.model.update(m => ({
        ...m,
        usesAspectRatioOnly: false,
        supportsImageInput: true,
      }));
    } else if (this.isOpenRouterProvider()) {
      // OpenRouter uses aspect ratio only - auto-configure
      this.model.update(m => ({
        ...m,
        usesAspectRatioOnly: true,
        supportsCustomResolutions: false,
        supportedSizes: [...this.openrouterAspectRatios],
        defaultSize: '1:1',
      }));

      void this.loadModelsForProvider();
    } else if (this.isWorkersAiProvider()) {
      // Workers AI uses pixel dimensions, not aspect ratios
      this.model.update(m => ({
        ...m,
        usesAspectRatioOnly: false,
        supportsCustomResolutions: true,
        supportedSizes: [
          '512x512',
          '1024x1024',
          '1024x768',
          '768x1024',
          '1280x768',
          '768x1280',
          '1536x1024',
          '1024x1536',
        ],
        defaultSize: '1024x1024',
      }));

      void this.loadModelsForProvider();
    } else if (this.canBrowseModels() && !this.isFalaiProvider()) {
      void this.loadModelsForProvider();
    }
    // For Fal.ai, wait for category selection before loading
  }

  /** Handle Fal.ai category change */
  onFalaiCategoryChange(category: FalaiCategory): void {
    this.selectedFalaiCategory.set(category);
    this.model.update(m => ({ ...m, modelId: '' }));
    this.availableModels.set([]);
    this.modelSearchTerm.set('');
    this.cancelModelMetadata();

    // Auto-set supportsImageInput based on category
    const categoryConfig = this.falaiCategories.find(c => c.value === category);
    if (categoryConfig) {
      this.model.update(m => ({
        ...m,
        supportsImageInput: categoryConfig.supportsImageInput,
      }));
    }

    // Load models for the selected category
    void this.loadModelsForProvider();
  }

  /** Handle model selection from autocomplete or dropdown */
  selectModel(model: ExtendedImageModelInfo): void {
    this.model.update(m => ({
      ...m,
      modelId: model.id,
      // Name the profile after the model unless the admin already named it.
      name: m.name.trim() ? m.name : model.name,
      supportsImageInput: model.supportsImageInput ?? false,
    }));

    // Auto-fill supported sizes if available
    if (model.supportedSizes?.length) {
      this.model.update(m => ({
        ...m,
        supportedSizes: [...model.supportedSizes],
        defaultSize: model.supportedSizes[0],
      }));
    }

    // The Fal.ai list carries no size info; read it from the model's schema.
    if (this.isFalaiProvider()) {
      void this.applyFalaiModelMetadata(model.id);
    }
  }

  /**
   * Fill sizes and size flags from a Fal.ai model's input schema, so the
   * profile sends the input the model actually reads (aspect ratio +
   * resolution, or pixel dimensions).
   */
  private async applyFalaiModelMetadata(modelId: string): Promise<void> {
    const request = ++this.metadataRequest;
    this.isLoadingModelMetadata.set(true);
    try {
      const info = await firstValueFrom(
        this.aiProvidersService.getFalaiModelMetadata(modelId)
      );
      // Ignore a late answer once another model has been picked.
      if (request !== this.metadataRequest) return;
      if (
        !info ||
        info.sizeMode === FalaiModelMetadataSizeMode.Unknown ||
        !info.supportedSizes.length
      ) {
        return;
      }
      this.model.update(m => ({
        ...m,
        supportedSizes: [...info.supportedSizes],
        defaultSize: info.defaultSize ?? info.supportedSizes[0],
        usesAspectRatioOnly: info.usesAspectRatioOnly,
        supportsCustomResolutions: info.supportsCustomResolutions,
        supportsImageInput: m.supportsImageInput || info.supportsImageInput,
      }));
    } catch (error) {
      // Sizes stay editable by hand if the schema can't be read.
      console.error('Failed to load model metadata:', error);
    } finally {
      if (request === this.metadataRequest) {
        this.isLoadingModelMetadata.set(false);
      }
    }
  }

  /** Drop a pending schema read so it can't overwrite a newer choice. */
  private cancelModelMetadata(): void {
    this.metadataRequest++;
    this.isLoadingModelMetadata.set(false);
  }

  /** Update search term for filtering */
  onModelSearchInput(event: Event): void {
    const input = event.target as HTMLInputElement;
    this.modelSearchTerm.set(input.value);
  }

  /** Display function for autocomplete */
  displayModel(model: ImageModelInfo | string): string {
    if (typeof model === 'string') {
      return model;
    }
    return model?.name ?? '';
  }

  onSubmit(): void {
    if (!this.canSubmit()) {
      // Mark all fields touched so validation errors are visible when the
      // user tries to save an invalid form (e.g. OpenAI model not selected).
      this.form().markAsTouched();
      return;
    }

    const values = this.model();
    const options = parseModelConfig(values.modelConfigJson);
    // Leaving a field out of an update keeps its old value; null clears it
    const blank = this.isEditMode ? null : undefined;

    const result = {
      name: values.name.trim(),
      description: values.description?.trim() || blank,
      provider: values.provider as UpdateImageModelProfileRequestProvider,
      modelId: values.modelId.trim(),
      enabled: values.enabled,
      supportsImageInput: values.supportsImageInput,
      supportsCustomResolutions: values.supportsCustomResolutions,
      usesAspectRatioOnly: values.usesAspectRatioOnly,
      supportedSizes:
        values.supportedSizes.length > 0 ? values.supportedSizes : blank,
      defaultSize: values.defaultSize || blank,
      sortOrder: values.sortOrder,
      modelConfig: options ?? blank,
      ...this.workflowSettings(options),
    } satisfies UpdateImageModelProfileRequest;

    this.dialogRef.close(result);
  }

  /** What a ComfyUI workflow decides about its profile. */
  private workflowSettings(
    options: Record<string, unknown> | null | undefined
  ): Partial<UpdateImageModelProfileRequest> {
    const workflow = this.workflow();
    if (!this.isComfyUiProvider() || !workflow) return {};
    const nodes = this.nodes();
    return {
      modelId: mainModel(workflow) ?? WORKFLOW_MODEL_ID,
      modelConfig: { ...options, workflow, nodes },
      supportsImageInput: !!nodes.reference_image?.length,
      ...(this.workflowTakesSize()
        ? {}
        : { supportedSizes: [OWN_SIZE], defaultSize: OWN_SIZE }),
    };
  }

  onCancel(): void {
    this.dialogRef.close();
  }
}
