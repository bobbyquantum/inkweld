import type { Injector } from '@angular/core';
import { forEachConcurrent } from '@inkweld/async';
import { ElementType } from '@inkweld/index';
import {
  type ChapterSource,
  describeNovel,
  describeNovelUpdate,
  GET_VISUAL_NOVEL_DESCRIPTION,
  type NovelConfig,
  novelConfigMetadata,
  type NovelView,
  planNovelUpdate,
  readNovelConfig,
  UPDATE_VISUAL_NOVEL_DESCRIPTION,
  UPDATE_VISUAL_NOVEL_PROPERTIES,
} from '@inkweld/visual-novel';

import { DocumentAccess } from './document-access';
import type { ProjectToolContext } from './project-context';
import {
  schema,
  type ToolArgs,
  ToolError,
  type WebMcpToolDefinition,
} from './tool';

/** Chapter documents read at once. */
const CHAPTER_CONCURRENCY = 5;

/** The arguments that change something, for the shared logic. */
function changesIn(args: ToolArgs): Record<string, unknown> {
  return Object.fromEntries(
    Object.keys(UPDATE_VISUAL_NOVEL_PROPERTIES).map(name => [
      name,
      args.raw(name),
    ])
  );
}

/**
 * Visual novels, with the same arguments, errors and results as the server's
 * tools (`backend/src/mcp/tools/visual-novel.tools.ts`): the logic is shared
 * in `@inkweld/visual-novel`, and only the storage differs.
 */
export function visualNovelTools(
  injector: Injector,
  ctx: ProjectToolContext
): WebMcpToolDefinition[] {
  const access = new DocumentAccess(injector);

  /** One that is no longer a document has no content. */
  async function readChapter(id: string): Promise<ChapterSource> {
    const element = ctx.elements().find(e => e.id === id);
    if (element?.type !== ElementType.Item) {
      return { id, title: element?.name ?? id, content: null };
    }
    const { username, slug } = ctx.project();
    const content = await access.readBlocks(`${username}:${slug}:${id}`);
    return { id, title: element.name, content };
  }

  async function describe(
    elementId: string,
    config: NovelConfig
  ): Promise<NovelView> {
    const read = new Map<string, ChapterSource>();
    await forEachConcurrent(config.chapters, CHAPTER_CONCURRENCY, async id => {
      read.set(id, await readChapter(id));
    });
    return describeNovel({
      elementId,
      elementName: ctx.visualNovel(elementId).name,
      config,
      chapters: config.chapters.flatMap(id => read.get(id) ?? []),
      elements: ctx.elements(),
    });
  }

  return [
    {
      name: 'get_visual_novel',
      title: 'Get visual novel',
      description: GET_VISUAL_NOVEL_DESCRIPTION,
      inputSchema: schema({ elementId: { type: 'string' } }, ['elementId']),
      readOnly: true,
      untrustedContent: true,
      run: args => {
        const element = ctx.visualNovel(args.string('elementId'));
        return describe(element.id, readNovelConfig(element.metadata));
      },
    },
    {
      name: 'update_visual_novel',
      writes: true,
      title: 'Update visual novel',
      description: UPDATE_VISUAL_NOVEL_DESCRIPTION,
      inputSchema: schema(
        { elementId: { type: 'string' }, ...UPDATE_VISUAL_NOVEL_PROPERTIES },
        ['elementId']
      ),
      // The result repeats names and texts from the project.
      untrustedContent: true,
      run: async args => {
        ctx.requireWrite();
        const element = ctx.visualNovel(args.string('elementId'));
        const plan = planNovelUpdate(
          readNovelConfig(element.metadata),
          changesIn(args),
          ctx.elements()
        );
        if ('error' in plan) throw new ToolError(plan.error);

        ctx.state.updateElementMetadata(
          element.id,
          novelConfigMetadata(plan.config)
        );
        const view = await describe(element.id, plan.config);
        return describeNovelUpdate(view, plan.changed);
      },
    },
  ];
}
