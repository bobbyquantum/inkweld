import { environment } from '../../environments/environment';

/**
 * The URL of a file whose content changes with releases while its name stays,
 * keyed to the running version. Releases up to 1.0.0-beta.11 served all assets
 * as `immutable` for a year, so a browser that has one from then never asks
 * for it again; a new URL passes that copy over.
 */
export function versionedAsset(path: string): string {
  return `${path}?v=${encodeURIComponent(environment.version)}`;
}
