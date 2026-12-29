import { encodePathSegment } from './url-path';

/**
 * Where a server has the cover of a project. The address is the same for every
 * cover, so `coverId` makes it a new one with each: servers up to 1.0.0-beta.12
 * tell the browser to keep the first answer for a year.
 */
export function projectCoverUrl(
  serverUrl: string,
  username: string,
  slug: string,
  coverId: string
): string {
  const project = [username, slug].map(encodePathSegment).join('/');
  return `${serverUrl}/api/v1/projects/${project}/cover?v=${encodeURIComponent(coverId)}`;
}
