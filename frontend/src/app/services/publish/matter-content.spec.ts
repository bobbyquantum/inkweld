import { TestBed } from '@angular/core/testing';
import { TranslocoService } from '@jsverse/transloco';
import { describe, expect, it } from 'vitest';

import { translocoTestProvider } from '../../../testing/transloco-test-provider';
import {
  type BackmatterItem,
  BackmatterType,
  type FrontmatterItem,
  FrontmatterType,
  PublishPlanItemType,
} from '../../models/publish-plan';
import {
  copyrightLines,
  emptyMatterWarning,
  matterContent,
} from './matter-content';

const metadata = { title: 'Book', author: 'Ann Author', language: 'en' };

function front(
  contentType: FrontmatterType,
  fields: Partial<FrontmatterItem> = {}
): FrontmatterItem {
  return {
    id: 'front',
    type: PublishPlanItemType.Frontmatter,
    contentType,
    ...fields,
  };
}

function back(
  contentType: BackmatterType,
  fields: Partial<BackmatterItem> = {}
): BackmatterItem {
  return {
    id: 'back',
    type: PublishPlanItemType.Backmatter,
    contentType,
    ...fields,
  };
}

describe('matterContent', () => {
  it.each([
    front(FrontmatterType.Dedication),
    front(FrontmatterType.Epigraph, { customContent: '  \n ' }),
    front(FrontmatterType.Custom),
    back(BackmatterType.Glossary),
    back(BackmatterType.Index, { customTitle: 'Names' }),
  ])('prints nothing for a $contentType page without text', item => {
    expect(matterContent(item, metadata)).toBeNull();
  });

  it('opens back matter with its heading, or the one typed for it', () => {
    const text = 'Thanks.';
    expect(
      matterContent(
        back(BackmatterType.Acknowledgments, { customContent: text }),
        metadata
      )
    ).toEqual({ title: 'Acknowledgments', heading: 'Acknowledgments', text });
    expect(
      matterContent(
        back(BackmatterType.Acknowledgments, {
          customContent: text,
          customTitle: ' With thanks ',
        }),
        metadata
      )
    ).toEqual({ title: 'With thanks', heading: 'With thanks', text });
  });

  it('prints a dedication without a heading unless it has a title', () => {
    const item = front(FrontmatterType.Dedication, { customContent: 'For M.' });
    expect(matterContent(item, metadata)?.heading).toBeNull();
    expect(
      matterContent({ ...item, customTitle: 'To Mia' }, metadata)?.heading
    ).toBe('To Mia');
  });

  it('keeps a custom page that has only a title', () => {
    expect(
      matterContent(
        front(FrontmatterType.Custom, { customTitle: 'Part One' }),
        metadata
      )
    ).toEqual({ title: 'Part One', heading: 'Part One', text: '' });
  });

  it('falls back to the author name for "About the Author"', () => {
    const item = back(BackmatterType.AboutAuthor);
    expect(matterContent(item, metadata)?.text).toBe('Ann Author');
    expect(matterContent(item, { ...metadata, author: '' })).toBeNull();
  });
});

describe('copyrightLines', () => {
  it('says who holds the rights, also in a plan that does not', () => {
    const year = new Date().getFullYear();

    expect(copyrightLines(metadata)).toEqual([
      `Copyright © ${year} Ann Author`,
      'All rights reserved.',
    ]);
  });

  it('adds what the plan says about the publisher', () => {
    expect(
      copyrightLines({
        ...metadata,
        copyright: '© 2020 The Inn Ltd.',
        publisher: 'The Sea Press',
        isbn: '978-3',
      })
    ).toEqual([
      '© 2020 The Inn Ltd.',
      'All rights reserved.',
      'Published by The Sea Press',
      'ISBN: 978-3',
    ]);
  });
});

describe('emptyMatterWarning', () => {
  it('names the page that was left out', () => {
    TestBed.configureTestingModule({ imports: [translocoTestProvider()] });
    const transloco = TestBed.inject(TranslocoService);
    expect(emptyMatterWarning(back(BackmatterType.Glossary), transloco)).toBe(
      '“Glossary” has no text, so it was left out'
    );
  });
});
