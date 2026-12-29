import { HttpErrorResponse } from '@angular/common/http';

/**
 * What the server itself says about a request that it refused, or undefined
 * when it gave no reason: it can't be reached, or something in between answered.
 */
export function serverReason(error: unknown): string | undefined {
  if (!(error instanceof HttpErrorResponse)) return undefined;
  const { error: reason } = (error.error ?? {}) as { error?: unknown };
  return typeof reason === 'string' ? reason : undefined;
}
