/**
 * MCP Tools: Image Generation and Management
 *
 * Tools for generating images via AI and assigning them to worldbuilding elements.
 *
 * Runtime-aware: Works on both Bun (LevelDB) and Cloudflare Workers (DO HTTP API).
 */

import { registerTool } from '../mcp.handler';
import type { McpContext, McpToolResult, ActiveProjectContext } from '../mcp.types';
import { getProjectByKey, hasProjectPermission } from '../mcp.types';
import { MCP_PERMISSIONS } from '../mcp-permissions';
import { createHash } from 'node:crypto';
import { lookup } from 'mime-types';
import { imageGenerationService } from '../../services/image-generation.service';
import { imageProfileService } from '../../services/image-profile.service';
import { imageService, isWholeImage, sniffImageType } from '../../services/image.service';
import { projectService } from '../../services/project.service';
import { getStorageService } from '../../services/storage.service';
import { quotaService } from '../../services/quota.service';
import { QuotaExceededError } from '../../errors';
import {
  imageGenerationLimit,
  recordGenerationAudit,
  resolveProfileSettings,
} from '../../utils/image-request';
import { generatedImageBytes } from '../../utils/generated-image';
import { isProjectMediaName } from '../../utils/storage-segment';
import { MAX_MEDIA_UPLOAD_BYTES } from '../../utils/upload';
import { storedProjectFileSize } from '../../utils/quota-context';
import { FORMAT_EXTENSIONS } from './media-upload.tools';
import { getElements, updateWorldbuilding, updateProjectMetaCoverMediaId } from './yjs-runtime';
import {
  type GeneratedImageData,
  type ImageSize,
  type ResolvedImageRequest,
  MODERATION_BLOCKED,
} from '../../types/image-generation';
import type { DatabaseInstance } from '../../types/context';
import { logger } from '../../services/logger.service';
import { OPEN_WORLD_WRITE_TOOL, READ_ONLY_TOOL } from '../tool-annotations';

const mcpImageLog = logger.child('MCP-Image');

// ============================================
// Helper functions
// ============================================

/** Safely extract a string from an unknown MCP argument, avoiding Object.toString() */
function stringArg(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value.trim() : fallback;
}

/** Safely extract an optional string from an unknown MCP argument */
function optionalStringArg(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

/** Resolve the output mode based on detected MIME type */
function resolveOutputMode(mode: string, mimeType: string): string {
  if (mode !== 'auto') return mode;
  if (mimeType.startsWith('image/')) return 'image';
  if (isTextLikeMime(mimeType)) return 'text';
  return 'base64';
}

/**
 * Property schema for project parameter (reused across all tools)
 */
const projectPropertySchema = {
  type: 'string',
  description: 'Project identifier in "username/slug" format (e.g., "alice/my-novel").',
} as const;

/**
 * Parse and validate the project parameter.
 * Returns the project context or an error result.
 */
function parseProjectParam(
  ctx: McpContext,
  projectArg: unknown,
  permission: string
): { project: ActiveProjectContext } | { error: McpToolResult } {
  const projectStr = stringArg(projectArg);

  if (!projectStr) {
    return {
      error: {
        content: [
          {
            type: 'text',
            text: 'Error: project parameter is required (format: "username/slug")',
          },
        ],
        isError: true,
      },
    };
  }

  const parts = projectStr.split('/');
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    return {
      error: {
        content: [
          {
            type: 'text',
            text: `Error: invalid project format "${projectStr}". Expected "username/slug"`,
          },
        ],
        isError: true,
      },
    };
  }

  const [username, slug] = parts;

  // Check if this project is in the user's grants
  const project = getProjectByKey(ctx, username, slug);
  if (!project) {
    return {
      error: {
        content: [
          {
            type: 'text',
            text: `Error: project "${projectStr}" not found in authorized projects`,
          },
        ],
        isError: true,
      },
    };
  }

  // Check permission for this project
  if (!hasProjectPermission(ctx, username, slug, permission)) {
    return {
      error: {
        content: [
          {
            type: 'text',
            text: `Error: permission "${permission}" not granted for project "${projectStr}"`,
          },
        ],
        isError: true,
      },
    };
  }

  return { project };
}

function toBuffer(data: Buffer | ArrayBuffer): Buffer {
  return data instanceof Buffer ? data : Buffer.from(new Uint8Array(data));
}

function parseMediaFilename(
  mediaUrl: string | undefined,
  filename: string | undefined
): string | null {
  const mediaUrlValue = mediaUrl?.trim();
  const filenameValue = filename?.trim();

  let resolved: string | null = null;
  if (mediaUrlValue) {
    if (!mediaUrlValue.startsWith('media://')) {
      return null;
    }
    resolved = mediaUrlValue.substring('media://'.length);
  } else if (filenameValue) {
    resolved = filenameValue;
  }

  if (!resolved) {
    return null;
  }

  return isProjectMediaName(resolved) ? resolved : null;
}

function isTextLikeMime(mimeType: string): boolean {
  return (
    mimeType.startsWith('text/') ||
    mimeType === 'application/json' ||
    mimeType === 'application/xml' ||
    mimeType === 'application/javascript' ||
    mimeType === 'application/x-javascript' ||
    mimeType === 'application/markdown'
  );
}

function isMediaFile(filename: string, mimeType?: string): boolean {
  if (!mimeType) {
    return /\.(jpg|jpeg|png|gif|webp|svg|mp3|mp4|wav|ogg|pdf|epub|html|md)$/i.test(filename);
  }

  return (
    mimeType.startsWith('image/') ||
    mimeType.startsWith('audio/') ||
    mimeType.startsWith('video/') ||
    mimeType === 'application/pdf' ||
    mimeType === 'application/epub+zip' ||
    mimeType === 'text/html' ||
    mimeType === 'text/markdown'
  );
}

function getStorageServiceForContext(ctx: McpContext) {
  const storageBinding = ctx.env?.STORAGE as Parameters<typeof getStorageService>[0] | undefined;
  return getStorageService(storageBinding);
}

interface GenerationMeta {
  revisedPrompt?: string;
  profileId?: string;
  provider?: string;
  model?: string;
}

interface AcquiredImage {
  buffer: Buffer;
  mimeType: string;
  meta: GenerationMeta;
  /** The file in the project's media that it comes from */
  filename?: string;
}

interface ImageContext {
  db: unknown;
  ctx: McpContext;
  storageService: ReturnType<typeof getStorageService>;
  username: string;
  slug: string;
  projectId: string;
}

/**
 * Charge an image write to the project owner's sync capacity before saving
 * it. `replacing` names a file the write overwrites or supersedes, so only the
 * growth counts. Throws {@link QuotaExceededError}, which the tool handler
 * turns into a readable tool error.
 */
async function chargeImageWrite(
  ic: ImageContext,
  bytes: number,
  replacing?: string | null
): Promise<void> {
  const db = ic.db as DatabaseInstance;
  const project = await projectService.findById(db, ic.projectId);
  if (!project) return;
  const replacedBytes = replacing
    ? await storedProjectFileSize(ic.storageService, ic.username, ic.slug, replacing)
    : 0;
  await quotaService.assertCanStore(
    db,
    project.userId,
    bytes,
    'media_upload',
    { r2: ic.ctx.env?.STORAGE as never, env: ic.ctx.env as never, authToken: ic.ctx.authToken },
    replacedBytes
  );
}

/** Why an image can't be taken or assigned, in words for the assistant. */
class ImageToolError extends Error {}

type AcquireResult = { image: AcquiredImage } | { error: McpToolResult };

/** Landscape size a generated project cover asks for where the profile has it. */
const COVER_SIZE: ImageSize = '1248x832';

/**
 * The profile's settings for a generation. A cover asks for a landscape
 * image, but a profile that doesn't offer that size still makes one in its
 * default size rather than refusing.
 */
async function resolveGenerateSettings(
  db: DatabaseInstance,
  profileId: string,
  target: string
): ReturnType<typeof resolveProfileSettings> {
  if (target === 'projectCover') {
    const cover = await resolveProfileSettings(db, { profileId, size: COVER_SIZE });
    if (!('error' in cover)) return cover;
  }
  return resolveProfileSettings(db, { profileId });
}

async function acquireFromGenerate(
  ctx: McpContext,
  args: Record<string, unknown>,
  db: unknown,
  target: string
): Promise<AcquireResult> {
  const prompt = stringArg(args.prompt);
  const profileId = stringArg(args.profileId);

  if (!prompt) {
    return {
      error: {
        content: [{ type: 'text', text: 'Error: prompt is required for source "generate"' }],
        isError: true,
      },
    };
  }
  if (!profileId) {
    return {
      error: {
        content: [{ type: 'text', text: 'Error: profileId is required for source "generate"' }],
        isError: true,
      },
    };
  }

  const isAvailable = await imageGenerationService.isAvailable(db as DatabaseInstance);
  if (!isAvailable) {
    return {
      error: {
        content: [
          {
            type: 'text',
            text: 'Error: No image generation provider is available. Please configure an AI image provider.',
          },
        ],
        isError: true,
      },
    };
  }

  const settings = await resolveGenerateSettings(db as DatabaseInstance, profileId, target);
  if ('error' in settings) {
    return {
      error: {
        content: [{ type: 'text', text: `Error: ${settings.error}` }],
        isError: true,
      },
    };
  }
  const { profile, provider, model, size, quality, style, profileConfig } = settings;

  // The hourly cap the app's own generations count against. On Workers the
  // counter lives in the database.
  const retryAfter = await imageGenerationLimit.take(
    ctx.userId,
    ctx.env?.DB ? (db as DatabaseInstance) : undefined
  );
  if (retryAfter !== null) {
    return {
      error: {
        content: [
          {
            type: 'text',
            text: `Error: too many images generated in the last hour. Try again in ${Math.ceil(retryAfter / 60)} minutes.`,
          },
        ],
        isError: true,
      },
    };
  }

  const request: ResolvedImageRequest = {
    prompt,
    profileId: profile.id,
    provider,
    model,
    size,
    quality,
    style,
    n: 1,
    options: profileConfig || undefined,
    usesAspectRatioOnly: profile.usesAspectRatioOnly,
  };

  const genResult = await imageGenerationService.generate(db as DatabaseInstance, request);
  await recordGenerationAudit(db as DatabaseInstance, ctx.userId, profile, prompt, genResult, []);

  const image: Partial<GeneratedImageData> = genResult.data[0] ?? {};
  let buffer: Buffer | null;
  try {
    buffer = await generatedImageBytes(image);
  } catch (err) {
    mcpImageLog.warn('Failed to fetch a generated image', { error: err });
    return {
      error: {
        content: [
          {
            type: 'text',
            text: `Error: the image was generated, but the server could not fetch it from ${image.url} (${err instanceof Error ? err.message : String(err)}). It stays there for a while.`,
          },
        ],
        isError: true,
      },
    };
  }
  if (!buffer) {
    const reason = genResult.textContent || image.textContent || 'The model sent nothing.';
    return {
      error: {
        content: [
          {
            type: 'text',
            text: `Error: no image was made. ${reason.replace(MODERATION_BLOCKED, '')}`,
          },
        ],
        isError: true,
      },
    };
  }

  return {
    image: {
      buffer,
      mimeType: sniffImageType(buffer) ?? 'image/png',
      meta: {
        revisedPrompt: image.revisedPrompt,
        profileId: profile.id,
        provider: genResult.provider,
        model: genResult.model,
      },
    },
  };
}

/** The ending of a picture's file name, undefined for a type that projects don't hold. */
function imageExtension(mimeType: string | null): string | undefined {
  return FORMAT_EXTENSIONS[mimeType?.replace('image/', '') ?? ''];
}

/** What it is, the bytes say: whatever the caller calls it isn't looked at. */
function acquireFromUpload(args: Record<string, unknown>): AcquireResult {
  const data = stringArg(args.base64Data);

  if (!data) {
    return {
      error: {
        content: [{ type: 'text', text: 'Error: base64Data is required for source "upload"' }],
        isError: true,
      },
    };
  }

  const base64 = data.startsWith('data:') ? data.substring(data.indexOf(',') + 1) : data;
  const buffer = Buffer.from(base64, 'base64');
  const mimeType = sniffImageType(buffer);
  if (!mimeType || !imageExtension(mimeType) || !isWholeImage(buffer, mimeType)) {
    throw new ImageToolError(
      'base64Data must be all of a PNG, JPEG, WebP or GIF file, base64-encoded. ' +
        'For a file on disk, use create_media_upload and then source "media".'
    );
  }

  return { image: { buffer, mimeType, meta: {} } };
}

async function acquireFromMedia(
  args: Record<string, unknown>,
  storageService: ReturnType<typeof getStorageService>,
  username: string,
  slug: string
): Promise<AcquireResult> {
  const mediaUrlArg = stringArg(args.mediaUrl);
  const filename = parseMediaFilename(mediaUrlArg, undefined);

  if (!filename) {
    return {
      error: {
        content: [
          {
            type: 'text',
            text: 'Error: mediaUrl is required for source "media" (e.g. media://cover.jpg)',
          },
        ],
        isError: true,
      },
    };
  }

  const mimeType = String(lookup(filename) || 'image/png');
  if (!mimeType.startsWith('image/')) {
    throw new ImageToolError(`${filename} is not an image.`);
  }

  const exists = await storageService.projectFileExists(username, slug, filename);
  if (!exists) {
    return {
      error: {
        content: [{ type: 'text', text: `Error: media file not found: ${filename}` }],
        isError: true,
      },
    };
  }

  const data = await storageService.readProjectFile(username, slug, filename);
  if (!data) {
    return {
      error: {
        content: [{ type: 'text', text: `Error: media file is empty: ${filename}` }],
        isError: true,
      },
    };
  }

  return { image: { buffer: toBuffer(data), mimeType, meta: {}, filename } };
}

/**
 * Store a picture as a file that no other picture has the name of, and return
 * that name. Open apps know a picture by its name, so one that replaced
 * another under the same name would not be shown until much later, if at all.
 */
async function storeImage(
  ic: ImageContext,
  prefix: string,
  { buffer, mimeType }: AcquiredImage
): Promise<string> {
  const hash = createHash('sha256').update(buffer).digest('hex').slice(0, 32);
  const filename = `${prefix}-${hash}.${imageExtension(mimeType) ?? 'png'}`;
  await chargeImageWrite(ic, buffer.length, filename);
  await ic.storageService.saveProjectFile(ic.username, ic.slug, filename, buffer, mimeType);
  return filename;
}

async function applyToProjectCover(
  ic: ImageContext,
  projectId: string,
  image: AcquiredImage,
  source: string
): Promise<McpToolResult> {
  // The image is here already, and it is scaled down before it is stored.
  const validation = await imageService.validateImage(image.buffer, MAX_MEDIA_UPLOAD_BYTES);
  if (!validation.valid) {
    // One that has been paid for is kept, whether it can be the cover or not.
    const kept =
      source === 'generate'
        ? ` The image is in the project's media: media://${await storeImage(ic, 'generated', image)}`
        : '';
    return {
      content: [{ type: 'text', text: `Error: Invalid image - ${validation.error}.${kept}` }],
      isError: true,
    };
  }

  const processedImage = await imageService.processCoverImage(image.buffer);
  const savedFilename = `cover-${Date.now()}.jpg`;
  const savedMediaUrl = `media://${savedFilename}`;

  const project = await projectService.findByUsernameAndSlug(
    ic.db as DatabaseInstance,
    ic.username,
    ic.slug
  );
  await chargeImageWrite(ic, processedImage.length, project?.coverImage);

  // Delete old cover file if it exists
  if (project?.coverImage && project.coverImage !== savedFilename) {
    try {
      await ic.storageService.deleteProjectFile(ic.username, ic.slug, project.coverImage);
    } catch {
      // Old file may not exist, that's fine
    }
  }

  await ic.storageService.saveProjectFile(
    ic.username,
    ic.slug,
    savedFilename,
    processedImage,
    'image/jpeg'
  );
  await projectService.update(ic.db as DatabaseInstance, projectId, { coverImage: savedFilename });

  // Update Yjs projectMeta so connected clients see the new cover immediately
  const coverMediaId = savedFilename.replace(/\.[^.]+$/, '');
  try {
    await updateProjectMetaCoverMediaId(ic.ctx, ic.username, ic.slug, coverMediaId);
  } catch {
    mcpImageLog.warn('Failed to update Yjs coverMediaId (cover saved successfully)');
  }

  return {
    content: [
      {
        type: 'text',
        text: `Set project cover image: ${savedFilename} (${Math.round(processedImage.length / 1024)}KB)`,
      },
    ],
    structuredContent: {
      success: true,
      source,
      target: 'projectCover',
      filename: savedFilename,
      mediaUrl: savedMediaUrl,
      sizeBytes: processedImage.length,
      ...image.meta,
    },
  };
}

/** Refuse an element that has no image, before one is made and paid for. */
async function requireImageElement(
  { ctx, username, slug }: ImageContext,
  elementId: string
): Promise<void> {
  const elements = await getElements(ctx, username, slug);
  const element = elements.find((e) => e.id === elementId);
  if (!element) {
    throw new ImageToolError(
      `There is no element "${elementId}" in this project. search_elements finds the ID of an element by its name.`
    );
  }
  if (element.type !== 'WORLDBUILDING') {
    throw new ImageToolError(
      `Element "${elementId}" is type "${element.type}", and only WORLDBUILDING elements have an image.`
    );
  }
}

/** A file that the project has is used as it is, like one that is chosen in the app. */
async function applyToElementImage(
  ic: ImageContext,
  elementId: string,
  image: AcquiredImage,
  source: string
): Promise<McpToolResult> {
  const savedFilename = image.filename ?? (await storeImage(ic, `element-${elementId}`, image));
  const savedMediaUrl = `media://${savedFilename}`;

  await updateWorldbuilding(
    ic.ctx,
    ic.username,
    ic.slug,
    elementId,
    { image: savedMediaUrl },
    'identity'
  );

  return {
    content: [
      {
        type: 'text',
        text: `Set image for element "${elementId}": ${savedMediaUrl} (${Math.round(image.buffer.length / 1024)}KB)`,
      },
    ],
    structuredContent: {
      success: true,
      source,
      target: 'elementImage',
      elementId,
      filename: savedFilename,
      mediaUrl: savedMediaUrl,
      sizeBytes: image.buffer.length,
      ...image.meta,
    },
  };
}

async function saveAndReturnImage(
  ic: ImageContext,
  image: AcquiredImage,
  source: string
): Promise<McpToolResult> {
  const { buffer, mimeType, meta } = image;
  const savedFilename = await storeImage(ic, 'generated', image);
  const savedMediaUrl = `media://${savedFilename}`;

  return {
    content: [
      {
        type: 'text',
        text: `Image ready: ${savedMediaUrl} (${Math.round(buffer.length / 1024)}KB)`,
      },
      { type: 'image', data: buffer.toString('base64'), mimeType },
    ],
    structuredContent: {
      success: true,
      source,
      target: 'none',
      filename: savedFilename,
      mediaUrl: savedMediaUrl,
      sizeBytes: buffer.length,
      ...meta,
    },
  };
}

// ============================================
// list_project_media tool
// ============================================

registerTool({
  tool: {
    name: 'list_project_media',
    title: 'List Project Media',
    annotations: READ_ONLY_TOOL,
    description:
      'List media files in a project and return media:// URLs for use with get_media_content.',
    inputSchema: {
      type: 'object',
      properties: {
        project: projectPropertySchema,
        prefix: {
          type: 'string',
          description: 'Optional filename prefix filter (for example: "element-" or "cover").',
        },
        includeNonMedia: {
          type: 'boolean',
          description: 'Include non-media files in results. Default false.',
        },
      },
      required: ['project'],
    },
  },
  requiredPermissions: [MCP_PERMISSIONS.READ_ELEMENTS],
  async execute(
    ctx: McpContext,
    _db: unknown,
    args: Record<string, unknown>
  ): Promise<McpToolResult> {
    const result = parseProjectParam(ctx, args.project, MCP_PERMISSIONS.READ_ELEMENTS);
    if ('error' in result) return result.error;
    const { username, slug } = result.project;

    const prefix = optionalStringArg(args.prefix);
    const includeNonMedia = Boolean(args.includeNonMedia);

    try {
      const storageService = getStorageServiceForContext(ctx);
      const files = (await storageService.listProjectFiles(username, slug, prefix)).filter((file) =>
        isProjectMediaName(file.filename)
      );

      const filtered = includeNonMedia
        ? files
        : files.filter((file) => isMediaFile(file.filename, file.mimeType));

      const items = filtered.map((file) => ({
        filename: file.filename,
        mediaUrl: `media://${file.filename}`,
        size: file.size,
        mimeType: file.mimeType,
        uploadedAt: file.uploadedAt?.toISOString(),
      }));

      const summary = items
        .slice(0, 15)
        .map((item) => `- ${item.mediaUrl} (${item.mimeType || 'unknown'}, ${item.size} bytes)`)
        .join('\n');

      return {
        content: [
          {
            type: 'text',
            text:
              `Found ${items.length} file(s) in ${username}/${slug}${includeNonMedia ? '' : ' (media only)'}.` +
              (summary ? `\n${summary}` : ''),
          },
        ],
        structuredContent: {
          success: true,
          project: `${username}/${slug}`,
          prefix: prefix ?? null,
          includeNonMedia,
          total: items.length,
          items,
        },
      };
    } catch (err) {
      mcpImageLog.error('Error listing project media', err);
      return {
        content: [{ type: 'text', text: `Error listing project media: ${err}` }],
        isError: true,
      };
    }
  },
});

// ============================================
// list_image_profiles tool
// ============================================

registerTool({
  tool: {
    name: 'list_image_profiles',
    title: 'List Image Profiles',
    annotations: READ_ONLY_TOOL,
    description:
      'List the image generation profiles that can be used now. Pass the id of one as profileId to apply_image with source "generate".',
    inputSchema: {
      type: 'object',
      properties: {},
      required: [],
    },
  },
  requiredPermissions: [MCP_PERMISSIONS.READ_PROJECT],
  async execute(
    _ctx: McpContext,
    db: unknown,
    _args: Record<string, unknown>
  ): Promise<McpToolResult> {
    try {
      const { providers } = await imageGenerationService.getStatus(db as DatabaseInstance);
      const available = new Set(providers.filter((p) => p.available).map((p) => p.type));
      const enabled = await imageProfileService.listEnabled(db as DatabaseInstance);
      const profiles = enabled.filter((profile) => available.has(profile.provider));

      const summary = profiles
        .slice(0, 20)
        .map((profile) => {
          const sizeInfo = profile.defaultSize ? `, default ${profile.defaultSize}` : '';
          return `- ${profile.id}: ${profile.name} (${profile.provider}/${profile.modelId}${sizeInfo})`;
        })
        .join('\n');

      return {
        content: [
          {
            type: 'text',
            text: `Enabled image profiles: ${profiles.length}` + (summary ? `\n${summary}` : ''),
          },
        ],
        structuredContent: {
          success: true,
          total: profiles.length,
          profiles,
        },
      };
    } catch (err) {
      mcpImageLog.error('Error listing image profiles', err);
      return {
        content: [{ type: 'text', text: `Error listing image profiles: ${err}` }],
        isError: true,
      };
    }
  },
});

// ============================================
// get_media_content tool
// ============================================

registerTool({
  tool: {
    name: 'get_media_content',
    title: 'Get Media Content',
    annotations: READ_ONLY_TOOL,
    description:
      'Read project media content by media:// URL or filename. Returns image data, text content, or base64 bytes.',
    inputSchema: {
      type: 'object',
      properties: {
        project: projectPropertySchema,
        mediaUrl: {
          type: 'string',
          description: 'Media URL in media://filename.ext format',
        },
        filename: {
          type: 'string',
          description: 'Alternative to mediaUrl: raw filename in project media storage',
        },
        as: {
          type: 'string',
          enum: ['auto', 'image', 'text', 'base64'],
          description:
            'Output format. auto = image for image/*, text for text-like MIME, otherwise base64.',
        },
        maxBytes: {
          type: 'number',
          description:
            'Maximum bytes to return (default: 262144). Request fails if file exceeds this limit.',
        },
      },
      required: ['project'],
    },
  },
  requiredPermissions: [MCP_PERMISSIONS.READ_ELEMENTS, MCP_PERMISSIONS.READ_WORLDBUILDING],
  async execute(
    ctx: McpContext,
    _db: unknown,
    args: Record<string, unknown>
  ): Promise<McpToolResult> {
    const result = parseProjectParam(ctx, args.project, MCP_PERMISSIONS.READ_ELEMENTS);
    if ('error' in result) return result.error;
    const { username, slug } = result.project;

    const mediaUrl = optionalStringArg(args.mediaUrl);
    const filenameArg = optionalStringArg(args.filename);
    const outputMode = stringArg(args.as, 'auto');
    const maxBytes = Number(args.maxBytes ?? 262144);

    const filename = parseMediaFilename(mediaUrl, filenameArg);
    if (!filename) {
      return {
        content: [
          {
            type: 'text',
            text: 'Error: provide a valid mediaUrl (media://...) or filename',
          },
        ],
        isError: true,
      };
    }

    if (!['auto', 'image', 'text', 'base64'].includes(outputMode)) {
      return {
        content: [{ type: 'text', text: 'Error: as must be one of auto, image, text, base64' }],
        isError: true,
      };
    }

    if (!Number.isFinite(maxBytes) || maxBytes <= 0) {
      return {
        content: [{ type: 'text', text: 'Error: maxBytes must be a positive number' }],
        isError: true,
      };
    }

    try {
      const storageService = getStorageServiceForContext(ctx);
      const exists = await storageService.projectFileExists(username, slug, filename);
      if (!exists) {
        return {
          content: [{ type: 'text', text: `Error: media file not found: ${filename}` }],
          isError: true,
        };
      }

      const data = await storageService.readProjectFile(username, slug, filename);
      if (!data) {
        return {
          content: [{ type: 'text', text: `Error: media file is empty: ${filename}` }],
          isError: true,
        };
      }

      const buffer = toBuffer(data);
      if (buffer.length > maxBytes) {
        return {
          content: [
            {
              type: 'text',
              text: `Error: media file is ${buffer.length} bytes, exceeding maxBytes=${maxBytes}`,
            },
          ],
          isError: true,
        };
      }

      const mimeType = String(lookup(filename) || 'application/octet-stream');
      const base64 = buffer.toString('base64');
      const resolvedMode = resolveOutputMode(outputMode, mimeType);

      if (resolvedMode === 'image') {
        if (!mimeType.startsWith('image/')) {
          return {
            content: [
              {
                type: 'text',
                text: `Error: file is ${mimeType}, not an image`,
              },
            ],
            isError: true,
          };
        }

        return {
          content: [
            {
              type: 'text',
              text: `Loaded image media://${filename} (${buffer.length} bytes, ${mimeType})`,
            },
            {
              type: 'image',
              data: base64,
              mimeType,
            },
          ],
          structuredContent: {
            success: true,
            filename,
            mediaUrl: `media://${filename}`,
            mimeType,
            sizeBytes: buffer.length,
            mode: 'image',
          },
        };
      }

      if (resolvedMode === 'text') {
        const text = buffer.toString('utf-8');
        return {
          content: [
            {
              type: 'text',
              text,
            },
          ],
          structuredContent: {
            success: true,
            filename,
            mediaUrl: `media://${filename}`,
            mimeType,
            sizeBytes: buffer.length,
            mode: 'text',
          },
        };
      }

      return {
        content: [
          {
            type: 'text',
            text: `Loaded binary media://${filename} (${buffer.length} bytes, ${mimeType}) as base64`,
          },
        ],
        structuredContent: {
          success: true,
          filename,
          mediaUrl: `media://${filename}`,
          mimeType,
          sizeBytes: buffer.length,
          mode: 'base64',
          base64,
        },
      };
    } catch (err) {
      mcpImageLog.error('Error loading media content', err);
      return {
        content: [{ type: 'text', text: `Error loading media content: ${err}` }],
        isError: true,
      };
    }
  },
});

/** The image itself, from wherever the call takes it. */
async function acquireImage(
  ic: ImageContext,
  args: Record<string, unknown>,
  source: string,
  target: string
): Promise<AcquireResult> {
  if (source === 'generate') return await acquireFromGenerate(ic.ctx, args, ic.db, target);
  if (source === 'upload') return acquireFromUpload(args);
  return await acquireFromMedia(args, ic.storageService, ic.username, ic.slug);
}

/** What the assistant is told when an image couldn't be applied. */
function explainFailure(err: unknown): McpToolResult {
  const failed = (text: string): McpToolResult => ({
    content: [{ type: 'text', text }],
    isError: true,
  });
  if (err instanceof ImageToolError) return failed(`Error: nothing was done. ${err.message}`);
  if (err instanceof QuotaExceededError) {
    return failed(
      `Error: the project owner's sync capacity is full ` +
        `(${err.usedBytes} of ${err.quotaBytes} bytes used). ` +
        'Free up space by deleting media or projects, or ask an administrator for more.'
    );
  }
  mcpImageLog.error('Error in apply_image', err);
  return failed(`Error in apply_image: ${err}`);
}

// ============================================
// apply_image tool — unified image endpoint
// ============================================

registerTool({
  tool: {
    name: 'apply_image',
    title: 'Apply Image',
    annotations: OPEN_WORLD_WRITE_TOOL,
    description: `Unified image tool: generate, upload, or reference an existing media file — and optionally assign it to a project cover or element image.

**source** controls where the image comes from:
- \`generate\` — generate via AI (requires \`profileId\` and \`prompt\`)
- \`upload\` — provide raw base64 data (requires \`base64Data\`)
- \`media\` — reference an existing project media file (requires \`mediaUrl\`, e.g. \`media://cover.jpg\`)

**target** controls what happens with the image:
- \`projectCover\` — set as the project cover image
- \`elementImage\` — set as a worldbuilding element's image (requires \`elementId\`). The one it had stays in the project's media.
- omit or \`none\` — just generate/upload and return the result without assigning`,
    inputSchema: {
      type: 'object',
      properties: {
        project: projectPropertySchema,
        source: {
          type: 'string',
          enum: ['generate', 'upload', 'media'],
          description:
            'Where the image comes from: generate (AI), upload (base64), or media (existing file).',
        },
        target: {
          type: 'string',
          enum: ['projectCover', 'elementImage', 'none'],
          description:
            'Where to apply the image. Omit or use "none" to just return the image without assigning it.',
        },
        // --- generate source params ---
        profileId: {
          type: 'string',
          description:
            'Image profile ID (required for source=generate). Use list_image_profiles to discover IDs.',
        },
        prompt: {
          type: 'string',
          description:
            'Image generation prompt (required for source=generate). Be descriptive about style, composition, and details.',
        },
        // --- upload source params ---
        base64Data: {
          type: 'string',
          description:
            'Base64-encoded image data (required for source=upload). Supports raw base64 or data: URL format. These bytes pass through the conversation, so this suits only a very small image; for a file on disk, use create_media_upload and source=media.',
        },
        // --- media source params ---
        mediaUrl: {
          type: 'string',
          description:
            'Existing media reference (required for source=media), e.g. media://element-abc.png',
        },
        // --- target params ---
        elementId: {
          type: 'string',
          description: 'Element ID (required when target=elementImage).',
        },
      },
      required: ['project', 'source'],
    },
  },
  requiredPermissions: [MCP_PERMISSIONS.WRITE_WORLDBUILDING],
  async execute(
    ctx: McpContext,
    db: unknown,
    args: Record<string, unknown>
  ): Promise<McpToolResult> {
    const source = stringArg(args.source);
    const target = stringArg(args.target, 'none');
    const elementId = optionalStringArg(args.elementId);

    // --- Validate source ---
    if (!['generate', 'upload', 'media'].includes(source)) {
      return {
        content: [{ type: 'text', text: 'Error: source must be "generate", "upload", or "media"' }],
        isError: true,
      };
    }

    // --- Validate target ---
    if (!['projectCover', 'elementImage', 'none'].includes(target)) {
      return {
        content: [
          { type: 'text', text: 'Error: target must be "projectCover", "elementImage", or "none"' },
        ],
        isError: true,
      };
    }

    if (target === 'elementImage' && !elementId) {
      return {
        content: [
          { type: 'text', text: 'Error: elementId is required when target is "elementImage"' },
        ],
        isError: true,
      };
    }

    const result = parseProjectParam(ctx, args.project, MCP_PERMISSIONS.WRITE_WORLDBUILDING);
    if ('error' in result) return result.error;
    const { username, slug, projectId } = result.project;

    try {
      const storageService = getStorageServiceForContext(ctx);

      const ic: ImageContext = { db, ctx, storageService, username, slug, projectId };
      if (target === 'elementImage') await requireImageElement(ic, elementId as string);

      // Step 1: Acquire image buffer
      const acquireResult = await acquireImage(ic, args, source, target);
      if ('error' in acquireResult) return acquireResult.error;

      const { image } = acquireResult;

      // Step 2: Apply to target
      if (target === 'projectCover') {
        return await applyToProjectCover(ic, projectId, image, source);
      }

      if (target === 'elementImage') {
        return await applyToElementImage(ic, elementId as string, image, source);
      }

      // target === 'none'
      if (source === 'upload' || source === 'generate') {
        return await saveAndReturnImage(ic, image, source);
      }

      // source === 'media' + target === 'none': just confirm the media exists
      const mediaUrlArg = stringArg(args.mediaUrl);
      return {
        content: [
          {
            type: 'text',
            text: `Media file exists: ${mediaUrlArg} (${Math.round(image.buffer.length / 1024)}KB)`,
          },
        ],
        structuredContent: {
          success: true,
          source,
          target: 'none',
          mediaUrl: mediaUrlArg,
          sizeBytes: image.buffer.length,
        },
      };
    } catch (err) {
      return explainFailure(err);
    }
  },
});
