import { describe, it, expect } from 'bun:test';
import {
  UnauthorizedError,
  ForbiddenError,
  NotFoundError,
  BadRequestError,
  InternalError,
} from '../src/errors';

describe('Error classes', () => {
  it.each([
    [UnauthorizedError, 'UnauthorizedError', 'Unauthorized'],
    [ForbiddenError, 'ForbiddenError', 'Access denied'],
    [NotFoundError, 'NotFoundError', 'Resource not found'],
    [BadRequestError, 'BadRequestError', 'Bad request'],
    [InternalError, 'InternalError', 'Internal server error'],
  ])('%p has its name, default message and custom message', (ErrorClass, name, message) => {
    expect(new ErrorClass()).toMatchObject({ name, message });
    expect(new ErrorClass('Custom')).toMatchObject({ name, message: 'Custom' });
  });
});
