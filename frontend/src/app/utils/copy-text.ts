import { type Clipboard as LegacyClipboard } from '@angular/cdk/clipboard';

/**
 * Put `text` on the clipboard. Rejects when the browser doesn't allow it.
 *
 * Browsers leave `navigator.clipboard` out on pages opened over plain http
 * under any name but localhost. Angular's `legacy` way works there too.
 */
export async function copyText(
  text: string,
  legacy: LegacyClipboard
): Promise<void> {
  const clipboard = navigator.clipboard as Clipboard | undefined;
  if (clipboard) {
    await clipboard.writeText(text);
  } else if (!legacy.copy(text)) {
    throw new Error('The browser did not copy the text');
  }
}
