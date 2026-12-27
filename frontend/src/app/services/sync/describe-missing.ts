import { type TranslocoService } from '@jsverse/transloco';

/** How many parts of a project a line names; the rest is counted */
const MAX_NAMES = 5;

/** One line that names what is missing of a project */
export function describeMissing(
  transloco: TranslocoService,
  title: string,
  missing: readonly string[]
): string {
  const names = missing.slice(0, MAX_NAMES).join(', ');
  const count = missing.length - MAX_NAMES;
  return count > 0
    ? transloco.translate('dialogs.projectUpload.missingMore', {
        title,
        names,
        count,
      })
    : transloco.translate('dialogs.projectUpload.missing', { title, names });
}
