/**
 * Built-in background presets a user can choose for the post-auth surfaces.
 *
 * They are drawn, not photographed. That is deliberate: a handful of
 * full-screen photos would add megabytes of binary assets to the repo (the one
 * bundled image is already 3MB), while a gradient costs nothing and an animated
 * SVG scene is at most 50KB, sharp on any screen.
 *
 * A scene's `image` is a still frame of the same file, which every place that
 * paints a preset can use as it is. `AnimatedBackdropComponent` plays the
 * moving version over it on full pages.
 *
 * The ids are mirrored in the backend (`BACKGROUND_PRESET_IDS` in
 * `backend/src/services/appearance.service.ts`) so a stored preference can be
 * validated server-side. Keep the two lists in step.
 */
export interface BackgroundPreset {
  id: string;
  /** i18n key for the human-readable name. */
  labelKey: string;
  /**
   * CSS `background-image` value. `none` means "no image" — the surface falls
   * back to {@link BackgroundPreset.color}.
   */
  image: string;
  /** CSS colour painted behind the image. */
  color: string;
  /** Relative URL of the SVG to play over the image, for an animated preset. */
  scene?: string;
}

/**
 * An animated preset, drawn in `public/assets/backgrounds/<id>.svg`. `#still`
 * makes the file hold its first frame.
 */
function animatedPreset(id: string, color: string): BackgroundPreset {
  const scene = `assets/backgrounds/${id}.svg`;
  return {
    id,
    labelKey: `settings.background.presets.${id}`,
    image: `url('${scene}#still')`,
    color,
    scene,
  };
}

export const BACKGROUND_PRESETS: readonly BackgroundPreset[] = [
  {
    id: 'bundled',
    labelKey: 'settings.background.presets.bundled',
    image: "url('home_background.png')",
    color: 'transparent',
  },
  animatedPreset('foundry', '#5c1d1c'),
  animatedPreset('lighthouse', '#13244c'),
  animatedPreset('orrery', '#143541'),
  animatedPreset('highlands', '#c3c9c4'),
  animatedPreset('ink', '#1b1646'),
  {
    id: 'midnight',
    labelKey: 'settings.background.presets.midnight',
    image: 'linear-gradient(160deg, #0b1021 0%, #1b2a4a 55%, #24405f 100%)',
    color: '#0b1021',
  },
  {
    id: 'dusk',
    labelKey: 'settings.background.presets.dusk',
    image: 'linear-gradient(160deg, #2b1b3d 0%, #6b3f5e 50%, #c97b6a 100%)',
    color: '#2b1b3d',
  },
  {
    id: 'forest',
    labelKey: 'settings.background.presets.forest',
    image: 'linear-gradient(160deg, #0f2018 0%, #1f4534 55%, #3c6b4a 100%)',
    color: '#0f2018',
  },
  {
    id: 'parchment',
    labelKey: 'settings.background.presets.parchment',
    image: 'linear-gradient(160deg, #f4ecd8 0%, #e6d5b8 55%, #cdb894 100%)',
    color: '#f4ecd8',
  },
  {
    id: 'slate',
    labelKey: 'settings.background.presets.slate',
    image: 'linear-gradient(160deg, #1c1f24 0%, #2f353d 55%, #454d57 100%)',
    color: '#1c1f24',
  },
  {
    id: 'none',
    // No image at all — the theme's own surface colour shows through, which is
    // the closest thing to "plain" and the cheapest to render.
    labelKey: 'settings.background.presets.none',
    image: 'none',
    color: 'var(--mat-app-background-color)',
  },
];

export function findBackgroundPreset(id: string): BackgroundPreset | undefined {
  return BACKGROUND_PRESETS.find(preset => preset.id === id);
}

/** The scene to play over a CSS `background-image` value, if it has one. */
export function sceneForImage(image: string): string | null {
  return BACKGROUND_PRESETS.find(p => p.image === image)?.scene ?? null;
}
