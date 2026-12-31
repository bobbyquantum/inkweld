import { signal } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { type Generator } from '@models/generator';
import { DialogGatewayService } from '@services/core/dialog-gateway.service';
import { GeneratorLibraryService } from '@services/generator/generator-library.service';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { translocoTestProvider } from '../../../testing/transloco-test-provider';
import { GeneratorEditPageComponent } from './generator-edit-page.component';

function makeGenerator(overrides: Partial<Generator> = {}): Generator {
  return {
    id: 'gen-1',
    name: 'Character names',
    icon: 'casino',
    description: 'Names for people',
    category: 'names',
    template: '#first# #last#',
    rules: [
      { key: 'first', entries: [{ text: 'Aldric' }, { text: 'Brynn' }] },
      { key: 'last', entries: [{ text: 'Stonehelm', weight: 3 }] },
    ],
    createdAt: '2020-01-01T00:00:00.000Z',
    ...overrides,
  };
}

/** The component's protected surface, as the tests drive it. */
interface EditorApi {
  name: ReturnType<typeof signal<string>>;
  description: ReturnType<typeof signal<string>>;
  template: ReturnType<typeof signal<string>>;
  rules: ReturnType<
    typeof signal<{ _id: number; key: string; entriesText: string }[]>
  >;
  canSave: () => boolean;
  errors: () => { code: string }[];
  preview: () => { text: string }[];
  onAddRule: () => void;
  onRemoveRule: (id: number) => void;
  onRuleKeyChange: (id: number, key: string) => void;
  onRuleEntriesChange: (id: number, text: string) => void;
  onReroll: () => void;
  onSave: () => void;
  onCancel: () => Promise<void>;
  entryCount: (rule: { entriesText: string }) => number;
}

async function createComponent(
  generatorId: string | null,
  generators: Generator[] = []
) {
  const generatorsSignal = signal<Generator[]>(generators);
  const libraryMock = {
    generators: generatorsSignal.asReadonly(),
    generatorsSignal,
    findGenerator: vi.fn((id: string) =>
      generatorsSignal().find(g => g.id === id)
    ),
    addGenerator: vi.fn(),
    updateGenerator: vi.fn(),
    removeGenerator: vi.fn(),
  };

  const dialogsMock = {
    openConfirmationDialog: vi.fn().mockResolvedValue(false),
  };

  await TestBed.configureTestingModule({
    imports: [translocoTestProvider(), GeneratorEditPageComponent],
    providers: [
      { provide: GeneratorLibraryService, useValue: libraryMock },
      { provide: DialogGatewayService, useValue: dialogsMock },
    ],
  }).compileComponents();

  const fixture: ComponentFixture<GeneratorEditPageComponent> =
    TestBed.createComponent(GeneratorEditPageComponent);
  fixture.componentRef.setInput('generatorId', generatorId);
  fixture.detectChanges();

  return {
    fixture,
    libraryMock,
    dialogsMock,
    api: fixture.componentInstance as unknown as EditorApi,
  };
}

describe('GeneratorEditPageComponent', () => {
  beforeEach(() => {
    TestBed.resetTestingModule();
    vi.clearAllMocks();
  });

  describe('create mode', () => {
    it('starts from a blank draft with a suggested template', async () => {
      const { api } = await createComponent(null);
      expect(api.name()).toBe('');
      expect(api.template()).toBe('#first# #last#');
      expect(api.rules().map(rule => rule.key)).toEqual(['first', 'last']);
    });

    it('cannot save without a name', async () => {
      const { api } = await createComponent(null);
      api.rules.set([{ _id: 1, key: 'first', entriesText: 'Aldric' }]);
      api.template.set('#first#');
      expect(api.canSave()).toBe(false);
    });

    it('adds the generator through the library on save', async () => {
      const { api, libraryMock } = await createComponent(null);
      api.name.set('  Places  ');
      api.description.set(' Towns by the river ');
      api.template.set(' #town# ');
      api.rules.set([
        { _id: 1, key: 'town', entriesText: 'Riverwyn\nAshford | 2' },
      ]);

      expect(api.canSave()).toBe(true);
      api.onSave();

      expect(libraryMock.addGenerator).toHaveBeenCalledWith(
        expect.objectContaining({
          name: 'Places',
          description: 'Towns by the river',
          template: '#town#',
          rules: [
            {
              key: 'town',
              entries: [{ text: 'Riverwyn' }, { text: 'Ashford', weight: 2 }],
            },
          ],
        })
      );
    });
  });

  describe('edit mode', () => {
    it('loads the generator into the draft, weights included', async () => {
      const { api } = await createComponent('gen-1', [makeGenerator()]);
      expect(api.name()).toBe('Character names');
      expect(api.rules()[1].entriesText).toBe('Stonehelm | 3');
    });

    it('updates through the library on save', async () => {
      const { api, libraryMock } = await createComponent('gen-1', [
        makeGenerator(),
      ]);
      api.name.set('Renamed');
      api.onSave();

      expect(libraryMock.updateGenerator).toHaveBeenCalledWith(
        'gen-1',
        expect.objectContaining({ name: 'Renamed' })
      );
    });

    it('reports a generator that has since been deleted', async () => {
      const { fixture } = await createComponent('missing', []);
      const error = fixture.nativeElement.querySelector(
        '[data-testid="generator-edit-error"]'
      );
      expect(error).not.toBeNull();
    });
  });

  describe('validation', () => {
    it('blocks saving while a reference resolves to nothing', async () => {
      const { api, libraryMock } = await createComponent(null);
      api.name.set('Broken');
      api.template.set('#missing#');
      api.rules.set([]);

      expect(api.errors().map(issue => issue.code)).toContain(
        'unknown-reference'
      );
      expect(api.canSave()).toBe(false);

      api.onSave();
      expect(libraryMock.addGenerator).not.toHaveBeenCalled();
    });

    it('blocks saving a rule that can never finish expanding', async () => {
      const { api } = await createComponent(null);
      api.name.set('Looping');
      api.template.set('#a#');
      api.rules.set([{ _id: 1, key: 'a', entriesText: '#a#' }]);

      expect(api.errors().map(issue => issue.code)).toContain(
        'non-terminating'
      );
      expect(api.canSave()).toBe(false);
    });
  });

  describe('preview', () => {
    it('shows candidates for the current draft', async () => {
      const { api } = await createComponent('gen-1', [makeGenerator()]);
      const texts = api.preview().map(result => result.text);
      expect(texts.length).toBeGreaterThan(0);
      for (const text of texts) {
        expect(text).toMatch(/^(Aldric|Brynn) Stonehelm$/);
      }
    });

    it('changes the candidates when re-rolled', async () => {
      const { api } = await createComponent('gen-1', [
        makeGenerator({
          template: '#first#',
          rules: [
            {
              key: 'first',
              entries: Array.from({ length: 40 }, (_, i) => ({
                text: `Name${i}`,
              })),
            },
          ],
        }),
      ]);
      const before = api.preview().map(result => result.text);
      api.onReroll();
      expect(api.preview().map(result => result.text)).not.toEqual(before);
    });

    it('tracks draft edits', async () => {
      const { api } = await createComponent(null);
      api.template.set('#word#');
      api.rules.set([{ _id: 1, key: 'word', entriesText: 'Only' }]);
      expect(api.preview().map(result => result.text)).toEqual(['Only']);
    });
  });

  describe('rule list', () => {
    it('adds, edits and removes rules', async () => {
      const { api } = await createComponent(null);
      api.rules.set([]);
      api.onAddRule();

      const [rule] = api.rules();
      api.onRuleKeyChange(rule._id, 'town');
      api.onRuleEntriesChange(rule._id, 'Riverwyn\n\nAshford');

      expect(api.rules()[0]).toMatchObject({
        key: 'town',
        entriesText: 'Riverwyn\n\nAshford',
      });
      expect(api.entryCount(api.rules()[0])).toBe(2);

      api.onRemoveRule(rule._id);
      expect(api.rules()).toEqual([]);
    });
  });

  describe('untrusted and concurrent input', () => {
    it('keeps the draft when a collaborator changes the library', async () => {
      const { fixture, api, libraryMock } = await createComponent('gen-1', [
        makeGenerator(),
      ]);

      api.name.set('Half-typed name');

      // Another client saves something; the shared signal emits.
      libraryMock.generatorsSignal.set([
        makeGenerator({ name: 'Renamed by someone else' }),
      ]);
      fixture.detectChanges();
      await fixture.whenStable();

      expect(api.name()).toBe('Half-typed name');
    });

    it('saves on top of what a collaborator saved meanwhile', async () => {
      const { api, libraryMock } = await createComponent('gen-1', [
        makeGenerator(),
      ]);
      const [first, last] = makeGenerator().rules;
      const [firstDraft] = api.rules();
      api.onRuleEntriesChange(firstDraft._id, 'Aldric\nBrynn\nMine');
      libraryMock.generatorsSignal.set([
        makeGenerator({
          name: 'Theirs',
          icon: 'star',
          rules: [
            { ...first, entries: [...first.entries, { text: 'Theirs' }] },
            last,
            { key: 'nick', entries: [{ text: 'Red' }] },
          ],
        }),
      ]);
      api.onSave();

      expect(libraryMock.updateGenerator).toHaveBeenCalledTimes(1);
      const [id, saved] = libraryMock.updateGenerator.mock.lastCall as [
        string,
        Generator,
      ];
      expect(id).toBe('gen-1');
      expect(saved).toMatchObject({ name: 'Theirs', icon: 'star' });
      expect(
        saved.rules.map(({ key, entries }) => [
          key,
          entries.map(({ text }) => text).sort(),
        ])
      ).toEqual([
        ['first', ['Aldric', 'Brynn', 'Mine', 'Theirs']],
        ['last', ['Stonehelm']],
        ['nick', ['Red']],
      ]);
    });

    it('stays open when both changes are right but not together', async () => {
      const { fixture, api, libraryMock } = await createComponent('gen-1', [
        makeGenerator({ template: '#first#' }),
      ]);
      const done = vi.fn();
      fixture.componentInstance.done.subscribe(done);
      api.onRemoveRule(api.rules()[1]._id);
      expect(api.canSave()).toBe(true);
      libraryMock.generatorsSignal.set([
        makeGenerator({ name: 'Theirs', template: '#last#' }),
      ]);
      api.onSave();

      expect(libraryMock.updateGenerator).not.toHaveBeenCalled();
      expect(done).not.toHaveBeenCalled();
      expect(api.name()).toBe('Theirs');
      expect(api.template()).toBe('#last#');
      expect(api.rules().map(rule => rule.key)).toEqual(['first']);
      expect(api.canSave()).toBe(false);

      api.template.set('#first#');
      api.onSave();

      expect(libraryMock.updateGenerator).toHaveBeenCalledWith(
        'gen-1',
        expect.objectContaining({
          name: 'Theirs',
          template: '#first#',
          rules: [makeGenerator().rules[0]],
        })
      );
      expect(done).toHaveBeenCalledTimes(1);
    });

    it('keeps what was typed when a collaborator deleted the generator', async () => {
      const { api, libraryMock } = await createComponent('gen-1', [
        makeGenerator(),
      ]);
      api.name.set('Mine');
      libraryMock.generatorsSignal.set([]);
      api.onSave();

      expect(libraryMock.addGenerator).toHaveBeenCalledWith(
        expect.objectContaining({ name: 'Mine', rules: makeGenerator().rules })
      );
    });

    it('fills in when the generator arrives after the editor opened', async () => {
      // Opened against a library that has not synced yet: the editor reports
      // the miss, then loads once the project document catches up.
      const { fixture, api, libraryMock } = await createComponent('gen-1', []);
      expect(
        fixture.nativeElement.querySelector(
          '[data-testid="generator-edit-error"]'
        )
      ).not.toBeNull();

      libraryMock.generatorsSignal.set([makeGenerator()]);
      fixture.detectChanges();
      await fixture.whenStable();
      fixture.detectChanges();

      expect(api.name()).toBe('Character names');
      expect(
        fixture.nativeElement.querySelector(
          '[data-testid="generator-edit-error"]'
        )
      ).toBeNull();
    });

    it('loads a malformed generator without throwing', async () => {
      const malformed = {
        id: 'gen-bad',
        name: 'Broken',
        icon: 'casino',
        description: '',
        category: 'names',
        template: '#a#',
        rules: 'not-an-array',
      } as unknown as Generator;

      const { fixture, api } = await createComponent('gen-bad', [malformed]);

      expect(fixture.nativeElement).toBeTruthy();
      expect(api.rules()).toEqual([]);
      expect(api.name()).toBe('Broken');
    });
  });

  it('emits done on cancel without saving', async () => {
    const { fixture, api, libraryMock } = await createComponent(null);
    const done = vi.fn();
    fixture.componentInstance.done.subscribe(done);

    await api.onCancel();

    expect(done).toHaveBeenCalled();
    expect(libraryMock.addGenerator).not.toHaveBeenCalled();
  });

  it('asks before cancelling away unsaved changes', async () => {
    const { fixture, api, dialogsMock } = await createComponent('gen-1', [
      makeGenerator(),
    ]);
    const done = vi.fn();
    fixture.componentInstance.done.subscribe(done);
    api.name.set('Renamed');

    await api.onCancel();
    expect(done).not.toHaveBeenCalled();

    dialogsMock.openConfirmationDialog.mockResolvedValue(true);
    await api.onCancel();
    expect(done).toHaveBeenCalled();
  });

  it('does not open a new generator with errors already showing', async () => {
    const { fixture, api } = await createComponent(null);
    const host = fixture.nativeElement as HTMLElement;
    expect(host.querySelector('.issue')).toBeNull();

    api.name.set('Places');
    fixture.detectChanges();
    expect(host.querySelector('.issue')).not.toBeNull();
  });
});
