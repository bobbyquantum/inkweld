import { ElementType } from '../../api-client';
import {
  ARCHIVE_VERSION,
  archiveVersionFor,
  ProjectArchiveError,
  ProjectArchiveErrorType,
} from './project-archive';

describe('project-archive models', () => {
  describe('archiveVersionFor', () => {
    const versionWith = (
      prose?: Record<string, string>,
      metadata: Record<string, string> = {}
    ) =>
      archiveVersionFor({
        elements: [
          {
            id: 'mira',
            name: 'Mira',
            type: ElementType.Worldbuilding,
            order: 0,
            level: 0,
            parentId: null,
            metadata,
          },
        ],
        worldbuilding: [
          { elementId: 'mira', schemaId: 'character-v1', data: {}, prose },
        ],
      });

    it('lets older versions import what they can hold', () => {
      expect(versionWith()).toBe(1);
      expect(versionWith(undefined, { canvasConfig: '{}' })).toBe(1);
    });

    it('keeps older versions from dropping the contents of tabs', () => {
      expect(versionWith({ story: '<paragraph/>' })).toBe(ARCHIVE_VERSION);
      expect(versionWith(undefined, { 'canvasConfig#map': '{}' })).toBe(
        ARCHIVE_VERSION
      );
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
