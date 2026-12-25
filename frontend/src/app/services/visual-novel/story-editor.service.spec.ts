import { TestBed } from '@angular/core/testing';
import { ElementNavigationService } from '@services/project/element-navigation.service';
import { AppearanceService } from '@services/worldbuilding/appearance.service';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { translocoTestProvider } from '../../../testing/transloco-test-provider';
import {
  conversationElement,
  FakeProjectState,
  novelWith,
  storyBlocks,
  storyEditorProviders,
  variable,
} from '../../../testing/visual-novel-testing';
import { LocalStorageService } from '../local/local-storage.service';
import { StoryEditorService } from './story-editor.service';
import { VisualNovelService } from './visual-novel.service';

const { doc, paragraph, passage } = storyBlocks;

describe('StoryEditorService', () => {
  let project: FakeProjectState;
  let service: StoryEditorService;
  const here = doc(
    paragraph(),
    passage('ship', 'The ship'),
    passage('dock', '')
  );

  beforeEach(() => {
    project = new FakeProjectState([
      conversationElement('c1', 'Arrival'),
      conversationElement('c2', 'The Ship'),
      conversationElement('loose', 'Elsewhere'),
      novelWith({
        chapters: ['c1', 'c2', 'gone'],
        variables: [
          variable('trust', 'number', 'Trust'),
          variable('met_mara', 'flag', 'Met Mara'),
        ],
      }),
    ]);
    TestBed.configureTestingModule({
      imports: [translocoTestProvider()],
      providers: storyEditorProviders(project),
    });
    service = TestBed.inject(StoryEditorService);
    service.documentId.set('c1');
    service.passages.set(new Map([['c2', [{ id: 'deck', title: 'On deck' }]]]));
  });

  it('knows the novel of the conversation and its other chapters', () => {
    expect(service.novel()?.element.id).toBe('novel');
    expect(service.otherChapters()).toEqual([
      {
        id: 'c2',
        title: 'The Ship',
        passages: [{ id: 'deck', title: 'On deck' }],
      },
    ]);
  });

  it('has nothing to offer outside a novel', () => {
    service.documentId.set('loose');
    expect(service.novel()).toBeUndefined();
    expect(service.variables()).toEqual([]);
    expect(service.otherChapters()).toEqual([]);
    expect(service.addVariable('Trust', 'number')).toBeNull();
    service.documentId.set(null);
    expect(service.novel()).toBeUndefined();
  });

  describe('variables', () => {
    it('adds what the writer wants to keep track of to the novel', () => {
      const added = service.addVariable(' Knows the secret ', 'flag');
      expect(added).toMatchObject({
        name: 'knows_the_secret',
        label: 'Knows the secret',
        type: 'flag',
        initial: false,
      });
      expect(service.variables().at(-1)).toEqual(added);
    });

    it('uses the variable there is instead of adding it twice', () => {
      expect(service.addVariable('trust', 'text')?.type).toBe('number');
      expect(service.variables()).toHaveLength(2);
    });

    it('adds nothing for a name without letters', () => {
      expect(service.addVariable(' … ', 'flag')).toBeNull();
      expect(service.variables()).toHaveLength(2);
    });
  });

  describe('targets in words', () => {
    it.each([
      ['', 'Continue below'],
      ['@choices', 'Back to the choices'],
      ['@next', 'Next chapter'],
      ['@end', 'The end'],
      ['ship', 'The ship'],
      ['dock', 'Untitled passage'],
      ['chapter:c1', 'Start of this chapter'],
      ['chapter:c1#ship', 'The ship'],
      ['chapter:c2', 'The Ship'],
      ['chapter:c2#deck', 'The Ship: On deck'],
    ])('says that "%s" leads to "%s"', (target, text) => {
      expect(service.describeTarget(target, here)).toEqual({ text });
    });

    it.each([
      ['sunk', 'sunk'],
      ['chapter:c2#hold', 'The Ship: hold'],
      ['chapter:gone', 'Missing chapter'],
    ])('flags "%s", which leads nowhere', (target, text) => {
      service.missingPlaces.set(new Set(['chapter:c2#hold']));
      expect(service.describeTarget(target, here)).toEqual({
        text,
        problem: 'This leads to something that no longer exists',
      });
    });

    it('does not call a passage missing before the newest text is read', () => {
      expect(service.describeTarget('chapter:c2#hold', here)).toEqual({
        text: 'The Ship',
      });
      service.passages.set(new Map());
      expect(service.describeTarget('chapter:c2#hold', here)).toEqual({
        text: 'The Ship',
      });
    });
  });

  describe('conditions and changes in words', () => {
    it('uses the names the writer gave', () => {
      expect(service.describeCondition('trust >= 3 and not met_mara')).toEqual({
        text: 'Trust ≥ 3, not Met Mara',
      });
      expect(service.describeEffects('trust += 1; met_mara')).toEqual({
        text: 'Trust +1, Met Mara',
      });
    });

    it('flags what cannot be read, showing it as typed', () => {
      const condition = service.describeCondition('trust >=');
      expect(condition.text).toBe('trust >=');
      expect(condition.problem).toContain("This condition can't be read");
      const effects = service.describeEffects('trust + 1');
      expect(effects.text).toBe('trust + 1');
      expect(effects.problem).toContain("These changes can't be read");
    });

    it("flags a name that is not in the novel's state", () => {
      const problem = "“luck” isn't part of the story's state";
      expect(service.describeCondition('luck > 1').problem).toBe(problem);
      expect(service.describeEffects('trust += luck').problem).toBe(problem);
    });

    it('flags no names outside a novel', () => {
      service.documentId.set('loose');
      expect(service.describeCondition('luck > 1').problem).toBeUndefined();
    });
  });

  describe('following a link', () => {
    it('opens the other chapter at the passage', () => {
      const open = vi.spyOn(
        TestBed.inject(ElementNavigationService),
        'openElement'
      );
      service.viewHost('c1').onFollow('chapter:c2#deck');
      expect(open).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'c2', name: 'The Ship' })
      );
      expect(TestBed.inject(VisualNovelService).pendingPlace()).toEqual({
        elementId: 'c2',
        passageId: 'deck',
      });
    });

    it.each(['chapter:gone#deck', '@end'])('stays put for "%s"', target => {
      const open = vi.spyOn(
        TestBed.inject(ElementNavigationService),
        'openElement'
      );
      service.follow(target, 'c1');
      expect(open).not.toHaveBeenCalled();
      expect(TestBed.inject(VisualNovelService).pendingPlace()).toBeNull();
    });
  });

  describe('pictures', () => {
    it('finds pictures from the document editor and the media library', async () => {
      const pasted = vi
        .spyOn(TestBed.inject(LocalStorageService), 'getMediaUrl')
        .mockResolvedValue('blob:pasted');
      const library = vi
        .spyOn(TestBed.inject(AppearanceService), 'resolveImageReference')
        .mockResolvedValue('blob:library');
      const { imageUrl } = service.viewHost('c1');
      expect(await imageUrl('media:sky')).toBe('blob:pasted');
      expect(pasted).toHaveBeenCalledWith('mira/harbour', 'sky');
      expect(await imageUrl('media://sky.png')).toBe('blob:library');
      expect(library).toHaveBeenCalledWith(
        'media://sky.png',
        'mira',
        'harbour'
      );
    });

    it('has none without a project', async () => {
      project.project.set(null);
      expect(await service.imageUrl('media://sky.png')).toBeNull();
    });
  });
});
