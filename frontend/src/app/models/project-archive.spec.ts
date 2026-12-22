import {
  ARCHIVE_VERSION,
  ProjectArchiveError,
  ProjectArchiveErrorType,
} from './project-archive';

describe('project-archive models', () => {
  describe('Constants', () => {
    it('should export ARCHIVE_VERSION', () => {
      expect(ARCHIVE_VERSION).toBe(1);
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
