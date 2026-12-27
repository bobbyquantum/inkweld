import type { Injector } from '@angular/core';
import { extractMediaId } from '@components/image-paste/image-paste-plugin';
import {
  canvasLayoutWarnings,
  canvasMetadataKey,
  canvasObjectsShown,
  describeCanvas,
  describeCanvasEdit,
  describeCanvasRender,
  EDIT_CANVAS_DESCRIPTION,
  EDIT_CANVAS_PROPERTIES,
  GET_CANVAS_DESCRIPTION,
  GET_CANVAS_PROPERTIES,
  LIGHT_PAGE,
  planCanvasEdit,
  planCanvasRender,
  RENDER_CANVAS_DESCRIPTION,
  RENDER_CANVAS_PROPERTIES,
  resolveCanvasContents,
  seedCanvasEdit,
} from '@inkweld/canvas';
import {
  CanvasRasterizerService,
  settleCanvasFonts,
} from '@services/canvas/canvas-rasterizer.service';
import { SetupService } from '@services/core/setup.service';
import { isLocalOrCloudMode } from '@services/core/storage-context.service';
import { LocalStorageService } from '@services/local/local-storage.service';
import { MediaSyncService } from '@services/local/media-sync.service';
import { CoverSourceService } from '@services/project/cover-source.service';
import { RelationshipService } from '@services/relationship/relationship.service';
import { nanoid } from 'nanoid';

import { createLinkRelationship } from '../../../pages/project/tabs/canvas/canvas-pin-helpers';
import { browserTextMeasurer } from '../../../pages/project/tabs/canvas/canvas-svg-export';
import { mediaReferenceFilename } from '../../../utils/media-reference';
import { DocumentAccess } from './document-access';
import { canvasTabKeyProperty, readTabKey, tabKeyResult } from './element-tabs';
import type { ProjectToolContext } from './project-context';
import {
  schema,
  type ToolArgs,
  ToolError,
  ToolImage,
  type WebMcpToolDefinition,
} from './tool';

/** The named arguments as a plain object, for the shared canvas logic. */
function pick(args: ToolArgs, names: string[]): Record<string, unknown> {
  return Object.fromEntries(names.map(name => [name, args.raw(name)]));
}

/** The base64 of a blob, without the `data:` prefix. */
async function blobToBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = '';
  // Chunked: spreading a whole image would overflow the argument list.
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCodePoint(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

/**
 * The placed images that are neither in this browser nor on the server. An
 * agent's typo would otherwise only show up as an image that never loads.
 */
async function findMissingMedia(
  injector: Injector,
  projectKey: string,
  references: string[]
): Promise<string[]> {
  const local = injector.get(LocalStorageService);
  const hasServer = !isLocalOrCloudMode(injector.get(SetupService).getMode());
  const found = await Promise.all(
    references.map(async reference => {
      const mediaId = extractMediaId(reference);
      if (mediaId && (await local.hasMedia(projectKey, mediaId))) return true;
      // Only `media://` references carry the filename the server knows.
      if (!hasServer || !reference.startsWith('media://')) return false;
      return injector
        .get(MediaSyncService)
        .fetchMissingMedia(projectKey, mediaReferenceFilename(reference));
    })
  );
  return references.filter((_, index) => !found[index]);
}

/**
 * Canvas contents, with the same arguments, errors and results as the server's
 * tools (`backend/src/mcp/tools/canvas.tools.ts`): the logic is shared in
 * `@inkweld/canvas`, and only the storage differs.
 */
export function canvasTools(
  injector: Injector,
  ctx: ProjectToolContext
): WebMcpToolDefinition[] {
  const access = new DocumentAccess(injector);

  /** The canvas a call is about: an element's own, or one of its tabs'. */
  async function openCanvas(args: ToolArgs) {
    const tabKey = readTabKey(args);
    const { element, canvasId } = ctx.canvasTarget(
      args.string('elementId'),
      tabKey
    );
    if (tabKey !== null) {
      await access.requireCanvasTab(
        ctx.documentId(element.id),
        element,
        tabKey
      );
    }
    return {
      element,
      canvasId,
      tabKey,
      ...resolveCanvasContents(
        ctx.state.getCanvasContents(canvasId),
        element.metadata?.[canvasMetadataKey(canvasId)]
      ),
    };
  }

  return [
    {
      name: 'get_canvas',
      title: 'Get canvas',
      description: GET_CANVAS_DESCRIPTION,
      inputSchema: schema(
        {
          elementId: { type: 'string' },
          tabKey: canvasTabKeyProperty,
          ...GET_CANVAS_PROPERTIES,
        },
        ['elementId']
      ),
      readOnly: true,
      untrustedContent: true,
      run: async args => {
        const { element, tabKey, contents } = await openCanvas(args);
        const result = describeCanvas(
          element.id,
          element.name,
          contents,
          pick(args, Object.keys(GET_CANVAS_PROPERTIES))
        );
        if ('error' in result) throw new ToolError(String(result['error']));
        return { ...result, ...tabKeyResult(tabKey) };
      },
    },
    {
      name: 'render_canvas',
      title: 'Render canvas',
      description: `${RENDER_CANVAS_DESCRIPTION}

The image is drawn by the app itself, so it is exactly what the user sees. That includes a font this browser does not have, which it replaces without a warning, as it can't tell; the fonts that ship with Inkweld are the same everywhere.`,
      inputSchema: schema(
        {
          elementId: { type: 'string' },
          tabKey: canvasTabKeyProperty,
          ...RENDER_CANVAS_PROPERTIES,
        },
        ['elementId']
      ),
      readOnly: true,
      untrustedContent: true,
      run: async (args, signal) => {
        const { element, tabKey, contents } = await openCanvas(args);
        const input = pick(args, Object.keys(RENDER_CANVAS_PROPERTIES));

        // Bad arguments should not have to wait for fonts to find that out.
        const refused = planCanvasRender(
          contents,
          input,
          browserTextMeasurer()
        );
        if ('error' in refused) throw new ToolError(refused.error);

        // Before planning, so text is measured in the fonts it will be drawn in.
        await settleCanvasFonts(contents);
        const measure = browserTextMeasurer();
        const plan = planCanvasRender(contents, input, measure);
        if ('error' in plan) throw new ToolError(plan.error);

        let failedImages: string[] = [];
        const image = await injector.get(CanvasRasterizerService).renderRegion(
          contents,
          plan.region,
          {
            pixelRatio: plan.scale,
            mimeType: 'image/png',
            background: contents.background ?? LIGHT_PAGE.background,
          },
          {
            signal,
            onFailedImages: ids => {
              failedImages = ids;
            },
          }
        );
        if (signal.aborted) throw new ToolError('The render was cancelled.');
        if (!image) {
          throw new ToolError(
            'The browser could not draw this canvas. It may be too large, or use an image it cannot read.'
          );
        }

        return new ToolImage(await blobToBase64(image), 'image/png', {
          ...describeCanvasRender(element.id, element.name, plan, [
            ...canvasLayoutWarnings(contents, plan, measure),
            ...canvasObjectsShown(contents, plan.region, measure)
              .filter(obj => failedImages.includes(obj.id))
              .map(
                obj =>
                  `Image "${obj.name ?? obj.id}" could not be loaded, so it shows as a placeholder.`
              ),
          ]),
          ...tabKeyResult(tabKey),
        });
      },
    },
    {
      name: 'edit_canvas',
      writes: true,
      title: 'Edit canvas',
      description: EDIT_CANVAS_DESCRIPTION,
      inputSchema: schema(
        {
          elementId: { type: 'string' },
          tabKey: canvasTabKeyProperty,
          ...EDIT_CANVAS_PROPERTIES,
        },
        ['elementId']
      ),
      run: async args => {
        ctx.requireWrite();
        const { element, canvasId, tabKey, contents, needsSeed } =
          await openCanvas(args);

        const plan = planCanvasEdit(
          contents,
          pick(args, Object.keys(EDIT_CANVAS_PROPERTIES)),
          {
            canvasElementId: element.id,
            createId: nanoid,
            elementExists: id => ctx.elements().some(e => e.id === id),
          }
        );
        if ('error' in plan) throw new ToolError(plan.error);

        const { username, slug } = ctx.project();
        const missing = await findMissingMedia(
          injector,
          `${username}/${slug}`,
          plan.placedMedia
        );
        if (missing.length > 0) {
          throw new ToolError(
            `not in the project's media: ${missing.join(', ')}`
          );
        }

        // Without the seed, the edit's layers would make the canvas look
        // populated and the contents still in its metadata would be lost.
        const external = { external: true };
        if (needsSeed) {
          ctx.state.applyCanvasEdit(
            canvasId,
            seedCanvasEdit(contents),
            external
          );
        }

        const relationships = injector.get(RelationshipService);
        for (const link of plan.linksToCreate) {
          createLinkRelationship(
            relationships,
            element.id,
            link.targetElementId,
            link.kind,
            link.relationshipId
          );
        }
        relationships.removeRelationships(plan.relationshipsToRemove);

        ctx.state.applyCanvasEdit(canvasId, plan.edit, external);
        injector
          .get(CoverSourceService)
          .notifyCanvasChanged(canvasId, plan.contents);

        return {
          ...describeCanvasEdit(element.id, element.name, plan),
          ...tabKeyResult(tabKey),
        };
      },
    },
  ];
}
