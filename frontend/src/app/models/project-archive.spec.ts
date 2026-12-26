import { ElementType } from '../../api-client';
import {
  type ArchiveElement,
  archiveVersionFor,
  ProjectArchiveError,
  ProjectArchiveErrorType,
} from './project-archive';

describe('project-archive models', () => {
  describe('archiveVersionFor', () => {
    const element: ArchiveElement = {
      id: 'mira',
      name: 'Mira',
      type: ElementType.Worldbuilding,
      order: 0,
      level: 0,
      parentId: null,
      metadata: {},
    };
    const versionWith = ({
      metadata = {},
      type = ElementType.Worldbuilding,
      prose,
      content = [],
    }: {
      metadata?: Record<string, string>;
      type?: ElementType;
      prose?: Record<string, string>;
      content?: unknown;
    } = {}) =>
      archiveVersionFor({
        elements: [{ ...element, type, metadata }],
        documents: [{ elementId: 'chapter-1', content }],
        worldbuilding: [
          { elementId: 'mira', schemaId: 'character-v1', data: {}, prose },
        ],
      });

    it('lets older versions import what they can hold', () => {
      expect(versionWith()).toBe(1);
      expect(versionWith({ metadata: { canvasConfig: '{}' } })).toBe(1);
      expect(
        versionWith({
          content: [
            {
              type: 'paragraph',
              content: [{ type: 'text', text: 'Her choice, a passage.' }],
            },
          ],
        })
      ).toBe(1);
    });

    it('keeps older versions from dropping the contents of tabs', () => {
      const prose = { story: '<paragraph>&lt;choice&gt;</paragraph>' };
      expect(versionWith({ prose })).toBe(2);
      expect(versionWith({ metadata: { 'canvasConfig#map': '{}' } })).toBe(2);
    });

    it('keeps older versions from dropping a visual novel', () => {
      expect(versionWith({ type: ElementType.VisualNovel })).toBe(3);
      for (const [type, xml] of [
        ['choice', '<choice target="end">Goodbye.</choice>'],
        ['passage', '<passage>The end</passage>'],
        ['story_step', '<story_step/>'],
      ]) {
        expect(versionWith({ content: [{ type }] })).toBe(3);
        expect(versionWith({ prose: { story: xml } })).toBe(3);
      }
    });
  });

  describe('ProjectArchiveError', () => {
    it('should create error with type and message', () => {
      const error = new ProjectArchiveError(
        ProjectArchiveErrorType.InvalidFormat,
        'Invalid JSON format'
      );

      expect(error.type).toBe(ProjectArchiveErrorType.InvalidFormat);
      expect(error.message).toBe('Invalid JSON format');
      expect(error.name).toBe('ProjectArchiveError');
    });

    it('should create error with details', () => {
      const details = { field: 'elements', reason: 'missing required field' };
      const error = new ProjectArchiveError(
        ProjectArchiveErrorType.ValidationFailed,
        'Validation failed',
        details
      );

      expect(error.details).toEqual(details);
    });
  });
});
