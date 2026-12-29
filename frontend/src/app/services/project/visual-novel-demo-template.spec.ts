/**
 * Integrity checks for the "Visual Novel (Demo)" project template: every link
 * must point at something that exists, and the story must have no problems.
 */
import {
  buildStoryGraph,
  checkNovel,
  compileNovel,
  type DocNode,
  picturesIn,
  readNovelConfig,
} from '@inkweld/visual-novel';
import { Node as PMNode } from 'prosemirror-model';
import { describe, expect, it } from 'vitest';

import index from '../../../../public/assets/project-templates/index.json';
import documents from '../../../../public/assets/project-templates/visual-novel-demo/documents.json';
import elements from '../../../../public/assets/project-templates/visual-novel-demo/elements.json';
import mediaFiles from '../../../../public/assets/project-templates/visual-novel-demo/media.json';
import mediaTags from '../../../../public/assets/project-templates/visual-novel-demo/media-tags.json';
import plans from '../../../../public/assets/project-templates/visual-novel-demo/publish-plans.json';
import { extendedSchema } from '../../components/element-ref/extended-schema';
import { PublishFormat } from '../../models/publish-plan';
import { isConversation } from '../../models/scene-metadata';

const ids = new Set(elements.map(e => e.id));
/** JSON imports type absent keys as `undefined`; metadata is a string map. */
const metadataOf = (e: (typeof elements)[number]) =>
  e.metadata as Record<string, string>;
const novel = elements.find(e => e.type === 'VISUAL_NOVEL')!;
const config = readNovelConfig(metadataOf(novel));

const chapters = config.chapters.map(id => ({
  id,
  title: elements.find(e => e.id === id)?.name ?? '',
  content: documents.find(d => d.elementId === id)?.content
    .content as DocNode[],
}));

describe('visual-novel-demo template', () => {
  it('is listed in the template index', () => {
    expect(index.templates.map(t => t.folder)).toContain('visual-novel-demo');
  });

  it('has unique element ids and valid parents', () => {
    expect(ids.size).toBe(elements.length);
    for (const element of elements) {
      if (element.parentId) expect(ids).toContain(element.parentId);
    }
  });

  it('has documents the editor can load', () => {
    for (const entry of documents) {
      expect(ids).toContain(entry.elementId);
      const doc = PMNode.fromJSON(extendedSchema, entry.content);
      expect(() => doc.check()).not.toThrow();
    }
  });

  it('has a plan that publishes the novel', () => {
    expect(plans).toHaveLength(1);
    expect(plans[0]).toMatchObject({
      format: PublishFormat.VISUAL_NOVEL,
      novelId: novel.id,
    });
  });

  it('tags the pictures of its characters, which their Media tabs list', () => {
    const tagsOf = (elementId: string) =>
      mediaTags
        .filter(tag => tag.elementId === elementId)
        .map(tag => `media://${tag.mediaId}`);
    expect(config.cast).toHaveLength(4);
    for (const { key, portrait, expressions } of config.cast) {
      const pictures = [portrait, ...expressions.map(e => e.image)];
      expect(tagsOf(key.replace('id:', ''))).toEqual(pictures);
    }
  });

  it('is made of conversations', () => {
    expect(config.chapters).toHaveLength(3);
    for (const id of config.chapters) {
      const element = elements.find(e => e.id === id)!;
      expect(isConversation(metadataOf(element))).toBe(true);
    }
  });

  it('tells a story without problems, with six endings', () => {
    const compiled = compileNovel({
      id: novel.id,
      name: novel.name,
      config,
      chapters,
    });
    const graph = buildStoryGraph(compiled.story);
    expect(checkNovel(compiled, graph)).toEqual([]);
    expect(graph.endings).toHaveLength(6);

    const media = new Set(mediaFiles.map(m => `media://${m.mediaId}`));
    const pictures = picturesIn(compiled.story);
    expect(pictures.length).toBeGreaterThan(0);
    for (const picture of pictures) expect(media).toContain(picture);
  });
});
