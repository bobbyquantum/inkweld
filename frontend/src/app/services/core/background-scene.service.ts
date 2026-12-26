import { Injectable, signal } from '@angular/core';

import type { BackgroundScene } from '../../config/background-presets';

/**
 * Which animated scene the current background has, if any.
 *
 * `BackgroundService` writes it and `AnimatedBackdropComponent` reads it. It is
 * separate from that service so the many pages with a background can show the
 * scene without depending on everything needed to resolve one.
 */
@Injectable({ providedIn: 'root' })
export class BackgroundSceneService {
  /** The scene to play, or null when the background is still. */
  readonly current = signal<BackgroundScene | null>(null);
}
