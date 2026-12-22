import { TestBed } from '@angular/core/testing';
import { ElementType } from '@inkweld/index';
import { NOVEL_CONFIG_META_KEY } from '@inkweld/visual-novel';
import { ProjectStateService } from '@services/project/project-state.service';
import { beforeEach, describe, expect, it } from 'vitest';

import {
  conversationElement,
  FakeProjectState,
  novelElement,
  novelWith,
} from '../../../testing/visual-novel-testing';
import { VisualNovelService } from './visual-novel.service';

describe('VisualNovelService', () => {
  let project: FakeProjectState;
  let service: VisualNovelService;

  const ids = () => project.elements().map(element => element.id);

  beforeEach(() => {
    project = new FakeProjectState([
      conversationElement('c1', 'Arrival'),
      novelElement('notes', ElementType.Item, 'Notes'),
      conversationElement('c2', 'The Ship'),
      novelWith({ chapters: ['c1', 'c2'], title: 'Harbour Lights' }),
    ]);
    TestBed.configureTestingModule({
      providers: [{ provide: ProjectStateService, useValue: project }],
    });
    service = TestBed.inject(VisualNovelService);
  });

  it('finds the novels of the project and the chapters in them', () => {
    expect(service.novels().map(({ element }) => element.id)).toEqual([
      'novel',
    ]);
    expect(service.novel('novel')?.config.title).toBe('Harbour Lights');
    expect(service.novel('c1')).toBeUndefined();
    expect(service.novelWithChapter('c2')?.element.id).toBe('novel');
    expect(service.novelWithChapter('notes')).toBeUndefined();
  });

  it('lists conversations but not other documents', () => {
    expect(service.conversations().map(({ id }) => id)).toEqual(['c1', 'c2']);
  });

  it('keeps the settings object while only other things change', () => {
    const before = service.novel('novel')?.config;
    project.createElement(ElementType.Item, 'Another');
    expect(service.novel('novel')?.config).toBe(before);
  });

  it('starts from default settings when what is stored is damaged', () => {
    project.updateElementMetadata('novel', {
      [NOVEL_CONFIG_META_KEY]: '{oops',
    });
    expect(service.novel('novel')?.config.chapters).toEqual([]);
  });

  it('changes the settings of a novel', () => {
    service.update('novel', config => ({ ...config, author: 'Mira' }));
    expect(service.novel('novel')?.config).toMatchObject({
      author: 'Mira',
      title: 'Harbour Lights',
    });
  });

  it('changes nothing for a reader, an unknown novel or an equal config', () => {
    const before = project.elements();
    service.update('novel', config => config);
    service.update('gone', config => ({ ...config, author: 'Mira' }));
    project.canWrite.set(false);
    service.update('novel', config => ({ ...config, author: 'Mira' }));
    expect(project.elements()).toBe(before);
  });

  it('creates a novel beside its first chapter', () => {
    const element = service.createFromChapter('notes', 'Notes, the novel');
    expect(ids()).toEqual(['c1', 'notes', element?.id, 'c2', 'novel']);
    expect(element?.type).toBe(ElementType.VisualNovel);
    expect(service.novelWithChapter('notes')?.element.name).toBe(
      'Notes, the novel'
    );
  });

  it('adds a new conversation after the last chapter', () => {
    const chapter = service.createChapter('novel', 'Departure');
    expect(ids()).toEqual(['c1', 'notes', 'c2', chapter?.id, 'novel']);
    expect(service.novel('novel')?.config.chapters).toEqual([
      'c1',
      'c2',
      chapter?.id,
    ]);
    expect(service.conversations().at(-1)?.name).toBe('Departure');
  });

  it('adds a conversation after the novel when its last chapter is gone', () => {
    service.update('novel', config => ({ ...config, chapters: ['gone'] }));
    const chapter = service.createChapter('novel', 'Departure');
    expect(ids().at(-1)).toBe(chapter?.id);
  });

  it('creates nothing when the project refuses, or there is no such novel', () => {
    expect(service.createChapter('gone', 'Departure')).toBeUndefined();
    project.canWrite.set(false);
    expect(service.createChapter('novel', 'Departure')).toBeUndefined();
    expect(service.createFromChapter('c1', 'Novel')).toBeUndefined();
    expect(ids()).toHaveLength(4);
  });

  it.each([
    ['ship', { elementId: 'c1', passageId: 'ship' }],
    ['chapter:c2', { elementId: 'c2', passageId: '' }],
    ['chapter:c2#deck', { elementId: 'c2', passageId: 'deck' }],
    ['@end', null],
    ['', null],
  ])('knows where the target "%s" is', (target, place) => {
    expect(service.placeOf(target, 'c1')).toEqual(place);
  });
});
