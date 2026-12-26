import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { StoryEditorService } from '@services/visual-novel/story-editor.service';
import { type Node as PMNode } from 'prosemirror-model';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { translocoTestProvider } from '../../../../testing/transloco-test-provider';
import {
  conversationElement,
  FakeProjectState,
  novelWith,
  storyBlocks,
  storyEditorProviders,
  variable,
} from '../../../../testing/visual-novel-testing';
import { StoryBlockEditorComponent } from './story-block-editor.component';

const { choice, doc, passage, step } = storyBlocks;

describe('StoryBlockEditorComponent', () => {
  let fixture: ComponentFixture<StoryBlockEditorComponent>;
  let story: StoryEditorService;
  let changes: Record<string, string | null>[];
  const branch = vi.fn();
  const pickImage = vi.fn();
  const deleted = vi.fn();
  const createNovel = vi.fn();
  const closed = vi.fn();

  function show(node: PMNode): void {
    fixture = TestBed.createComponent(StoryBlockEditorComponent);
    fixture.componentRef.setInput('anchor', new DOMRect(40, 40, 20, 20));
    fixture.componentRef.setInput('node', node);
    fixture.componentRef.setInput(
      'doc',
      doc(node, passage('ship', 'The ship'), passage('dock', ''))
    );
    const { componentInstance: editor } = fixture;
    editor.changed.subscribe(change => changes.push(change));
    editor.branch.subscribe(branch);
    editor.pickImage.subscribe(pickImage);
    editor.deleted.subscribe(deleted);
    editor.createNovel.subscribe(createNovel);
    editor.closed.subscribe(closed);
    document.body.appendChild(fixture.nativeElement as HTMLElement);
    fixture.detectChanges();
  }

  const find = <T extends HTMLElement>(id: string) =>
    (fixture.nativeElement as HTMLElement).querySelector<T>(
      `[data-testid="${id}"]`
    );
  const target = () => find<HTMLSelectElement>('story-target')!;
  const choose = (value: string) => {
    target().value = value;
    target().dispatchEvent(new Event('change'));
  };
  const check = (id: string, checked: boolean) => {
    const box = find<HTMLInputElement>(id)!;
    box.checked = checked;
    box.dispatchEvent(new Event('change'));
  };
  const chosen = () => target().selectedOptions[0]?.textContent.trim();

  beforeEach(() => {
    vi.clearAllMocks();
    changes = [];
    TestBed.configureTestingModule({
      imports: [StoryBlockEditorComponent, translocoTestProvider()],
      providers: storyEditorProviders(
        new FakeProjectState([
          conversationElement('c1', 'Arrival'),
          conversationElement('c2', 'Departure'),
          novelWith({
            chapters: ['c1', 'c2'],
            variables: [variable('trust', 'number', 'Trust')],
          }),
        ])
      ),
    });
    story = TestBed.inject(StoryEditorService);
    story.documentId.set('c1');
    story.passages.set(new Map([['c2', [{ id: 'deck', title: 'On deck' }]]]));
  });

  afterEach(() => fixture.destroy());

  describe('where a choice leads', () => {
    it('offers the passages here, the story and the other chapters', () => {
      show(choice('Go'));
      const groups = Array.from(target().querySelectorAll('optgroup')).map(
        group => [
          group.label,
          ...Array.from(group.querySelectorAll('option')).map(option =>
            option.textContent.trim()
          ),
        ]
      );
      expect(groups).toEqual([
        ['In this conversation', 'The ship', 'Untitled passage'],
        [
          'Elsewhere in the story',
          'Back to the choices',
          'Next chapter',
          'The end',
        ],
        ['Departure', 'Start of “Departure”', 'On deck'],
      ]);
      expect(chosen()).toBe('Continue below');
    });

    it.each(['ship', 'chapter:c2', 'chapter:c2#deck', ''])(
      'leads it to "%s"',
      value => {
        show(choice('Go', { target: '@next' }));
        expect(chosen()).toBe('Next chapter');
        choose(value);
        expect(changes).toEqual([{ target: value }]);
      }
    );

    it('makes a new passage', () => {
      show(choice('Go'));
      find('story-new-passage')?.click();
      expect(branch).toHaveBeenCalledOnce();
      expect(changes).toEqual([]);
    });

    it('keeps showing a place that is gone', () => {
      story.missingPlaces.set(new Set(['chapter:c2#hold']));
      show(choice('Go', { target: 'chapter:c2#hold' }));
      expect(chosen()).toBe('Departure: hold');
    });
  });

  it('sets when a choice can be picked and what that changes', () => {
    show(choice('Go'));
    find('story-when')
      ?.querySelector<HTMLElement>('[data-testid="clause-add"]')
      ?.click();
    find('story-effects')
      ?.querySelector<HTMLElement>('[data-testid="clause-add"]')
      ?.click();
    check('story-once', true);
    expect(changes).toEqual([
      { when: 'trust >= 1' },
      { effects: 'trust += 1' },
      { once: 'true' },
    ]);
    expect(find('story-hide-locked')).toBeNull();
  });

  it('can hide a choice that is not available, or allow it again', () => {
    show(choice('Go', { when: 'trust > 1', once: 'true' }));
    check('story-hide-locked', true);
    check('story-hide-locked', false);
    check('story-once', false);
    expect(changes).toEqual([
      { locked: 'hide' },
      { locked: null },
      { once: null },
    ]);
  });

  it('asks where a new jump goes, and what an ending is called', () => {
    show(step('jump'));
    expect(target().querySelector('option[selected]')?.textContent.trim()).toBe(
      'Choose where to go'
    );
    expect(find('story-ending-name')).toBeNull();
    fixture.componentRef.setInput('node', step('jump', { target: '@end' }));
    fixture.detectChanges();
    const name = find<HTMLInputElement>('story-ending-name')!;
    name.value = ' Home at last ';
    name.dispatchEvent(new Event('change'));
    expect(changes).toEqual([{ label: 'Home at last' }]);
  });

  it('offers to make a novel for a conversation without one', () => {
    story.documentId.set('elsewhere');
    show(step('if'));
    expect(find('story-when')).toBeNull();
    find('story-create-novel')?.click();
    expect(createNovel).toHaveBeenCalledOnce();
  });

  it('chooses and clears a backdrop', () => {
    show(step('background', { src: 'media://sky.png' }));
    const pick = find('story-pick-image')!;
    pick.click();
    expect(pickImage).toHaveBeenCalledOnce();
    (pick.nextElementSibling as HTMLElement).click();
    expect(changes).toEqual([{ src: null }]);
  });

  it('shows the name of a passage in conditions', () => {
    show(passage('ship', 'The ship'));
    expect(find('story-passage-id')?.textContent).toBe('ship');
    expect(find('story-target')).toBeNull();
  });

  it.each([
    ['else', 'when the conditions above are not met'],
    ['endif', 'whatever the conditions above'],
  ])('explains %s', (kind, hint) => {
    show(step(kind));
    expect(fixture.nativeElement.textContent).toContain(hint);
  });

  it('names a step it does not know, which can only be deleted', () => {
    show(step('goto'));
    const heading = (fixture.nativeElement as HTMLElement).querySelector('h2');
    expect(heading?.textContent).toBe('Unknown step');
    find('story-block-delete')?.click();
    expect(deleted).toHaveBeenCalledOnce();
  });

  it('deletes the block, and closes', () => {
    show(choice('Go'));
    find('story-block-delete')?.click();
    expect(deleted).toHaveBeenCalledOnce();
    find('story-block-close')?.click();
    expect(closed).toHaveBeenCalledOnce();
  });

  it('closes with Escape or a click outside, not one inside', () => {
    show(choice('Go'));
    target().dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    expect(closed).not.toHaveBeenCalled();
    document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    expect(closed).toHaveBeenCalledTimes(1);
    target().dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })
    );
    expect(closed).toHaveBeenCalledTimes(2);
  });

  it('starts at the first field, never at Delete', () => {
    show(choice('Go'));
    expect(document.activeElement).toBe(target());
    fixture.destroy();
    show(passage('ship'));
    expect(document.activeElement).toBe(find('story-block-close'));
  });
});
