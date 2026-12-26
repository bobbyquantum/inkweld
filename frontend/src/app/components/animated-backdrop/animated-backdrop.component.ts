import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DOCUMENT,
  effect,
  ElementRef,
  inject,
  input,
} from '@angular/core';
import { BackgroundSceneService } from '@services/core/background-scene.service';
import { LoggerService } from '@services/core/logger.service';

import {
  type BackgroundScene,
  TALL_SCREEN,
} from '../../config/background-presets';

const SVG_NAMESPACE = 'http://www.w3.org/2000/svg';

/**
 * Plays the animated version of the current background.
 *
 * Put it first inside an element that uses the `app-background.surface` mixin.
 * That element already paints a still frame of the scene as its CSS background,
 * so this adds only the movement: until the file arrives, if it can't be
 * loaded, or when the visitor prefers reduced motion, the still frame stays.
 *
 * The SVG goes into the page instead of staying a CSS background for two
 * reasons: browsers redraw a whole animated background image for every frame,
 * while they can move the parts of an inline SVG on the GPU, and a background
 * image can't see the visitor's reduced motion setting. It sits in a shadow
 * root so that its class names, ids and keyframes stay out of the app's.
 */
@Component({
  selector: 'app-animated-backdrop',
  template: '',
  styleUrl: './animated-backdrop.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    'aria-hidden': 'true',
    'data-testid': 'animated-backdrop',
  },
})
export class AnimatedBackdropComponent {
  private readonly scenes = inject(BackgroundSceneService);
  private readonly logger = inject(LoggerService);
  private readonly window = inject(DOCUMENT).defaultView;
  private readonly root = inject<ElementRef<HTMLElement>>(
    ElementRef
  ).nativeElement.attachShadow({ mode: 'open' });

  /**
   * The scene to play, for a page that paints its own background. Leave it out
   * to follow the app's background.
   */
  readonly scene = input<BackgroundScene | null>();

  private readonly current = computed(() => {
    const own = this.scene();
    return own === undefined ? this.scenes.current() : own;
  });

  constructor() {
    effect(onCleanup => {
      const scene = this.current();
      if (!scene) {
        return;
      }

      const motion = this.window?.matchMedia?.(
        '(prefers-reduced-motion: reduce)'
      );
      const tall = this.window?.matchMedia?.(TALL_SCREEN);
      let request: AbortController | null = null;
      const update = () => {
        request?.abort();
        request = null;
        this.root.replaceChildren();
        if (!motion?.matches) {
          request = new AbortController();
          void this.play(
            tall?.matches ? scene.tall : scene.wide,
            request.signal
          );
        }
      };

      update();
      motion?.addEventListener?.('change', update);
      tall?.addEventListener?.('change', update);
      onCleanup(() => {
        motion?.removeEventListener?.('change', update);
        tall?.removeEventListener?.('change', update);
        request?.abort();
        this.root.replaceChildren();
      });
    });
  }

  private async play(url: string, signal: AbortSignal): Promise<void> {
    try {
      const response = await fetch(url, { signal });
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }
      const markup = await response.text();
      const svg = new DOMParser().parseFromString(
        markup,
        'image/svg+xml'
      ).documentElement;
      // A server may answer a missing file with the app's own index.html.
      if (svg.namespaceURI !== SVG_NAMESPACE || svg.localName !== 'svg') {
        throw new Error('Not an SVG image');
      }
      if (!signal.aborted) {
        // Its preserveAspectRatio then crops it the way `cover` crops the
        // still frame.
        svg.setAttribute('width', '100%');
        svg.setAttribute('height', '100%');
        this.root.replaceChildren(document.importNode(svg, true));
      }
    } catch (error) {
      if (!signal.aborted) {
        this.logger.debug(
          'AnimatedBackdrop',
          'Could not load the animated background; keeping the still one',
          error
        );
      }
    }
  }
}
