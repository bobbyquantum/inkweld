import {
  BackmatterType,
  ChapterNumbering,
  createDefaultPublishPlan,
  createQuickExportPlan,
  defaultAuthorName,
  FrontmatterType,
  PublishFormat,
  PublishPlanItemType,
  SeparatorStyle,
} from './publish-plan';

describe('publish-plan models', () => {
  describe('PublishFormat enum', () => {
    it('should have all formats', () => {
      expect(PublishFormat).toEqual({
        EPUB: 'EPUB',
        PDF_SIMPLE: 'PDF_SIMPLE',
        MARKDOWN: 'MARKDOWN',
        HTML: 'HTML',
        HTML_SITE: 'HTML_SITE',
        VISUAL_NOVEL: 'VISUAL_NOVEL',
      });
    });
  });

  describe('PublishPlanItemType enum', () => {
    it('should have all item types', () => {
      expect(PublishPlanItemType.Element).toBe('element');
      expect(PublishPlanItemType.Separator).toBe('separator');
      expect(PublishPlanItemType.TableOfContents).toBe('toc');
      expect(PublishPlanItemType.Frontmatter).toBe('frontmatter');
      expect(PublishPlanItemType.Backmatter).toBe('backmatter');
      expect(PublishPlanItemType.Worldbuilding).toBe('worldbuilding');
    });
  });

  describe('SeparatorStyle enum', () => {
    it('should have all separator styles', () => {
      expect(SeparatorStyle.PageBreak).toBe('page-break');
      expect(SeparatorStyle.SceneBreak).toBe('scene-break');
      expect(SeparatorStyle.ChapterBreak).toBe('chapter-break');
    });
  });

  describe('FrontmatterType enum', () => {
    it('should have all frontmatter types', () => {
      expect(FrontmatterType.TitlePage).toBe('title-page');
      expect(FrontmatterType.Copyright).toBe('copyright');
      expect(FrontmatterType.Dedication).toBe('dedication');
      expect(FrontmatterType.Epigraph).toBe('epigraph');
      expect(FrontmatterType.Custom).toBe('custom');
    });
  });

  describe('BackmatterType enum', () => {
    it('should have all backmatter types', () => {
      expect(BackmatterType.Glossary).toBe('glossary');
      expect(BackmatterType.Index).toBe('index');
      expect(BackmatterType.AboutAuthor).toBe('about-author');
      expect(BackmatterType.Acknowledgments).toBe('acknowledgments');
      expect(BackmatterType.Custom).toBe('custom');
    });
  });

  describe('ChapterNumbering enum', () => {
    it('should have all numbering styles', () => {
      expect(ChapterNumbering.None).toBe('none');
      expect(ChapterNumbering.Numeric).toBe('numeric');
      expect(ChapterNumbering.Roman).toBe('roman');
      expect(ChapterNumbering.Written).toBe('written');
    });
  });

  describe('defaultAuthorName', () => {
    it('prefers the display name', () => {
      expect(
        defaultAuthorName({ name: 'Test Novelist', username: 'novelist' }, 'x')
      ).toBe('Test Novelist');
    });

    it('falls back to the username, then the fallback', () => {
      expect(defaultAuthorName({ name: ' ', username: 'novelist' }, 'x')).toBe(
        'novelist'
      );
      expect(defaultAuthorName(null, 'x')).toBe('x');
    });
  });

  describe('createDefaultPublishPlan', () => {
    it('starts an EPUB plan from the e-book preset, not a print one', () => {
      const plan = createDefaultPublishPlan('My Novel', 'John Doe');

      expect(plan.format).toBe(PublishFormat.EPUB);
      expect(plan.styles?.preset).toBe('ebook');
    });

    it('should create a plan with the provided title and author', () => {
      const plan = createDefaultPublishPlan('My Novel', 'John Doe');

      expect(plan.metadata.title).toBe('My Novel');
      expect(plan.metadata.author).toBe('John Doe');
    });

    it('should have an empty items array', () => {
      const plan = createDefaultPublishPlan('Title', 'Author');

      expect(plan.items).toEqual([]);
    });

    it('should generate a unique id', () => {
      const plan1 = createDefaultPublishPlan('Title', 'Author');
      const plan2 = createDefaultPublishPlan('Title', 'Author');

      expect(plan1.id).not.toBe(plan2.id);
    });

    it('should set createdAt and updatedAt timestamps', () => {
      const plan = createDefaultPublishPlan('Title', 'Author');

      expect(plan.createdAt).toBeDefined();
      expect(plan.updatedAt).toBeDefined();
      expect(new Date(plan.createdAt).getTime()).not.toBeNaN();
      expect(new Date(plan.updatedAt).getTime()).not.toBeNaN();
    });
  });

  describe('createQuickExportPlan', () => {
    it('should include a title page as first item', () => {
      const plan = createQuickExportPlan('Title', 'Author', []);

      expect(plan.items.length).toBeGreaterThanOrEqual(2);
      expect(plan.items[0].type).toBe(PublishPlanItemType.Frontmatter);
    });

    it('should include a table of contents', () => {
      const plan = createQuickExportPlan('Title', 'Author', []);

      const tocItem = plan.items.find(
        item => item.type === PublishPlanItemType.TableOfContents
      );
      expect(tocItem).toBeDefined();
    });

    it('should include all provided element IDs as chapters', () => {
      const elementIds = ['doc-1', 'doc-2', 'doc-3'];
      const plan = createQuickExportPlan('Title', 'Author', elementIds);

      const elementItems = plan.items.filter(
        item => item.type === PublishPlanItemType.Element
      );
      expect(elementItems).toHaveLength(3);
    });

    it('should mark elements as chapters', () => {
      const plan = createQuickExportPlan('Title', 'Author', ['doc-1']);

      const elementItem = plan.items.find(
        item => item.type === PublishPlanItemType.Element
      );
      expect((elementItem as any).isChapter).toBe(true);
    });

    it('should not include children for elements', () => {
      const plan = createQuickExportPlan('Title', 'Author', ['doc-1']);

      const elementItem = plan.items.find(
        item => item.type === PublishPlanItemType.Element
      );
      expect((elementItem as any).includeChildren).toBe(false);
    });
  });
});
