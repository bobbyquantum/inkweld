import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  type OnInit,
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
import { serverReason } from '@utils/server-reason';
import {
  type AdminImageModelProfile,
  AdminImageModelProfileProvider,
  type AdminListImageProviders200ResponseInner,
  AIImageGenerationService,
  AIProvidersService,
  FalaiModelMetadataSizeMode,
  type UpdateImageModelProfileRequest,
  type UpdateImageModelProfileRequestProvider,
} from 'api-client';
import { firstValueFrom, map, type Observable } from 'rxjs';

import { ComfyWorkflowEditorComponent } from '../comfy-workflow-editor/comfy-workflow-editor.component';

export interface ImageProfileDialogData {
  mode: 'create' | 'edit';
  profile?: AdminImageModelProfile;
  providers: AdminListImageProviders200ResponseInner[];
  /** The addresses of the servers of one's own, by provider */
  ownServers?: Partial<Record<string, string>>;
}

/** Fal.ai category types - must match backend enum */
type FalaiCategory =
  'text-to-image' | 'image-to-image' | 'image-to-video' | 'text-to-video';

/** A model that the form offers. */
interface OfferedModel {
  id: string;
  name: string;
  description?: string;
  /** Left out when it isn't known: the switch then stays as it is */
  supportsImageInput?: boolean;
}

/** What the form offers, and what went wrong when a provider gave no list. */
interface ModelList {
  models: OfferedModel[];
  error?: unknown;
}

/** The models that a provider lists, or none and the reason. */
async function readList<T>(
  request: Observable<{ models: T[] }>
): Promise<{ models: T[]; error?: unknown }> {
  try {
    const { models } = await firstValueFrom(request);
    return { models };
  } catch (error) {
    console.error('Failed to load models:', error);
    return { models: [], error };
  }
}

const OPENAI_SIZES = ['1024x1024', '1024x1536', '1536x1024', 'auto'];

/** Workers AI FLUX.2 models support various aspect ratios */
const WORKERS_AI_SIZES = [
  '512x512',
  '1024x1024',
  '1024x768',
  '768x1024',
  '1280x768',
  '768x1280',
  '1536x1024',
  '1024x1536',
];

/** `defaultSizeRow` of a profile without a default size */
const NO_DEFAULT_SIZE = -1;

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
  /** The default among `supportedSizes`, by its place: the text can be edited */
  defaultSizeRow: number;
  /** The default of a profile without a list, which the form doesn't show */
  unlistedDefaultSize: string | null;
  sortOrder: number;
  modelConfigJson: string;
}

/** The form's fields for a list of sizes and the default among them. */
function sizeFields(
  sizes: string[],
  defaultSize: string | null = null
): Pick<
  ImageProfileFormValue,
  'supportedSizes' | 'defaultSizeRow' | 'unlistedDefaultSize'
> {
  return {
    supportedSizes: [...sizes],
    defaultSizeRow: defaultSize === null ? -1 : sizes.indexOf(defaultSize),
    unlistedDefaultSize: sizes.length > 0 ? null : defaultSize,
  };
}

/** A size as the server knows it: "1024 × 1536" is meant to be "1024x1536". */
function cleanSize(size: string): string {
  return size.replace(/\s/g, '').replace(/(\d)[xX×](?=\d)/, '$1x');
}

/**
 * Whether the server and the writer's dialog can read a size. Same rule as
 * `isImageSize` in the backend's `ai-image.routes.ts`.
 */
function isImageSize(size: string): boolean {
  return (
    size === 'auto' ||
    /^\d{1,5}x\d{1,5}$/.test(size) ||
    /^\d+(?:\.\d+)?:\d+(?:\.\d+)?(?:@[A-Za-z0-9]{1,16})?$/.test(size)
  );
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

/** The sizes to edit. For ComfyUI "auto" is none; others have it as a size. */
function savedSizes(
  profile: AdminImageModelProfile | undefined
): ReturnType<typeof sizeFields> {
  const sizes = profile?.supportedSizes ?? [];
  const size = profile?.defaultSize;
  if (profile?.provider !== AdminImageModelProfileProvider.Comfyui) {
    return sizeFields(sizes, size);
  }
  return sizeFields(
    sizes.filter(item => item !== OWN_SIZE),
    size === OWN_SIZE ? null : size
  );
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
export class ImageProfileDialogComponent implements OnInit {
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
      validate(item, ({ value }) =>
        this.listsSizes() && value() && !isImageSize(cleanSize(value()))
          ? {
              kind: 'size',
              message: this.message('admin.imageProfile.sizeInvalid'),
            }
          : undefined
      );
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
  readonly availableModels = signal<OfferedModel[]>([]);
  /** Why the provider's list is missing, null when it isn't */
  readonly listProblem = signal<string | null>(null);
  private modelsRequest = 0;
  readonly modelSearchTerm = signal('');
  readonly selectedFalaiCategory = signal<FalaiCategory>(
    this.data.profile?.supportsImageInput ? 'image-to-image' : 'text-to-image'
  );
  /** The model whose sizes the form shows */
  private sizesModelId = this.data.profile?.modelId;
  readonly noDefaultSize = NO_DEFAULT_SIZE;

  /** Where the list of models comes from, for providers that have one. */
  private readonly modelLists: Partial<
    Record<string, () => Promise<ModelList>>
  > = {
    openai: () => this.openAiModels(),
    openrouter: () => this.openRouterModels(),
    falai: () => this.falaiModels(this.selectedFalaiCategory()),
    workersai: () => this.workersAiModels(),
    'stable-diffusion': () => this.webUiModels(),
  };

  // Fal.ai category options
  readonly falaiCategories: {
    value: FalaiCategory;
    label: string;
    supportsImageInput: boolean;
  }[] = [
    {
      value: 'text-to-image',
      label: 'admin.imageProfile.textToImage',
      supportsImageInput: false,
    },
    {
      value: 'image-to-image',
      label: 'admin.imageProfile.imageToImage',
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

  /** What the list says when it has nothing to choose from. */
  protected readonly emptyListText = computed(() => {
    if (this.listProblem()) return 'admin.imageProfile.modelListMissing';
    return this.availableModels().length > 0
      ? 'admin.imageProfile.modelNotInList'
      : 'admin.imageProfile.noModelsFound';
  });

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
    return this.model().provider in this.modelLists;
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

  ngOnInit(): void {
    if (this.model().modelConfigJson) {
      this.showModelConfig.set(true);
    }
    // Says straight away why an older profile can't be saved as it is
    if (this.isEditMode) this.form().markAsTouched();
    if (this.isFalaiProvider() && this.model().supportsImageInput) {
      void this.readFalaiCategory(this.model().modelId);
    }
  }

  /** The current language's text for a message. */
  private message(key: string, params?: Record<string, string>): string {
    return this.transloco.translate(key, params);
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
      const supportedSizes = m.supportedSizes.filter((_, i) => i !== index);
      let { defaultSizeRow } = m;
      if (index < defaultSizeRow) defaultSizeRow--;
      // The first of the others takes the place of the default
      else if (index === defaultSizeRow)
        defaultSizeRow = supportedSizes.length > 0 ? 0 : NO_DEFAULT_SIZE;
      return { ...m, supportedSizes, defaultSizeRow };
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

  /**
   * Load the model list the first time the model field is focused, and again
   * as long as there is a problem with it, which may have been solved meanwhile.
   */
  ensureModelsLoaded(): void {
    const isMissing =
      this.availableModels().length === 0 || this.listProblem() !== null;
    if (isMissing && !this.isLoadingModels()) void this.loadModelsForProvider();
  }

  /** Load the models of the selected provider. */
  async loadModelsForProvider(): Promise<void> {
    this.forgetModels();
    const { provider } = this.model();
    const load = this.modelLists[provider];
    if (!load) return;

    const request = this.modelsRequest;
    this.isLoadingModels.set(true);
    const { models, error } = await load();
    // Another provider or model type may have been chosen meanwhile
    if (request !== this.modelsRequest) return;
    this.availableModels.set(models);
    if (error) this.listProblem.set(this.explain(provider, error));
    this.isLoadingModels.set(false);
  }

  /** Empty the list, and drop one that is still on its way. */
  private forgetModels(): void {
    this.modelsRequest++;
    this.isLoadingModels.set(false);
    this.availableModels.set([]);
    this.listProblem.set(null);
  }

  /** What went wrong with a provider's list, and what to look at. */
  private explain(provider: string, error: unknown): string {
    const reason =
      serverReason(error) ??
      this.message('admin.imageProfile.listUnknownProblem');
    const address = this.data.ownServers?.[provider];
    if (!address) {
      return this.message('admin.imageProfile.listProblem', { reason });
    }
    return this.message(
      provider === 'stable-diffusion'
        ? 'admin.imageProfile.webUiProblem'
        : 'admin.imageProfile.ownServerProblem',
      { address, reason }
    );
  }

  /**
   * The picture models that the configured server lists now, with those that
   * Inkweld knows by name first. Only these when OpenAI can't be asked.
   */
  private async openAiModels(): Promise<ModelList> {
    const [{ models: known }, { models: listed, error }] = await Promise.all([
      this.namedModels(),
      readList(this.aiProvidersService.getOpenaiImageModels()),
    ]);
    if (listed.length === 0) {
      // Another server than OpenAI's has none of its models
      return { models: this.data.ownServers?.['openai'] ? [] : known, error };
    }
    return {
      models: [
        ...known.filter(model => listed.some(({ id }) => id === model.id)),
        ...listed
          .filter(({ id }) => !known.some(model => model.id === id))
          .map(({ id, name, description, supportsImageInput = true }) => ({
            id,
            name,
            description,
            supportsImageInput,
          })),
      ],
    };
  }

  /** The models of OpenAI that Inkweld knows by name. */
  private namedModels(): Promise<ModelList> {
    return readList(
      this.aiImageService.getDefaultTextToImageModels().pipe(
        map(({ providers }) => ({
          models: providers.openai.models.map(({ id, name, description }) => ({
            id,
            name,
            description,
            supportsImageInput: true,
          })),
        }))
      )
    );
  }

  private async openRouterModels(): Promise<ModelList> {
    const { models, error } = await readList(
      this.aiProvidersService.getOpenRouterImageModels()
    );
    return {
      models: models.map(({ id, name, supportsImageInput }) => ({
        id,
        name,
        supportsImageInput: supportsImageInput ?? false,
      })),
      error,
    };
  }

  private async falaiModels(category: FalaiCategory): Promise<ModelList> {
    const { models, error } = await readList(
      this.aiProvidersService.getFalaiModels(category)
    );
    const supportsImageInput = category === 'image-to-image';
    return {
      models: models.map(({ id, name }) => ({ id, name, supportsImageInput })),
      error,
    };
  }

  private async workersAiModels(): Promise<ModelList> {
    const { models, error } = await readList(
      this.aiProvidersService.getWorkersAiImageModels()
    );
    return {
      models: models.map(({ id, name }) => ({
        id,
        name,
        supportsImageInput: id.includes('flux-2'),
      })),
      error,
    };
  }

  /**
   * The models of the Stable Diffusion WebUI, after the one that is set there.
   * Each can start from an image, but that makes another kind of image, so
   * whether people may send one along stays a decision of its own.
   */
  private async webUiModels(): Promise<ModelList> {
    const { models, error } = await readList(
      this.aiProvidersService.getStableDiffusionModels()
    );
    return {
      models: [
        {
          id: 'sd-default',
          name: 'Stable Diffusion',
          description: this.message('admin.imageProfile.webUiDefault'),
        },
        ...models.map(({ id, name }) => ({ id, name })),
      ],
      error,
    };
  }

  /** Handle provider change */
  onProviderChange(): void {
    this.forgetModels();
    this.modelSearchTerm.set('');
    this.cancelModelMetadata();
    this.selectedFalaiCategory.set('text-to-image');

    // In one step, so that nothing of the old provider stays with the new one
    this.model.update(m => ({
      ...m,
      modelId: '',
      ...sizeFields([]),
      supportsImageInput: false,
      supportsCustomResolutions: false,
      usesAspectRatioOnly: false,
      ...this.providerSettings(m.provider),
    }));
    this.workflow.set(null);
    this.nodes.set({});
    // Hidden for ComfyUI, where a mistake in it would block saving unseen
    if (this.isComfyUiProvider()) this.form.modelConfigJson().value.set('');

    // Fal.ai's list is long and depends on the type, which may change next
    if (!this.isFalaiProvider()) void this.loadModelsForProvider();
  }

  /** What holds for every model of a provider. */
  private providerSettings(provider: string): Partial<ImageProfileFormValue> {
    switch (provider) {
      case 'openai':
        return {
          ...sizeFields(OPENAI_SIZES, '1024x1024'),
          supportsImageInput: true,
        };
      case 'openrouter':
        return {
          ...sizeFields(this.openrouterAspectRatios, '1:1'),
          usesAspectRatioOnly: true,
        };
      case 'workersai':
        // Pixel dimensions, not aspect ratios
        return {
          ...sizeFields(WORKERS_AI_SIZES, '1024x1024'),
          supportsCustomResolutions: true,
        };
      default:
        return {};
    }
  }

  /** Handle Fal.ai category change */
  onFalaiCategoryChange(category: FalaiCategory): void {
    this.selectedFalaiCategory.set(category);
    this.model.update(m => ({ ...m, modelId: '' }));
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

  /** Handle the choice of a model from the list */
  selectModel(id: string): void {
    const model = this.availableModels().find(m => m.id === id);
    if (!model) return;
    this.modelSearchTerm.set('');
    this.model.update(m => ({
      ...m,
      modelId: model.id,
      // Name the profile after the model unless the admin already named it.
      name: m.name.trim() ? m.name : model.name,
      supportsImageInput: model.supportsImageInput ?? m.supportsImageInput,
    }));

    // The Fal.ai list carries no size info; read it from the model's schema.
    if (this.isFalaiProvider()) {
      // Another model's sizes would stay if this one's can't be read
      if (this.sizesModelId && this.sizesModelId !== id) {
        this.model.update(m => ({
          ...m,
          ...sizeFields([]),
          supportsCustomResolutions: false,
          usesAspectRatioOnly: false,
        }));
      }
      this.sizesModelId = id;
      void this.applyFalaiModelMetadata(id);
    }
  }

  /**
   * Fill sizes and flags from a Fal.ai model's input schema, so the profile
   * sends the input the model actually reads (aspect ratio + resolution, or
   * pixel dimensions, and reference images).
   */
  private async applyFalaiModelMetadata(modelId: string): Promise<void> {
    const request = ++this.metadataRequest;
    this.isLoadingModelMetadata.set(true);
    try {
      const info = await firstValueFrom(
        this.aiProvidersService.getFalaiModelMetadata(modelId)
      );
      // Ignore a late answer once another model has been picked.
      if (request !== this.metadataRequest || !info) return;
      const hasSizes =
        info.sizeMode !== FalaiModelMetadataSizeMode.Unknown &&
        info.supportedSizes.length > 0;
      this.model.update(m => ({
        ...m,
        supportsImageInput: m.supportsImageInput || info.supportsImageInput,
        ...(hasSizes && {
          ...sizeFields(
            info.supportedSizes,
            info.defaultSize ?? info.supportedSizes[0]
          ),
          usesAspectRatioOnly: info.usesAspectRatioOnly,
          supportsCustomResolutions: info.supportsCustomResolutions,
        }),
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

  /**
   * Find out which list the model of a stored profile is from: models of
   * either type can take images.
   */
  private async readFalaiCategory(modelId: string): Promise<void> {
    const request = ++this.metadataRequest;
    try {
      const info = await firstValueFrom(
        this.aiProvidersService.getFalaiModelMetadata(modelId)
      );
      if (request !== this.metadataRequest) return;
      if (info.category === 'text-to-image') {
        this.selectedFalaiCategory.set(info.category);
      }
    } catch (error) {
      console.error('Failed to load model metadata:', error);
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

  onSubmit(): void {
    if (!this.canSubmit()) {
      // Mark all fields touched so validation errors are visible when the
      // user tries to save an invalid form (e.g. OpenAI model not selected).
      this.form().markAsTouched();
      return;
    }

    const values = this.model();
    const options = parseModelConfig(values.modelConfigJson);
    const sizes = values.supportedSizes.map(cleanSize);
    const defaultSize =
      sizes.length > 0
        ? sizes[values.defaultSizeRow]
        : values.unlistedDefaultSize;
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
      supportedSizes: sizes.length > 0 ? sizes : blank,
      defaultSize: defaultSize || blank,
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
