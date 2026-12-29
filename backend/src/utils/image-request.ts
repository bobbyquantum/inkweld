/**
 * The rules every image generation follows, whether it comes from the app
 * (`routes/ai-image.routes.ts`) or an agent (MCP `apply_image`): what the
 * profile allows, the hourly cap per account and the audit log.
 */
import { userRateLimiter } from '../middleware/rate-limit';
import type { ImageModelProfile } from '../db/schema/image-model-profiles';
import { configService } from '../services/config.service';
import { imageAuditService } from '../services/image-audit.service';
import { imageProfileService } from '../services/image-profile.service';
import { logger } from '../services/logger.service';
import type { DatabaseInstance } from '../types/context';
import {
  type CustomImageSize,
  type ImageGenerateResponse,
  type ImageProviderType,
  type ImageSize,
  MODERATION_BLOCKED,
} from '../types/image-generation';

const imageRequestLog = logger.child('ImageRequest');

/** Each generation costs the instance money: cap it per account. */
export const imageGenerationLimit = userRateLimiter('ai-image', 60 * 60 * 1000, 60);

export const PIXEL_SIZE_PATTERN = /^\d{1,5}x\d{1,5}$/;
export const RATIO_PATTERN = /^\d+(?:\.\d+)?:\d+(?:\.\d+)?$/;

/** Largest pixel area a profile without a size list accepts. */
const MAX_UNLISTED_PIXELS = 2048 * 2048;

/**
 * Whether a profile with no `supportedSizes` may use `size`: "auto", an
 * aspect ratio without a resolution, or pixels up to MAX_UNLISTED_PIXELS.
 */
export function isUnlistedSizeAllowed(size: string): boolean {
  if (size === 'auto' || RATIO_PATTERN.test(size)) return true;
  if (!PIXEL_SIZE_PATTERN.test(size)) return false;
  const [width, height] = size.split('x').map(Number);
  return width * height <= MAX_UNLISTED_PIXELS;
}

/** The sizes an administrator added for profiles without a list of their own. */
export async function customImageSizes(db: DatabaseInstance): Promise<CustomImageSize[]> {
  const { value } = await configService.get(db, 'AI_IMAGE_CUSTOM_SIZES');
  if (!value) return [];
  try {
    return JSON.parse(value) as CustomImageSize[];
  } catch (error) {
    imageRequestLog.error('AI_IMAGE_CUSTOM_SIZES is not valid JSON', error);
    return [];
  }
}

async function isCustomSize(db: DatabaseInstance, size: string): Promise<boolean> {
  const sizes = await customImageSizes(db);
  return sizes.some(({ width, height }) => `${width}x${height}` === size);
}

/** The size providers fall back to when a request names none. */
const PROVIDER_DEFAULT_SIZE = '1024x1024';

/**
 * The size for a request that names none. A profile with a size list must not
 * reach a size that the list leaves out: neither a provider's own default, nor
 * a default that was taken out of the list later.
 */
function unspecifiedSize(profile: ImageModelProfile): ImageSize | undefined {
  const listed = profile.supportedSizes;
  const chosen = (profile.defaultSize || undefined) as ImageSize | undefined;
  if (!listed?.length) return chosen;
  if (chosen && listed.includes(chosen)) return chosen;
  return listed.includes(PROVIDER_DEFAULT_SIZE) ? undefined : (listed[0] as ImageSize);
}

/** What a caller may choose about a generation. */
export interface ImageRequestSettings {
  profileId: string;
  size?: ImageSize;
  quality?: 'standard' | 'hd';
  style?: 'vivid' | 'natural';
}

export interface ResolvedProfile {
  profile: ImageModelProfile;
  provider: ImageProviderType;
  model: string;
  profileConfig: Record<string, unknown> | null | undefined;
  size: ImageSize | undefined;
  quality: 'standard' | 'hd' | undefined;
  style: 'vivid' | 'natural' | undefined;
}

/**
 * The provider settings for a generation request, or why its profile doesn't
 * allow it. Every way to generate an image goes through this.
 */
export async function resolveProfileSettings(
  db: DatabaseInstance,
  body: ImageRequestSettings
): Promise<ResolvedProfile | { error: string }> {
  const profile = await imageProfileService.getById(db, body.profileId);
  if (!profile) return { error: 'Image profile not found' };
  if (!profile.enabled) return { error: 'Image profile is disabled' };

  const profileConfig = profile.modelConfig;
  const size = body.size || unspecifiedSize(profile);

  if (size && profile.supportedSizes && !profile.supportedSizes.includes(size)) {
    return {
      error: `Size '${size}' is not supported by this profile. Supported: ${profile.supportedSizes.join(', ')}`,
    };
  }
  // A profile without a size list still must not let callers pick sizes or
  // resolutions that cost far more than the admin planned for.
  if (
    size &&
    !profile.supportedSizes &&
    size !== profile.defaultSize &&
    !isUnlistedSizeAllowed(size) &&
    !(await isCustomSize(db, size))
  ) {
    return {
      error: `Size '${size}' is not allowed by this profile. Ask an administrator to list it in the profile's sizes.`,
    };
  }

  let quality = body.quality;
  let style = body.style;
  if (profileConfig) {
    // The admin's quality is a ceiling: a caller can't raise it (e.g. to
    // "hd", the most expensive tier) by sending their own.
    if (profileConfig.quality) quality = profileConfig.quality as 'standard' | 'hd';
    if (!style && profileConfig.style) style = profileConfig.style as 'vivid' | 'natural';
  }

  return {
    profile,
    provider: profile.provider as ImageProviderType,
    model: profile.modelId,
    profileConfig,
    size,
    quality,
    style,
  };
}

/** Log a generation for Admin → Image Audits. Never fails the generation. */
export async function recordGenerationAudit(
  db: DatabaseInstance,
  userId: string | undefined,
  profile: ImageModelProfile,
  prompt: string,
  result: ImageGenerateResponse,
  referenceImageUrls: string[]
): Promise<void> {
  const isModerated = !!(
    result.textContent ||
    (result.data.length > 0 && result.data.every((d) => d.textContent && !d.b64Json && !d.url))
  );
  const reason = result.textContent || result.data[0]?.textContent;
  const outputImageUrls = result.data
    .filter((d) => d.url || d.b64Json)
    .map((d) => d.url || `data:${d.mimeType || 'image/png'};base64,[generated-image]`);

  try {
    await imageAuditService.create(db, {
      userId: userId ?? '',
      profileId: profile.id,
      profileName: profile.name,
      prompt,
      referenceImageUrls: referenceImageUrls.length > 0 ? referenceImageUrls : undefined,
      outputImageUrls: outputImageUrls.length > 0 ? outputImageUrls : undefined,
      // Providers honour `n`, so a request can produce several billed images.
      creditCost: profile.creditCost * Math.max(1, outputImageUrls.length),
      status: isModerated ? 'moderated' : 'success',
      message: isModerated ? reason?.replace(MODERATION_BLOCKED, '') : undefined,
    });
  } catch (auditError) {
    imageRequestLog.error('Failed to record image generation audit:', auditError);
  }
}
