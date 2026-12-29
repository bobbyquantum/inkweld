import { provideZonelessChangeDetection } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { MatSelect } from '@angular/material/select';
import { By } from '@angular/platform-browser';

import { translocoTestProvider } from '../../../../../testing/transloco-test-provider';
import { AiModelSelectComponent } from './ai-model-select.component';

const LUNA = { id: 'gpt-6-luna', name: 'GPT-6 Luna', provider: 'OpenAI' };
const HAIKU = {
  id: 'claude-haiku-5-5',
  name: 'Claude Haiku 5.5',
  provider: 'Anthropic',
};

describe('AiModelSelectComponent', () => {
  let fixture: ComponentFixture<AiModelSelectComponent>;

  /** What the list holds, line by line, after this was typed into its search. */
  const open = async (
    inputs: Partial<{
      models: (typeof LUNA)[];
      chosen: string;
      defaultModel: { id: string; name: string };
      complete: boolean;
    }> = {},
    search?: string
  ): Promise<string[]> => {
    const all = {
      label: 'Lint model',
      searchLabel: 'Search lint models',
      models: [LUNA, HAIKU],
      chosen: '',
      emptyText: 'Nothing here yet',
      ...inputs,
    };
    for (const [name, value] of Object.entries(all)) {
      fixture.componentRef.setInput(name, value);
    }
    await fixture.whenStable();
    const select = matSelect();
    select.open();
    await fixture.whenStable();
    if (search !== undefined) {
      const field = document.querySelector<HTMLInputElement>(
        '[data-testid="model-search-input"]'
      )!;
      field.value = search;
      field.dispatchEvent(new Event('input'));
      await fixture.whenStable();
    }
    return select.options.map(option =>
      option.viewValue.replace(/\s+/g, ' ').trim()
    );
  };

  const matSelect = () =>
    fixture.debugElement.query(By.directive(MatSelect))
      .componentInstance as MatSelect;

  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [translocoTestProvider(), AiModelSelectComponent],
      providers: [provideZonelessChangeDetection()],
    });
    fixture = TestBed.createComponent(AiModelSelectComponent);
  });

  it('offers the default model and all others', async () => {
    expect(await open({ defaultModel: LUNA })).toEqual([
      'Use Default (GPT-6 Luna)',
      'GPT-6 Luna OpenAI',
      'Claude Haiku 5.5 Anthropic',
    ]);
  });

  it.each([
    ['name', 'claude h'],
    ['ID', 'haiku-5-5'],
    ['provider', ' ANTHROPIC '],
  ])('finds a model by its %s', async (_, search) => {
    const found = await open({}, search);

    expect(found.slice(0, 2)).toEqual([
      'Use Default',
      'Claude Haiku 5.5 Anthropic',
    ]);
  });

  it('takes a name that is not on the list', async () => {
    expect(await open({}, 'gpt-7 ')).toEqual([
      'Use Default',
      'No models matching "gpt-7 "',
      'Use "gpt-7"',
    ]);
  });

  it('still shows a chosen model that is not on the list', async () => {
    expect(await open({ chosen: 'gpt-4o' })).toContain('gpt-4o');
    expect(matSelect().triggerValue.trim()).toBe('gpt-4o');
  });

  it('marks what is missing once the whole list is there', async () => {
    const chosen = 'gpt-4o';
    const defaultModel = { id: 'gpt-4o-mini', name: 'GPT-4o Mini' };

    const lines = await open({ chosen, defaultModel, complete: true });

    expect(lines.slice(0, 2)).toEqual([
      'Use Default (GPT-4o Mini) Not listed',
      'gpt-4o Not listed',
    ]);
  });

  it('says why it is empty', async () => {
    expect(await open({ models: [] })).toEqual([
      'Use Default',
      'Nothing here yet',
    ]);
  });

  it('reports a choice, and shows all models the next time', async () => {
    const choices: string[] = [];
    fixture.componentInstance.selectionChange.subscribe(({ value }) =>
      choices.push(value)
    );
    await open({}, 'haiku');

    matSelect().options.get(1)!._selectViaInteraction();
    await fixture.whenStable();

    expect(choices).toEqual(['claude-haiku-5-5']);
    expect(await open()).toContain('GPT-6 Luna OpenAI');
  });

  it('has a name for screen readers', async () => {
    await open();

    const combobox = fixture.debugElement.query(By.css('[role="combobox"]'))
      .nativeElement as HTMLElement;
    expect(combobox.getAttribute('aria-label')).toBe('Lint model');
  });
});
