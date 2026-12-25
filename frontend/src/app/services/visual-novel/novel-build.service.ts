import { inject, Injectable } from '@angular/core';
import { type PassageEntry } from '@editor';
import { mapConcurrent } from '@inkweld/async';
import { ElementType } from '@inkweld/index';
import {
  buildStoryGraph,
  type ChapterSource,
  checkNovel,
  type CompiledNovel,
  compileNovel,
  type DocNode,
  type NovelConfig,
  passagesIn,
  type StoryGraph,
} from '@inkweld/visual-novel';
import { LoggerService } from '@services/core/logger.service';
import { DocumentService } from '@services/project/document.service';
import { ProjectStateService } from '@services/project/project-state.service';
import { ProjectSyncService } from '@services/publish/project-sync.service';
import { WorldbuildingService } from '@services/worldbuilding/worldbuilding.service';
import { djb2Hex } from '@utils/schema-hash';

import { type ProjectNovel } from './visual-novel.service';

/** Documents and pictures read at once. */
const CONCURRENCY = 5;

/** A novel put together from its chapters, with everything found out about it. */
export interface BuiltNovel extends CompiledNovel {
  graph: StoryGraph;
}

/** Makes stories out of the conversations a visual novel lists. */
@Injectable({ providedIn: 'root' })
export class NovelBuildService {
  private readonly projectState = inject(ProjectStateService);
  private readonly documents = inject(DocumentService);
  private readonly projectSync = inject(ProjectSyncService);
  private readonly worldbuilding = inject(WorldbuildingService);
  private readonly logger = inject(LoggerService);

  /**
   * The top-level blocks of a document; null when it can't be read, or its
   * text has not been fetched to this device.
   */
  async readChapter(elementId: string): Promise<ChapterSource> {
    const project = this.projectState.project();
    const element = this.projectState.elements().find(e => e.id === elementId);
    if (!project || element?.type !== ElementType.Item) {
      return { id: elementId, title: element?.name ?? '', content: null };
    }
    const documentId = `${project.username}:${project.slug}:${elementId}`;
    try {
      const content = (await this.documents.isKnownHere(documentId))
        ? blocksOf(await this.documents.getDocumentContent(documentId))
        : null;
      return { id: elementId, title: element.name, content };
    } catch (error) {
      this.logger.warn('VisualNovel', `Could not read ${elementId}`, error);
      return { id: elementId, title: element.name, content: null };
    }
  }

  /** Put a novel together from the documents as they are on this device. */
  async build(novel: ProjectNovel): Promise<BuiltNovel> {
    const { element, config } = novel;
    const chapters = await mapConcurrent(config.chapters, CONCURRENCY, id =>
      this.readChapter(id)
    );
    const elements = new Map(
      this.projectState.elements().map(e => [e.id, e] as const)
    );
    const pictures = await this.speakerPictures(chapters, config);
    const compiled = compileNovel({
      id: this.storyId(element.id),
      name: element.name,
      config,
      chapters,
      speakerName: id => elements.get(id)?.name,
      speakerImage: id => pictures.get(id),
    });
    const graph = buildStoryGraph(compiled.story);
    return {
      story: compiled.story,
      graph,
      issues: checkNovel(compiled, graph),
    };
  }

  /**
   * What a browser keeps the reader's place in the story under. Projects made
   * from one template or archive share their element ids, so the project is
   * part of it: hashed, as it is written into the file for readers.
   */
  private storyId(elementId: string): string {
    const project = this.projectState.project();
    const projectHash = djb2Hex(`${project?.username}/${project?.slug}`);
    return `${projectHash}-${elementId}`;
  }

  /** Fetch the newest text of the chapters from the server, when there is one. */
  async syncChapters({ config }: ProjectNovel): Promise<string[]> {
    const result = await this.projectSync.syncDocuments(config.chapters, false);
    return result.warnings;
  }

  /** The passages of the given chapters, for those that can be read. */
  async readPassages(
    ids: readonly string[]
  ): Promise<Map<string, PassageEntry[]>> {
    const chapters = await mapConcurrent(ids, CONCURRENCY, id =>
      this.readChapter(id)
    );
    const passages = new Map<string, PassageEntry[]>();
    for (const chapter of chapters) {
      if (chapter.content) passages.set(chapter.id, passagesIn(chapter));
    }
    return passages;
  }

  /** Pictures of the elements that speak, for those who have one. */
  private async speakerPictures(
    chapters: ChapterSource[],
    config: NovelConfig
  ): Promise<Map<string, string>> {
    const project = this.projectState.project();
    const pictures = new Map<string, string>();
    if (!project) return pictures;
    const known = new Set(this.projectState.elements().map(e => e.id));
    const ids = speakerIdsOf(chapters);
    if (config.protagonist.startsWith('id:')) {
      ids.add(config.protagonist.slice('id:'.length));
    }
    await mapConcurrent(
      [...ids].filter(id => known.has(id)),
      CONCURRENCY,
      async id => {
        try {
          const { image } = await this.worldbuilding.getIdentityData(
            id,
            project.username,
            project.slug
          );
          if (image) pictures.set(id, image);
        } catch (error) {
          this.logger.warn('VisualNovel', `No picture for ${id}`, error);
        }
      }
    );
    return pictures;
  }
}

/** Content can be the blocks, or the whole document around them. */
function blocksOf(content: unknown): DocNode[] {
  const blocks = Array.isArray(content)
    ? (content as unknown[])
    : (content as { content?: unknown } | null)?.content;
  return Array.isArray(blocks) ? (blocks as DocNode[]) : [];
}

function speakerIdsOf(chapters: ChapterSource[]): Set<string> {
  const ids = new Set<string>();
  for (const { content } of chapters) {
    for (const node of content ?? []) {
      const id = node.type === 'speech' ? node.attrs?.['speakerId'] : null;
      if (typeof id === 'string' && id) ids.add(id);
    }
  }
  return ids;
}
