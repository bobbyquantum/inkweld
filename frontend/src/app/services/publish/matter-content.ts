import type { TranslocoService } from '@jsverse/transloco';

import {
  type BackmatterItem,
  BackmatterType,
  type FrontmatterItem,
  FrontmatterType,
  type PublishMetadata,
  PublishPlanItemType,
} from '../../models/publish-plan';

/** What a front or back matter page prints, the same in every format. */
export interface MatterContent {
  /** Name of the page in contents lists and navigation. */
  title: string;
  /** Heading printed on the page, or null when it has none. */
  heading: string | null;
  /** Plain text; blank lines separate paragraphs. */
  text: string;
}

type MatterItem = FrontmatterItem | BackmatterItem;

/** Pages built from the plan's metadata rather than from typed text. */
export function isGeneratedMatter(
  contentType: FrontmatterType | BackmatterType
): boolean {
  return (
    contentType === FrontmatterType.TitlePage ||
    contentType === FrontmatterType.Copyright
  );
}

/** Heading of each kind of page when the plan item has no title of its own. */
const DEFAULT_TITLES: Readonly<Partial<Record<string, string>>> = {
  [FrontmatterType.Dedication]: 'Dedication',
  [FrontmatterType.Epigraph]: 'Epigraph',
  [BackmatterType.AboutAuthor]: 'About the Author',
  [BackmatterType.Acknowledgments]: 'Acknowledgments',
  [BackmatterType.Glossary]: 'Glossary',
  [BackmatterType.Index]: 'Index',
};

/** Heading a kind of page gets by default; undefined for custom pages. */
export function defaultMatterTitle(
  contentType: FrontmatterType | BackmatterType
): string | undefined {
  return DEFAULT_TITLES[contentType];
}

/**
 * Resolve the title and text of a front or back matter item.
 *
 * Returns null when there is nothing to print, so no format produces a blank
 * page or a bare heading. A custom page with only a title is kept: it works
 * as a divider. "About the author" falls back to the author's name.
 */
export function matterContent(
  item: MatterItem,
  metadata: PublishMetadata
): MatterContent | null {
  const customTitle = item.customTitle?.trim() ?? '';
  let text = item.customContent?.trim() ?? '';
  if (!text && item.contentType === BackmatterType.AboutAuthor) {
    text = metadata.author.trim();
  }
  // Both `Custom` members share the value 'custom'.
  const isCustom = item.contentType === FrontmatterType.Custom;
  if (!text && !(isCustom && customTitle)) return null;

  const title =
    customTitle ||
    DEFAULT_TITLES[item.contentType] ||
    (item.type === PublishPlanItemType.Frontmatter
      ? 'Front Matter'
      : 'Back Matter');
  // A dedication or epigraph stands alone on its page, and an untitled custom
  // page prints just its text; the others open with their heading.
  const plain =
    isCustom ||
    item.contentType === FrontmatterType.Dedication ||
    item.contentType === FrontmatterType.Epigraph;
  return { title, heading: plain ? customTitle || null : title, text };
}

/** The lines of the copyright page, each of them a line in every format. */
export function copyrightLines(metadata: PublishMetadata): string[] {
  const year = new Date().getFullYear();
  return [
    metadata.copyright || `Copyright © ${year} ${metadata.author}`,
    'All rights reserved.',
    ...(metadata.publisher ? [`Published by ${metadata.publisher}`] : []),
    ...(metadata.isbn ? [`ISBN: ${metadata.isbn}`] : []),
  ];
}

/** Warning shown after publishing when an empty item was left out. */
export function emptyMatterWarning(
  item: MatterItem,
  transloco: TranslocoService
): string {
  const name =
    item.customTitle?.trim() || DEFAULT_TITLES[item.contentType] || 'Custom';
  return transloco.translate('publish.complete.emptyMatter', { name });
}
