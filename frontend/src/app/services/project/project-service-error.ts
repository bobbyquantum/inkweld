import { HttpErrorResponse } from '@angular/common/http';

/** Why a project could not be read, saved, created or deleted. */
export class ProjectServiceError extends Error {
  constructor(
    public code:
      | 'NETWORK_ERROR'
      | 'SESSION_EXPIRED'
      | 'SERVER_ERROR'
      | 'PROJECT_NOT_FOUND'
      | 'PROJECT_RENAMED'
      | 'QUOTA_EXCEEDED'
      | 'SLUG_TAKEN',
    message: string,
    public readonly canUseCache: boolean = false
  ) {
    super(message);
    this.name = 'ProjectServiceError';
  }
}

/** The author already has a project at the address of a new one. */
export function slugTakenError(): ProjectServiceError {
  return new ProjectServiceError(
    'SLUG_TAKEN',
    'A project with this slug already exists'
  );
}

/** Whether a new project was refused because its address is taken. */
export function isSlugTaken(error: unknown): boolean {
  if (error instanceof ProjectServiceError) return error.code === 'SLUG_TAKEN';
  if (!(error instanceof HttpErrorResponse)) return false;
  const body = error.error as { code?: unknown } | null | undefined;
  return error.status === 400 && body?.code === 'SLUG_TAKEN';
}
