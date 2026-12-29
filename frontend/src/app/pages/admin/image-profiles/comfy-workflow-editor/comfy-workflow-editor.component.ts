import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  model,
  type OnInit,
  signal,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatSelectModule } from '@angular/material/select';
import { TranslocoModule } from '@jsverse/transloco';
import {
  COMFY_ROLES,
  type ComfyRole,
  type ComfyWorkflow,
  detectMapping,
  inputChoices,
  type InputRef,
  inputValue,
  modelFileInputs,
  type NodeMapping,
  parseWorkflow,
  sameInput,
  unusedInputs,
  withInputValue,
  type WorkflowProblem,
} from '@utils/comfy-workflow';
import {
  AdminImageProfilesService,
  type ComfyUiWorkflowInspection,
} from 'api-client';
import { firstValueFrom } from 'rxjs';

/** An input as the lists show it. */
interface InputOption {
  ref: InputRef;
  label: string;
  /** Node id and current value, to tell nodes with the same title apart */
  detail: string;
}

const DETAIL_LENGTH = 60;

/**
 * The ComfyUI workflow of an image profile: uploading it, connecting its
 * inputs to what Inkweld fills in, and choosing its model files.
 */
@Component({
  selector: 'app-comfy-workflow-editor',
  imports: [
    MatButtonModule,
    MatFormFieldModule,
    MatIconModule,
    MatSelectModule,
    TranslocoModule,
  ],
  templateUrl: './comfy-workflow-editor.component.html',
  styleUrl: './comfy-workflow-editor.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ComfyWorkflowEditorComponent implements OnInit {
  private readonly profiles = inject(AdminImageProfilesService);

  readonly workflow = model.required<ComfyWorkflow | null>();
  readonly nodes = model.required<NodeMapping>();

  readonly problem = signal<WorkflowProblem | null>(null);
  readonly serverUnavailable = signal(false);
  private readonly inspection = signal<ComfyUiWorkflowInspection | null>(null);
  private inspectionRequest = 0;
  private upload = 0;

  readonly sameInput = sameInput;

  readonly nodeCount = computed(
    () => Object.keys(this.workflow() ?? {}).length
  );

  readonly unknownNodes = computed(
    () => this.inspection()?.unknownNodes.join(', ') ?? ''
  );

  readonly fields = computed(() => {
    const workflow = this.workflow();
    if (!workflow) return [];
    const nodes = this.nodes();
    return COMFY_ROLES.map(role => {
      const value = nodes[role] ?? [];
      const others = COMFY_ROLES.filter(other => other !== role).flatMap(
        other => nodes[other] ?? []
      );
      const choices = inputChoices(workflow, role);
      const connected = value.filter(
        ref => !choices.some(choice => sameInput(choice, ref))
      );
      return {
        role,
        value,
        connected: value
          .map(ref => this.describe(workflow, ref).label)
          .join(', '),
        // Filling these in would go unnoticed
        unused: unusedInputs(workflow, value)
          .map(ref => this.describe(workflow, ref).label)
          .join(', '),
        // An input takes one value, so what another list uses is left out
        options: [...connected, ...choices]
          .filter(ref => !others.some(other => sameInput(other, ref)))
          .map(ref => this.describe(workflow, ref)),
      };
    });
  });

  readonly files = computed(() => {
    const workflow = this.workflow();
    if (!workflow) return [];
    const choices = this.inspection()?.choices ?? [];
    return modelFileInputs(workflow).map(ref => {
      const value = inputValue(workflow, ref) as string;
      const available = choices.find(
        choice => choice.node === ref[0] && choice.input === ref[1]
      )?.options;
      const missing = !!available && !available.includes(value);
      return {
        ...this.describe(workflow, ref),
        value,
        missing,
        options:
          available && !missing ? available : [value, ...(available ?? [])],
      };
    });
  });

  ngOnInit(): void {
    if (this.workflow()) void this.inspect();
  }

  async onFileSelected(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    // The same file can be picked again after a new export
    input.value = '';
    if (!file) return;
    const upload = ++this.upload;
    const workflow = parseWorkflow(await file.text());
    // Another file may have been picked meanwhile
    if (upload !== this.upload) return;
    if (typeof workflow === 'string') {
      this.problem.set(workflow);
      return;
    }
    this.problem.set(null);
    this.workflow.set(workflow);
    this.nodes.set(detectMapping(workflow));
    await this.inspect();
  }

  connect(role: ComfyRole, refs: InputRef[]): void {
    this.nodes.update(nodes => ({ ...nodes, [role]: refs }));
  }

  chooseFile(ref: InputRef, file: string): void {
    this.workflow.update(
      workflow => workflow && withInputValue(workflow, ref, file)
    );
  }

  /** Ask ComfyUI which files it has, and whether it knows every node. */
  private async inspect(): Promise<void> {
    const workflow = this.workflow();
    if (!workflow) return;
    const request = ++this.inspectionRequest;
    this.inspection.set(null);
    this.serverUnavailable.set(false);
    try {
      const inspection = await firstValueFrom(
        this.profiles.adminInspectComfyUiWorkflow({ workflow })
      );
      if (request === this.inspectionRequest) this.inspection.set(inspection);
    } catch (error) {
      if (request !== this.inspectionRequest) return;
      console.warn('Could not check the ComfyUI workflow:', error);
      this.serverUnavailable.set(true);
    }
  }

  private describe(workflow: ComfyWorkflow, ref: InputRef): InputOption {
    const [id, input] = ref;
    const node = workflow[id];
    const value = inputValue(workflow, ref);
    const text =
      typeof value === 'string' || typeof value === 'number'
        ? String(value)
        : '';
    const shown =
      text.length > DETAIL_LENGTH ? `${text.slice(0, DETAIL_LENGTH)}…` : text;
    return {
      ref,
      label: `${node?._meta?.title || node?.class_type || id} · ${input}`,
      detail: `#${id} ${shown}`.trim(),
    };
  }
}
