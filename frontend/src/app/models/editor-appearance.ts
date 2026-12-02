/**
 * How the writing in the document editor looks: the user's own reading and
 * writing preferences (font, size, spacing, column width). They style only the
 * editor (the document tab and zen mode) through CSS custom properties, never
 * published output, which has its own styles (`publish-style.ts`).
 */

/** Font choices. Every one is a system stack or a font bundled with the app. */
export const EDITOR_FONTS = [
  'default',
  'serif',
  'book',
  'sans',
  'mono',
  'typewriter',
] as const;
export type EditorFont = (typeof EDITOR_FONTS)[number];

/** Text column widths, narrowest first. */
export const EDITOR_COLUMN_WIDTHS = [
  'narrow',
  'medium',
  'wide',
  'full',
] as const;
export type EditorColumnWidth = (typeof EDITOR_COLUMN_WIDTHS)[number];

/** Space between paragraphs. */
export const EDITOR_PARAGRAPH_SPACINGS = ['none', 'normal', 'relaxed'] as const;
export type EditorParagraphSpacing = (typeof EDITOR_PARAGRAPH_SPACINGS)[number];

export interface EditorAppearance {
  font: EditorFont;
  /** Body text size in CSS pixels. */
  fontSize: number;
  /** Unitless line height. */
  lineHeight: number;
  columnWidth: EditorColumnWidth;
  paragraphSpacing: EditorParagraphSpacing;
  /** Indent the first line of each paragraph that follows another. */
  firstLineIndent: boolean;
}

export const EDITOR_FONT_SIZE_MIN = 12;
export const EDITOR_FONT_SIZE_MAX = 28;
export const EDITOR_LINE_HEIGHT_MIN = 1.2;
export const EDITOR_LINE_HEIGHT_MAX = 2.4;

/**
 * The defaults reproduce the editor as it looked before these settings
 * existed: the app's font at 16px, line height 1.5, the full width of the
 * pane and ngx-editor's 10px (0.625em at 16px) between paragraphs.
 */
export const DEFAULT_EDITOR_APPEARANCE: Readonly<EditorAppearance> = {
  font: 'default',
  fontSize: 16,
  lineHeight: 1.5,
  columnWidth: 'full',
  paragraphSpacing: 'normal',
  firstLineIndent: false,
};

/**
 * CSS font stacks. The named fonts are bundled (`themes/_bundled-fonts.scss`)
 * so they work offline and under the CSP; the rest of each stack is a fallback
 * for a font that has not loaded yet.
 */
export const EDITOR_FONT_STACKS: Readonly<Record<EditorFont, string>> = {
  default: "Roboto, 'Helvetica Neue', sans-serif",
  serif: "'Source Serif 4', Georgia, 'Times New Roman', serif",
  book: "'EB Garamond', Garamond, Georgia, serif",
  sans: "'Source Sans 3', 'Segoe UI', Arial, sans-serif",
  mono: "'Source Code Pro', Menlo, Consolas, monospace",
  typewriter: "'Courier Prime', 'Courier New', Courier, monospace",
};

/** The text column's maximum width; `ch` follows the chosen font. */
export const EDITOR_COLUMN_WIDTH_VALUES: Readonly<
  Record<EditorColumnWidth, string>
> = {
  narrow: '60ch',
  medium: '72ch',
  wide: '90ch',
  full: '100%',
};

export const EDITOR_PARAGRAPH_SPACING_VALUES: Readonly<
  Record<EditorParagraphSpacing, string>
> = {
  none: '0',
  normal: '0.625em',
  relaxed: '1.25em',
};

const FIRST_LINE_INDENT = '2em';

function isOneOf<T extends string>(
  options: readonly T[],
  value: unknown
): value is T {
  return (
    typeof value === 'string' && (options as readonly string[]).includes(value)
  );
}

function clampNumber(
  value: unknown,
  min: number,
  max: number,
  fallback: number
): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, value));
}

/**
 * Read a stored appearance, keeping each valid field and replacing a missing,
 * unknown or out-of-range one with its default. A value saved by an older or
 * newer build therefore never breaks the editor.
 */
export function normalizeEditorAppearance(value: unknown): EditorAppearance {
  const stored =
    typeof value === 'object' && value !== null
      ? (value as Record<string, unknown>)
      : {};
  const defaults = DEFAULT_EDITOR_APPEARANCE;
  return {
    font: isOneOf(EDITOR_FONTS, stored['font'])
      ? stored['font']
      : defaults.font,
    fontSize: Math.round(
      clampNumber(
        stored['fontSize'],
        EDITOR_FONT_SIZE_MIN,
        EDITOR_FONT_SIZE_MAX,
        defaults.fontSize
      )
    ),
    // One decimal place, as the slider offers.
    lineHeight:
      Math.round(
        clampNumber(
          stored['lineHeight'],
          EDITOR_LINE_HEIGHT_MIN,
          EDITOR_LINE_HEIGHT_MAX,
          defaults.lineHeight
        ) * 10
      ) / 10,
    columnWidth: isOneOf(EDITOR_COLUMN_WIDTHS, stored['columnWidth'])
      ? stored['columnWidth']
      : defaults.columnWidth,
    paragraphSpacing: isOneOf(
      EDITOR_PARAGRAPH_SPACINGS,
      stored['paragraphSpacing']
    )
      ? stored['paragraphSpacing']
      : defaults.paragraphSpacing,
    firstLineIndent:
      typeof stored['firstLineIndent'] === 'boolean'
        ? stored['firstLineIndent']
        : defaults.firstLineIndent,
  };
}

/** Whether `appearance` is the default look. */
export function isDefaultEditorAppearance(
  appearance: EditorAppearance
): boolean {
  const defaults = DEFAULT_EDITOR_APPEARANCE;
  return (
    appearance.font === defaults.font &&
    appearance.fontSize === defaults.fontSize &&
    appearance.lineHeight === defaults.lineHeight &&
    appearance.columnWidth === defaults.columnWidth &&
    appearance.paragraphSpacing === defaults.paragraphSpacing &&
    appearance.firstLineIndent === defaults.firstLineIndent
  );
}

/**
 * The CSS custom properties for `appearance`, set on the editor's host (and
 * the settings preview), where the editor's stylesheet reads them.
 */
export function editorAppearanceStyles(
  appearance: EditorAppearance
): Record<string, string> {
  return {
    '--editor-font-family': EDITOR_FONT_STACKS[appearance.font],
    '--editor-font-size': `${appearance.fontSize}px`,
    '--editor-line-height': String(appearance.lineHeight),
    '--editor-column-width': EDITOR_COLUMN_WIDTH_VALUES[appearance.columnWidth],
    '--editor-paragraph-spacing':
      EDITOR_PARAGRAPH_SPACING_VALUES[appearance.paragraphSpacing],
    '--editor-first-line-indent': appearance.firstLineIndent
      ? FIRST_LINE_INDENT
      : '0',
  };
}
