import { Injector } from '@angular/core';
import { ElementType } from '@inkweld/index';
import {
  type DocNode,
  type NovelConfig,
  readNovelConfig,
} from '@inkweld/visual-novel';
import { SetupService } from '@services/core/setup.service';
import { DocumentService } from '@services/project/document.service';
import { ElementTreeService } from '@services/project/element-tree.service';
import { LiveDocumentRegistryService } from '@services/project/live-document-registry.service';
import { ProjectStateService } from '@services/project/project-state.service';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  callTool,
  createProjectStateFake,
  element,
  type ProjectStateFake,
} from '../../../../testing/webmcp-testing';
import { ProjectToolContext } from './project-context';
import type { WebMcpToolDefinition } from './tool';
import { visualNovelTools } from './visual-novel.tools';

const CHAPTER: DocNode[] = [
  {
    type: 'speech',
    attrs: { speakerName: 'J', speakerId: 'juno' },
    content: [{ type: 'dialogue', content: [{ type: 'text', text: 'Well?' }] }],
  },
  {
    type: 'choice',
    attrs: { target: 'foundry' },
    content: [{ type: 'text', text: 'Where is it?' }],
  },
  {
    type: 'passage',
    attrs: { id: 'foundry' },
    content: [{ type: 'text', text: 'The foundry' }],
  },
  { type: 'story_step', attrs: { kind: 'set', effects: 'met = true' } },
];

describe('visual novel tools', () => {
  let state: ProjectStateFake;
  let tools: WebMcpToolDefinition[];
  let getDocumentContent: ReturnType<typeof vi.fn>;

  const setConfig = (config: Partial<NovelConfig>) =>
    state.updateElementMetadata('vn', {
      visualNovelConfig: JSON.stringify(config),
    });
  const storedConfig = () =>
    readNovelConfig(state.elements().find(e => e.id === 'vn')?.metadata);

  beforeEach(() => {
    state = createProjectStateFake([
      element('vn', 'The Foundry', ElementType.VisualNovel),
      element('ch1', 'Bait', ElementType.Item),
      element('ch2', 'Switch', ElementType.Item),
      element('juno', 'Juno', ElementType.Worldbuilding),
    ]);
    getDocumentContent = vi.fn((id: string) =>
      Promise.resolve(id === 'alice:novel:ch1' ? CHAPTER : null)
    );
    const injector = Injector.create({
      providers: [
        { provide: ProjectStateService, useValue: state },
        { provide: ElementTreeService, useClass: ElementTreeService },
        { provide: DocumentService, useValue: { getDocumentContent } },
        {
          provide: LiveDocumentRegistryService,
          useValue: { getConnectedYDoc: () => null },
        },
        { provide: SetupService, useValue: { getMode: () => 'local' } },
      ],
    });
    tools = visualNovelTools(injector, new ProjectToolContext(injector));
  });

  describe('get_visual_novel', () => {
    it('reads the chapters and their problems in order', async () => {
      setConfig({ chapters: ['ch1', 'gone', 'ch2'] });
      const { data } = await callTool(tools, 'get_visual_novel', {
        elementId: 'vn',
      });
      expect(data.title).toBe('The Foundry');
      expect(data.chapters).toMatchObject([
        { id: 'ch1', choices: 1, passages: [{ id: 'foundry' }] },
        { id: 'gone', missing: true },
        { id: 'ch2', name: 'Switch', words: 0 },
      ]);
      expect(data.speakers).toEqual([{ key: 'id:juno', name: 'Juno' }]);
      expect(data.issues.map((i: { code: string }) => i.code)).toEqual(
        expect.arrayContaining([
          'unknownVariable',
          'missingChapter',
          'emptyChapter',
        ])
      );
      expect(getDocumentContent).toHaveBeenCalledTimes(2);
    });

    it('only reads visual novels', async () => {
      const { error } = await callTool(tools, 'get_visual_novel', {
        elementId: 'ch1',
      });
      expect(error).toContain('not a VISUAL_NOVEL');
    });
  });

  describe('update_visual_novel', () => {
    it('stores what is given and returns the problems left', async () => {
      setConfig({ author: 'Ada' });
      const { data } = await callTool(tools, 'update_visual_novel', {
        elementId: 'vn',
        chapters: ['ch1'],
        variables: [{ name: 'met', initial: false }],
      });
      expect(data).toMatchObject({
        changed: ['chapters', 'variables'],
        config: { author: 'Ada', chapters: ['ch1'] },
        issues: [],
      });
      expect(storedConfig()).toEqual(data.config);
    });

    it('refuses an invalid variable name without writing', async () => {
      const { error } = await callTool(tools, 'update_visual_novel', {
        elementId: 'vn',
        title: 'New',
        variables: [{ name: 'has met', initial: false }],
      });
      expect(error).toContain('has_met');
      expect(state.updateElementMetadata).not.toHaveBeenCalled();
    });

    it('refuses read-only projects', async () => {
      state.canWrite.set(false);
      const { error } = await callTool(tools, 'update_visual_novel', {
        elementId: 'vn',
        title: 'New',
      });
      expect(error).toContain('read access');
    });
  });
});
