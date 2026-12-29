import { provideZonelessChangeDetection } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { type ComfyWorkflow, type NodeMapping } from '@utils/comfy-workflow';
import {
  AdminImageProfilesService,
  type ComfyUiWorkflowInspection,
} from 'api-client';
import { of, Subject, throwError } from 'rxjs';
import { vi } from 'vitest';

import { TEXT_TO_IMAGE_WORKFLOW } from '../../../../../testing/comfy-workflows';
import { translocoTestProvider } from '../../../../../testing/transloco-test-provider';
import { ComfyWorkflowEditorComponent } from './comfy-workflow-editor.component';

const INSPECTION: ComfyUiWorkflowInspection = {
  choices: [
    { node: '459:451', input: 'unet_name', options: ['mine.safetensors'] },
    {
      node: '459:454',
      input: 'vae_name',
      options: ['qwen_image_2.1_vae_bf16.safetensors', 'other.safetensors'],
    },
  ],
  unknownNodes: ['QwenImage21Cache'],
};

describe('ComfyWorkflowEditorComponent', () => {
  let fixture: ComponentFixture<ComfyWorkflowEditorComponent>;
  let component: ComfyWorkflowEditorComponent;
  const inspect = vi.fn();

  const setUp = (
    workflow: ComfyWorkflow | null = null,
    nodes: NodeMapping = {}
  ) => {
    TestBed.configureTestingModule({
      imports: [translocoTestProvider(), ComfyWorkflowEditorComponent],
      providers: [
        provideZonelessChangeDetection(),
        {
          provide: AdminImageProfilesService,
          useValue: { adminInspectComfyUiWorkflow: inspect },
        },
      ],
    });
    fixture = TestBed.createComponent(ComfyWorkflowEditorComponent);
    component = fixture.componentInstance;
    fixture.componentRef.setInput('workflow', workflow);
    fixture.componentRef.setInput('nodes', nodes);
    fixture.detectChanges();
  };

  const element = (testId: string) =>
    (fixture.nativeElement as HTMLElement).querySelector(
      `[data-testid="${testId}"]`
    );

  const upload = async (text: string) => {
    const input = { files: [new File([text], 'workflow.json')], value: 'x' };
    await component.onFileSelected({ target: input } as unknown as Event);
    await fixture.whenStable();
    fixture.detectChanges();
  };

  beforeEach(() => {
    inspect.mockReset().mockReturnValue(of(INSPECTION));
  });

  it('connects an uploaded workflow and shows how', async () => {
    setUp();
    expect(inspect).not.toHaveBeenCalled();
    await upload(JSON.stringify(TEXT_TO_IMAGE_WORKFLOW));

    expect(component.workflow()).toEqual(TEXT_TO_IMAGE_WORKFLOW);
    expect(component.nodes().prompt).toEqual([['459:474', 'on_false']]);
    expect(element('workflow-node-count')?.textContent).toContain('19');
    expect(element('workflow-role-prompt')?.textContent).toContain(
      'If/Else Switch · on_false'
    );
    expect(element('workflow-no-prompt')).toBeNull();
  });

  it.each([
    ['not json', 'not valid JSON'],
    ['{"nodes": [], "links": []}', 'Export (API)'],
  ])('refuses the file %s and keeps the workflow', async (text, reason) => {
    setUp(TEXT_TO_IMAGE_WORKFLOW);
    await upload(text);
    expect(element('workflow-error')?.textContent).toContain(reason);
    expect(component.workflow()).toEqual(TEXT_TO_IMAGE_WORKFLOW);
  });

  it('takes the file picked last when an earlier one is slower', async () => {
    setUp();
    let finish = (_: string) => {};
    const slow = {
      text: () => new Promise<string>(resolve => (finish = resolve)),
    };
    const first = component.onFileSelected({
      target: { files: [slow], value: '' },
    } as unknown as Event);
    await upload(JSON.stringify(TEXT_TO_IMAGE_WORKFLOW));
    finish('{"1": {"class_type": "Slow"}}');
    await first;
    expect(component.workflow()).toEqual(TEXT_TO_IMAGE_WORKFLOW);
  });

  it('does nothing when no file is picked', async () => {
    setUp();
    await component.onFileSelected({
      target: { files: [], value: '' },
    } as unknown as Event);
    expect(component.workflow()).toBeNull();
    expect(component.problem()).toBeNull();
  });

  it('says so while the prompt is connected to nothing', () => {
    setUp(TEXT_TO_IMAGE_WORKFLOW);
    expect(element('workflow-no-prompt')).not.toBeNull();
    component.connect('prompt', [['459:452', 'prompt']]);
    fixture.detectChanges();
    expect(element('workflow-no-prompt')).toBeNull();
  });

  it('warns about a connected input the picture does not use', () => {
    setUp(TEXT_TO_IMAGE_WORKFLOW, { prompt: [['459:471', 'prompt']] });
    expect(element('workflow-unused-prompt')?.textContent).toContain(
      'Generate Text · prompt'
    );
    component.connect('prompt', [['459:474', 'on_false']]);
    fixture.detectChanges();
    expect(element('workflow-unused-prompt')).toBeNull();
  });

  it('leaves out of a list what another one uses', () => {
    setUp(TEXT_TO_IMAGE_WORKFLOW, { prompt: [['459:474', 'on_false']] });
    const options = (role: string) =>
      component
        .fields()
        .find(field => field.role === role)
        ?.options.map(option => option.ref);
    expect(options('prompt')).toContainEqual(['459:474', 'on_false']);
    expect(options('negative_prompt')).not.toContainEqual([
      '459:474',
      'on_false',
    ]);
  });

  it('marks files ComfyUI lacks and takes another one', async () => {
    setUp(TEXT_TO_IMAGE_WORKFLOW);
    await fixture.whenStable();
    fixture.detectChanges();
    const missing = () =>
      component
        .files()
        .filter(file => file.missing)
        .map(file => file.ref);
    expect(missing()).toEqual([['459:451', 'unet_name']]);
    expect(element('workflow-file-missing')).not.toBeNull();
    expect(element('workflow-unknown-nodes')?.textContent).toContain(
      'QwenImage21Cache'
    );

    component.chooseFile(['459:451', 'unet_name'], 'mine.safetensors');
    expect(missing()).toEqual([]);
    expect(component.workflow()?.['459:451'].inputs).toEqual({
      unet_name: 'mine.safetensors',
      weight_dtype: 'default',
    });
  });

  it('still works when ComfyUI does not answer', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    inspect.mockReturnValue(throwError(() => new Error('offline')));
    setUp(TEXT_TO_IMAGE_WORKFLOW);
    await fixture.whenStable();
    fixture.detectChanges();
    expect(element('workflow-server-unavailable')).not.toBeNull();
    expect(component.files()[0].options).toEqual([
      'qwen_image_2.1_turbo_int8_convrot.safetensors',
    ]);
  });

  it('ignores a late answer about an earlier workflow', async () => {
    const late = new Subject<ComfyUiWorkflowInspection>();
    inspect.mockReturnValueOnce(late);
    setUp(TEXT_TO_IMAGE_WORKFLOW);
    inspect.mockReturnValue(of({ choices: [], unknownNodes: [] }));
    await upload(JSON.stringify(TEXT_TO_IMAGE_WORKFLOW));
    late.next(INSPECTION);
    late.complete();
    await fixture.whenStable();
    expect(component.unknownNodes()).toBe('');
  });
});
