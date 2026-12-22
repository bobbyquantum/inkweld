import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { StoryEditorService } from '@services/visual-novel/story-editor.service';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { translocoTestProvider } from '../../../../testing/transloco-test-provider';
import {
  conversationElement,
  FakeProjectState,
  novelWith,
  storyEditorProviders,
  variable,
} from '../../../../testing/visual-novel-testing';
import {
  ClauseFieldsComponent,
  type ClauseFieldsMode,
} from './clause-fields.component';

type Field = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;

describe('ClauseFieldsComponent', () => {
  let fixture: ComponentFixture<ClauseFieldsComponent>;
  let story: StoryEditorService;
  let changes: string[];

  function show(mode: ClauseFieldsMode, value: string | null = null): void {
    fixture = TestBed.createComponent(ClauseFieldsComponent);
    fixture.componentRef.setInput('mode', mode);
    fixture.componentRef.setInput('value', value);
    // Changes go to the document and come back, as they do in the editor.
    fixture.componentInstance.changed.subscribe(text => {
      changes.push(text);
      fixture.componentRef.setInput('value', text || null);
    });
    fixture.detectChanges();
  }

  const all = <T extends HTMLElement>(id: string) =>
    Array.from(
      (fixture.nativeElement as HTMLElement).querySelectorAll<T>(
        `[data-testid="${id}"]`
      )
    );
  const field = (id: string, row = 0) => all<Field>(id)[row];
  const click = (id: string, row = 0) => {
    all(id)[row].click();
    fixture.detectChanges();
  };
  const fill = (id: string, value: string, event = 'change', row = 0) => {
    field(id, row).value = value;
    field(id, row).dispatchEvent(new Event(event));
    fixture.detectChanges();
  };
  /** The rows as a writer reads them. */
  const rows = () =>
    all('clause-row').map(row =>
      Array.from(row.querySelectorAll<Field>('select, input'))
        .map(f =>
          f instanceof HTMLSelectElement
            ? // jsdom ignores `selected` in a template on an option added later.
              (
                f.querySelector('option[selected]') ?? f.selectedOptions[0]
              ).textContent?.trim()
            : f.value
        )
        .join(' ')
    );

  beforeEach(() => {
    changes = [];
    TestBed.configureTestingModule({
      imports: [ClauseFieldsComponent, translocoTestProvider()],
      providers: storyEditorProviders(
        new FakeProjectState([
          conversationElement('c1', 'Arrival'),
          novelWith({
            chapters: ['c1'],
            variables: [
              variable('trust', 'number', 'Trust'),
              variable('met_mara', 'flag', 'Met Mara'),
              variable('nickname', 'text'),
            ],
          }),
        ])
      ),
    });
    story = TestBed.inject(StoryEditorService);
    story.documentId.set('c1');
  });

  afterEach(() => fixture.destroy());

  it('shows a condition as rows', () => {
    show(
      'condition',
      'trust >= 3 and not met_mara and nickname != "Mouse" and luck > 1'
    );
    expect(rows()).toEqual([
      'Trust at least 3',
      'Met Mara no',
      'nickname is not Mouse',
      'luck more than 1',
    ]);
  });

  it('shows changes as rows', () => {
    show('effects', 'trust -= 2; met_mara');
    expect(rows()).toEqual(['Trust goes down by 2', 'Met Mara yes']);
  });

  it('adds, edits and removes rows', () => {
    show('condition');
    click('clause-add');
    fill('clause-operator', '<');
    fill('clause-value', '5');
    click('clause-add');
    fill('clause-variable', 'met_mara', 'change', 1);
    fill('clause-value', 'false', 'change', 1);
    expect(rows()).toEqual(['Trust less than 5', 'Met Mara no']);
    expect(changes.at(-1)).toBe('trust < 5 and not met_mara');
    click('clause-remove');
    expect(changes.at(-1)).toBe('not met_mara');
    click('clause-remove');
    expect(changes.at(-1)).toBe('');
    expect(rows()).toEqual([]);
  });

  it('keeps quotes and digits typed as a text value', () => {
    show('effects', 'nickname = ""');
    fill('clause-value', 'The "Fox" 2');
    expect(changes.at(-1)).toBe(String.raw`nickname = "The \"Fox\" 2"`);
    expect(rows()).toEqual(['nickname becomes The "Fox" 2']);
  });

  it('reads "is not yes" as no, and changes it to yes', () => {
    show('condition', 'met_mara != true');
    expect(rows()).toEqual(['Met Mara no']);
    fill('clause-value', 'true');
    expect(changes.at(-1)).toBe('met_mara');
  });

  describe('as text', () => {
    it('switches between rows and text', () => {
      show('condition', 'trust >= 3');
      click('clause-toggle-text');
      fill('clause-text', 'trust >= 4 and met_mara', 'input');
      expect(changes).toEqual(['trust >= 4 and met_mara']);
      click('clause-toggle-text');
      expect(rows()).toEqual(['Trust at least 4', 'Met Mara yes']);
    });

    it('shows what does not fit in rows as text only', () => {
      show('condition', 'trust > 3 or seen("ship")');
      expect(field('clause-text').value).toBe('trust > 3 or seen("ship")');
      expect(all('clause-toggle-text')).toHaveLength(0);
      expect(all('clause-add')).toHaveLength(0);
    });

    it.each([
      ['condition', 'trust >=', "This condition can't be read"],
      ['effects', 'trust + 1', "These changes can't be read"],
    ] as const)('reports a broken %s', (mode, source, message) => {
      show(mode, 'trust > 3 or');
      fill('clause-text', source, 'input');
      expect(field('clause-text').getAttribute('aria-invalid')).toBe('true');
      expect(fixture.nativeElement.textContent).toContain(message);
      // It stays a text field while it is being typed in.
      fill('clause-text', 'met_mara', 'input');
      expect(field('clause-text').value).toBe('met_mara');
      click('clause-toggle-text');
      expect(rows()).toEqual(['Met Mara yes']);
    });

    it('leaves the space at the end while the writer is deleting a word', () => {
      show('condition', 'trust > 3 or met');
      fill('clause-text', 'trust > 3 or ', 'input');
      expect(changes).toEqual(['trust > 3 or']);
      expect(field('clause-text').value).toBe('trust > 3 or ');
    });

    it('follows a change made elsewhere, such as an undo', () => {
      show('condition', 'trust > 3 or met_mara');
      fixture.componentRef.setInput('value', 'trust > 2');
      fixture.detectChanges();
      expect(rows()).toEqual(['Trust more than 2']);
    });
  });

  describe('a new variable', () => {
    it('is added to the novel and used in the row', () => {
      show('condition', 'trust >= 3');
      fill('clause-variable', '+new');
      fill('clause-new-name', 'Knows the secret', 'input');
      fill('clause-new-type', 'flag');
      click('clause-new-create');
      expect(changes).toEqual(['knows_the_secret']);
      expect(rows()).toEqual(['Knows the secret yes']);
      expect(story.variables().at(-1)).toMatchObject({
        name: 'knows_the_secret',
        type: 'flag',
      });
      expect(all('clause-new-variable')).toHaveLength(0);
    });

    it('is asked for first when the novel has none yet', () => {
      TestBed.inject(StoryEditorService).documentId.set(null);
      show('effects');
      click('clause-add');
      expect(all('clause-new-variable')).toHaveLength(1);
      expect(all('clause-add')).toHaveLength(0);
    });

    it('is made with Enter, but not without a name', () => {
      show('effects', 'trust += 1');
      fill('clause-variable', '+new');
      const enter = () => {
        field('clause-new-name').dispatchEvent(
          new KeyboardEvent('keydown', { key: 'Enter' })
        );
        fixture.detectChanges();
      };
      enter();
      expect(changes).toEqual([]);
      fill('clause-new-name', 'Luck', 'input');
      enter();
      expect(changes).toEqual(['luck = true']);
    });

    it('leaves the row as it was when cancelled', () => {
      show('condition', 'trust >= 3');
      fill('clause-variable', '+new');
      all('clause-new-variable')[0]
        .querySelector<HTMLElement>('[aria-label="Cancel"]')
        ?.click();
      fixture.detectChanges();
      expect(rows()).toEqual(['Trust at least 3']);
      expect(changes).toEqual([]);
    });
  });
});
