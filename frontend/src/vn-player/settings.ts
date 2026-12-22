/** How the reader likes to read. Kept for every novel on the same site. */
import { type NovelLayout } from '@inkweld/visual-novel';

import { type PlayerStorage } from './types';

export const TEXT_SPEEDS = ['slow', 'normal', 'instant'] as const;
export type TextSpeed = (typeof TEXT_SPEEDS)[number];
export const TEXT_SIZES = ['small', 'medium', 'large'] as const;
export type TextSize = (typeof TEXT_SIZES)[number];

export interface ReaderSettings {
  speed: TextSpeed;
  size: TextSize;
  layout: NovelLayout;
  autoplay: boolean;
}

const KEY = 'inkweld-novel-settings';

function pick<T extends string>(
  value: unknown,
  options: readonly T[],
  fallback: T
): T {
  return options.includes(value as T) ? (value as T) : fallback;
}

/** What the reader has set. Unreadable settings are as good as none. */
function readStored(storage: PlayerStorage | null): object {
  try {
    const stored: unknown = JSON.parse(storage?.getItem(KEY) ?? 'null');
    return typeof stored === 'object' && stored ? stored : {};
  } catch {
    return {};
  }
}

/** The author's layout applies until the reader has picked one. */
export function readSettings(
  storage: PlayerStorage | null,
  layout: NovelLayout,
  reducedMotion: boolean
): ReaderSettings {
  const raw: Partial<Record<keyof ReaderSettings, unknown>> =
    readStored(storage);
  return {
    speed: pick(raw.speed, TEXT_SPEEDS, reducedMotion ? 'instant' : 'normal'),
    size: pick(raw.size, TEXT_SIZES, 'medium'),
    layout: pick(raw.layout, ['stage', 'scroll'], layout),
    autoplay: false,
  };
}

/** Remember what the reader has changed, and only that. */
export function saveSetting<K extends keyof ReaderSettings>(
  storage: PlayerStorage | null,
  key: K,
  value: ReaderSettings[K]
): void {
  try {
    storage?.setItem(
      KEY,
      JSON.stringify({ ...readStored(storage), [key]: value })
    );
  } catch {
    // Without storage the setting lasts as long as the page.
  }
}
