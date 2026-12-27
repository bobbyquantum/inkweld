/**
 * Built-in background presets a user can choose for the post-auth surfaces.
 *
 * They are drawn, not photographed. That is deliberate: a handful of
 * full-screen photos would add megabytes of binary assets to the repo (the old
 * default image is already 3MB), while a gradient costs nothing and an animated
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
  /**
   * The {@link BackgroundPreset.image} for screens that match
   * {@link TALL_SCREEN}, when the preset has one.
   */
  tallImage?: string;
  /** What to play over the image, for an animated preset. */
  scene?: BackgroundScene;
}

/**
 * The two SVG files of an animated preset, as relative URLs. A phone would show
 * only the middle third of the wide one, so it gets its own drawing.
 */
export interface BackgroundScene {
  wide: string;
  tall: string;
}

/**
 * The screens that get a scene's tall drawing. The `surface` mixin in
 * `themes/_app-background.scss` has the same query for the still frame.
 */
export const TALL_SCREEN = '(max-aspect-ratio: 4/5)';

/**
 * An animated preset, drawn in `public/assets/backgrounds/<id>.svg` and
 * `<id>-tall.svg`. `#still` makes a file hold its first frame.
 */
function animatedPreset(id: string, color: string): BackgroundPreset {
  const scene = {
    wide: `assets/backgrounds/${id}.svg`,
    tall: `assets/backgrounds/${id}-tall.svg`,
  };
  return {
    id,
    labelKey: `settings.background.presets.${id}`,
    image: `url('${scene.wide}#still')`,
    tallImage: `url('${scene.tall}#still')`,
    color,
    scene,
  };
}

/**
 * What shows when neither the admin nor the user has chosen a background.
 * `theme.scss` has the same images and colour, for before any script runs.
 */
export const DEFAULT_BACKGROUND = animatedPreset('highlands', '#c3c9c4');

export const BACKGROUND_PRESETS: readonly BackgroundPreset[] = [
  DEFAULT_BACKGROUND,
  animatedPreset('foundry', '#5c1d1c'),
  animatedPreset('orrery', '#143541'),
  animatedPreset('ink', '#1b1646'),
  {
    // The default before Highlands. Its id is stored in user preferences.
    id: 'bundled',
    labelKey: 'settings.background.presets.bundled',
    image: "url('home_background.png')",
    color: 'transparent',
  },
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

/** The preset that paints a CSS `background-image` value, if one does. */
export function findPresetByImage(image: string): BackgroundPreset | undefined {
  return BACKGROUND_PRESETS.find(preset => preset.image === image);
}
