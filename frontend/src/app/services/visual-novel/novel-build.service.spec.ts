import { TestBed } from '@angular/core/testing';
import { ElementType } from '@inkweld/index';
import { type DocNode, type NovelConfig } from '@inkweld/visual-novel';
import { LoggerService } from '@services/core/logger.service';
import { DocumentService } from '@services/project/document.service';
import { ProjectStateService } from '@services/project/project-state.service';
import { ProjectSyncService } from '@services/publish/project-sync.service';
import { WorldbuildingService } from '@services/worldbuilding/worldbuilding.service';
import { beforeEach, describe, expect, it } from 'vitest';
import { mock, type MockProxy } from 'vitest-mock-extended';

import {
  conversationElement,
  FakeProjectState,
  novelElement,
  novelWith,
  storyBlocks,
} from '../../../testing/visual-novel-testing';
import { NovelBuildService } from './novel-build.service';
import { VisualNovelService } from './visual-novel.service';

const { choice, paragraph, passage, step } = storyBlocks;

const speech = (speakerId: string, speakerName: string, text: string) => ({
  type: 'speech',
  attrs: { speakerId, speakerName },
  content: [{ type: 'dialogue', content: [{ type: 'text', text }] }],
});

describe('NovelBuildService', () => {
  let project: FakeProjectState;
  let documents: Record<string, unknown>;
  let notFetched: Set<string>;
  let sync: MockProxy<ProjectSyncService>;
  let worldbuilding: MockProxy<WorldbuildingService>;
  let logger: MockProxy<LoggerService>;
  let service: NovelBuildService;

  /** Put the project's novel together after changing its settings. */
  function build(config: Partial<NovelConfig> = {}) {
    const novels = TestBed.inject(VisualNovelService);
    novels.update('novel', before => ({ ...before, ...config }));
    return service.build(novels.novel('novel')!);
  }

  beforeEach(() => {
    project = new FakeProjectState([
      conversationElement('c1', 'Arrival'),
      conversationElement('c2', 'The Ship'),
      novelElement('mara', ElementType.Worldbuilding, 'Mara Quill'),
      novelElement('juno', ElementType.Worldbuilding, 'Juno'),
      novelWith({ chapters: ['c1', 'c2'] }),
    ]);
    notFetched = new Set();
    documents = {
      'mira:harbour:c1': [
        speech('mara', 'Mara', 'You made it.'),
        choice('Board', { target: 'chapter:c2#deck' }).toJSON() as DocNode,
      ],
      // Some documents come with the whole document around the blocks.
      'mira:harbour:c2': storyBlocks
        .doc(
          paragraph('Rain.'),
          step('jump', { target: 'deck' }),
          passage('deck', 'On deck'),
          paragraph('Salt.')
        )
        .toJSON(),
    };
    sync = mock<ProjectSyncService>();
    worldbuilding = mock<WorldbuildingService>();
    worldbuilding.getIdentityData.mockResolvedValue({});
    logger = mock<LoggerService>();
    TestBed.configureTestingModule({
      providers: [
        { provide: ProjectStateService, useValue: project },
        {
          provide: DocumentService,
          useValue: {
            isKnownHere: (id: string) => Promise.resolve(!notFetched.has(id)),
            getDocumentContent: (id: string) =>
              id in documents
                ? Promise.resolve(documents[id])
                : Promise.reject(new Error(`No document ${id}`)),
          },
        },
        { provide: ProjectSyncService, useValue: sync },
        { provide: WorldbuildingService, useValue: worldbuilding },
        { provide: LoggerService, useValue: logger },
      ],
    });
    service = TestBed.inject(NovelBuildService);
  });

  it('makes a story of the chapters, in order', async () => {
    const { story, graph, issues } = await build();
    expect(story.title).toBe('The Harbour');
    expect(story.chapters.map(({ title }) => title)).toEqual([
      'Arrival',
      'The Ship',
    ]);
    expect(story.chapters[1].passages.map(({ id }) => id)).toContain('deck');
    expect(graph).toBeDefined();
    expect(issues.filter(({ severity }) => severity === 'error')).toEqual([]);
  });

  it('shows speakers by their current name, with their picture', async () => {
    worldbuilding.getIdentityData.mockImplementation(id =>
      Promise.resolve(id === 'mara' ? { image: 'media://mara.png' } : {})
    );
    const { story } = await build({ protagonist: 'id:juno' });
    expect(story.cast['id:mara']).toMatchObject({
      name: 'Mara Quill',
      portrait: 'media://mara.png',
    });
    expect(story.cast['id:juno']).toMatchObject({ name: 'Juno', portrait: '' });
  });

  it('does without a picture that cannot be read', async () => {
    worldbuilding.getIdentityData.mockRejectedValue(new Error('offline'));
    const { story } = await build();
    expect(story.cast['id:mara'].portrait).toBe('');
    expect(logger.warn).toHaveBeenCalled();
  });

  it('does not look for the picture of a speaker who was deleted', async () => {
    project.elements.update(all => all.filter(({ id }) => id !== 'mara'));
    const { story } = await build();
    expect(story.cast['id:mara'].name).toBe('Mara');
    expect(worldbuilding.getIdentityData).not.toHaveBeenCalled();
  });

  it('reports a chapter whose document cannot be read, and the links to it', async () => {
    delete documents['mira:harbour:c2'];
    const { story, issues } = await build();
    expect(story.chapters.map(({ id }) => id)).toEqual(['c1']);
    expect(issues).toContainEqual(
      expect.objectContaining({
        code: 'missingChapter',
        chapterId: 'c2',
        detail: 'The Ship',
      })
    );
    expect(issues).toContainEqual(
      expect.objectContaining({ code: 'brokenLink', chapterId: 'c1' })
    );
  });

  it('does not take a chapter that was never fetched for an empty one', async () => {
    notFetched.add('mira:harbour:c2');
    documents['mira:harbour:c2'] = null;
    expect(await service.readChapter('c2')).toEqual({
      id: 'c2',
      title: 'The Ship',
      content: null,
    });
    const { issues } = await build();
    expect(issues.map(({ code }) => code)).toContain('missingChapter');
    expect(issues.map(({ code }) => code)).not.toContain('emptyChapter');
    expect((await service.readPassages(['c2'])).has('c2')).toBe(false);
  });

  it('keeps the reader’s place apart from the same novel in another project', async () => {
    const { story } = await build();
    project.project.set({ username: 'mira', slug: 'harbour-two' });
    const other = await build();
    expect(other.story.id).not.toBe(story.id);
    expect(story.id).not.toContain('mira');
  });

  it('reads no chapter that was deleted or is not a document', async () => {
    expect(await service.readChapter('gone')).toEqual({
      id: 'gone',
      title: '',
      content: null,
    });
    expect((await service.readChapter('mara')).content).toBeNull();
    project.project.set(null);
    expect((await service.readChapter('c1')).content).toBeNull();
  });

  it('reads a document without blocks as empty', async () => {
    documents['mira:harbour:c1'] = null;
    expect((await service.readChapter('c1')).content).toEqual([]);
  });

  it('reads the passages of the chapters it can', async () => {
    delete documents['mira:harbour:c1'];
    expect(await service.readPassages(['c1', 'c2'])).toEqual(
      new Map([['c2', [{ id: 'deck', title: 'On deck' }]]])
    );
  });

  it('fetches the chapters, without assets, and passes on warnings', async () => {
    sync.syncDocuments.mockResolvedValue({
      success: true,
      syncedDocuments: ['c1'],
      failedDocuments: ['c2'],
      syncedAssets: [],
      failedAssets: [],
      warnings: ['The Ship is out of date'],
    });
    const novel = TestBed.inject(VisualNovelService).novel('novel')!;
    expect(await service.syncChapters(novel)).toEqual([
      'The Ship is out of date',
    ]);
    expect(sync.syncDocuments).toHaveBeenCalledWith(['c1', 'c2'], false);
  });
});
