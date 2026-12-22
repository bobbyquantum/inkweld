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

/** The author's layout applies until the reader has picked one. */
export function readSettings(
  storage: PlayerStorage | null,
  layout: NovelLayout,
  reducedMotion: boolean
): ReaderSettings {
  let raw: Partial<Record<keyof ReaderSettings, unknown>> = {};
  try {
    raw = (JSON.parse(storage?.getItem(KEY) ?? 'null') as typeof raw) ?? {};
  } catch {
    // Unreadable settings are as good as none.
  }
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
    const raw = JSON.parse(storage?.getItem(KEY) ?? '{}') as object;
    storage?.setItem(KEY, JSON.stringify({ ...raw, [key]: value }));
  } catch {
    // Without storage the setting lasts as long as the page.
  }
}
