/**
 * The rules for characters, places and the other entries of a world. On a web
 * page their fields stand side by side, on the twelve columns that a schema
 * gives them. An e-reader knows no such thing, and its page is narrow: there,
 * everything stands below each other.
 */
import {
  borderDeclarations,
  cssRule,
  type CssTarget,
  marginDeclarations,
  textDeclarations,
  titleDeclarations,
  turnedStart,
} from './css-style';
import { cssColor, cssNumber } from './css-values';
import { type ResolvedWorldbuildingEntryStyle } from './publish-style-resolver.service';

export function entryRules(
  style: ResolvedWorldbuildingEntryStyle,
  target: CssTarget
): string[] {
  return [
    ...sharedRules(style, target),
    ...(target.kind === 'web'
      ? webRules(style, target)
      : ebookRules(style, target)),
  ];
}

/** The look of the texts, and the distances between them. */
function sharedRules(
  style: ResolvedWorldbuildingEntryStyle,
  target: CssTarget
): string[] {
  const { sectionTitle, tabHeading, entryBox: box } = style;
  const { start, alignStart } = target;
  return [
    cssRule(
      '.ink-wb-section-title',
      titleDeclarations(sectionTitle, target),
      marginDeclarations(
        { marginTop: 24, marginBottom: 12 },
        target,
        sectionTitle
      )
    ),
    cssRule(
      '.ink-wb-entry',
      marginDeclarations(
        {
          marginTop: (cssNumber(box.marginTop) ?? 12) + 6,
          marginBottom: cssNumber(box.marginBottom) ?? 12,
        },
        target
      )
    ),
    cssRule('.ink-wb-entry-title', titleDeclarations(style.entryTitle, target)),
    '.ink-wb-tab { margin-top: 0.75em; }',
    cssRule(
      '.ink-wb-tab-heading',
      titleDeclarations(tabHeading, target),
      marginDeclarations({ marginTop: 12, marginBottom: 4 }, target, tabHeading)
    ),
    cssRule('.ink-wb-field-label', textDeclarations(style.fieldLabel, target)),
    cssRule('.ink-wb-field-value', textDeclarations(style.fieldValue, target)),
    // The lines that somebody has typed into a field.
    '.ink-wb-field-type-textarea .ink-wb-field-value { white-space: pre-line; }',
    '.ink-wb-field-type-textarea .ink-wb-field-value .ink-wb-long { white-space: normal; }',
    '.ink-wb-long p { margin: 0 0 0.45em; }',
    `.ink-wb-long ul { margin: 0.2em 0 0.45em; padding-${start}: 1.2em; }`,
    '.ink-wb-long li { margin: 0.15em 0; }',
    `.ink-wb-entry-description { font-style: italic; ${alignStart} }`,
    turnedStart(['.ink-wb-entry-description'], target),
    '.ink-wb-canvas { display: block; max-width: 100%; height: auto; margin: 0.5em auto; }',
  ];
}

/**
 * Entries have no box around them. The border of the style is a line under the
 * title, as in the PDF, which also tells one entry from the next.
 */
function titleLine(
  { entryBox, entryTitle }: ResolvedWorldbuildingEntryStyle,
  target: CssTarget
): string[] {
  const width = cssNumber(entryBox.borderWidth) ?? 0;
  if (width <= 0) return [];
  return borderDeclarations(
    'border-bottom',
    Math.max(0.75, width * 1.5),
    cssColor(entryTitle.color) ?? '#333333',
    target
  );
}

/** Pictures in an e-book leave room on the narrow page for the next field. */
function ebookRules(
  style: ResolvedWorldbuildingEntryStyle,
  target: CssTarget
): string[] {
  return [
    cssRule(
      '.ink-wb-entry-title',
      'margin: 0 0 0.4em; padding-bottom: 0.15em;',
      titleLine(style, target)
    ),
    '.ink-wb-entry-image { display: block; max-width: 60%; height: auto; margin: 0.75em auto; }',
    '.ink-wb-entry-description { margin: 0.25em 0 0.75em; }',
    '.ink-wb-fields { margin: 0; }',
    '.ink-wb-field { margin: 0 0 0.5em; }',
    '.ink-wb-field-value { margin: 0; }',
  ];
}

function webRules(
  style: ResolvedWorldbuildingEntryStyle,
  target: CssTarget
): string[] {
  const { entryBox: box } = style;
  const { end } = target;
  const line = titleLine(style, target);
  const points = (value: unknown, usual: number) =>
    `${cssNumber(value) ?? usual}pt`;
  return [
    // The name, the kind of entry, and an icon from the project.
    '.ink-wb-entry-title { margin: 0; }',
    '.ink-wb-entry-header { display: flex; align-items: baseline; gap: 0.5em; flex-wrap: wrap; }',
    ...(line.length > 0
      ? [
          cssRule(
            '.ink-wb-entry-header',
            line,
            'padding-bottom: 0.15em; margin-bottom: 0.6em;'
          ),
        ]
      : []),
    '.ink-wb-entry-schema { font-size: 0.75em; letter-spacing: 0.04em; text-transform: uppercase; color: #666; border: 1px solid #ccc; border-radius: 999px; padding: 0.1em 0.6em; }',
    `.ink-wb-icon { display: inline-block; width: 1.25em; height: 1.25em; vertical-align: -0.25em; margin-${end}: 0.35em; }`,
    '.ink-wb-icon svg { display: block; width: 100%; height: 100%; fill: currentColor; }',

    // The picture beside the description, or in the middle on its own.
    '.ink-wb-entry-intro { display: flex; align-items: center; gap: 1em; margin: 0.25em 0 0.75em; }',
    '.ink-wb-entry-image { flex: none; width: 34%; max-width: 280px; max-height: 420px; aspect-ratio: 1; object-fit: cover; border-radius: 4px; }',
    '.ink-wb-entry-intro .ink-wb-entry-description { flex: 1; }',
    '.ink-wb-entry-intro-image-only { justify-content: center; }',
    '.ink-wb-entry-intro-image-only .ink-wb-entry-image { width: 45%; }',
    '@media (max-width: 600px) { .ink-wb-entry-intro { flex-direction: column; align-items: flex-start; } .ink-wb-entry-intro .ink-wb-entry-image { width: 100%; max-width: none; } }',

    // An entry with a background of its own is a panel around its text. Over a
    // picture, a light veil keeps the text readable, as in the PDF.
    cssRule(
      '.ink-wb-layout-compact, .ink-wb-layout-appendix',
      'padding: 4pt 0;'
    ),
    '.ink-wb-layout-detail { padding: 16pt 0; }',
    '.ink-wb-layout-appendix { page-break-inside: avoid; }',
    `.ink-wb-has-bg { background: var(--ink-wb-bg); background-size: cover; background-position: center; padding: ${points(box.paddingTop, 8)} ${points(box.paddingLeft, 12)}; border-radius: ${points(box.borderRadius, 4)}; overflow: hidden; }`,
    '.ink-wb-has-bg-image { box-shadow: inset 0 0 0 100vmax rgba(255, 255, 255, 0.78); }',

    // The twelve columns of a schema's layout.
    '.ink-wb-fields { display: grid; grid-template-columns: repeat(12, minmax(0, 1fr)); gap: 0.5em 1.25em; margin: 0; }',
    '.ink-wb-field { grid-column-end: span 12; min-width: 0; }',
    '.ink-wb-field-value { margin: 0.15em 0 0; overflow-wrap: anywhere; }',
    ...Array.from(
      { length: 12 },
      (_, i) => `.ink-wb-span-${i + 1} { grid-column-end: span ${i + 1}; }`
    ),
    // A field that begins a new row, to keep a run of fields together.
    '.ink-wb-row-start { grid-column-start: 1; }',
    '@media (max-width: 600px) { .ink-wb-field { grid-column: span 12 !important; } }',
  ];
}
