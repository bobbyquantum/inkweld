import { HttpErrorResponse } from '@angular/common/http';

import { serverReason } from './server-reason';

describe('serverReason', () => {
  it("gives the server's own words", () => {
    const error = { error: 'The server answered 404 Not Found.' };

    expect(serverReason(new HttpErrorResponse({ status: 502, error }))).toBe(
      'The server answered 404 Not Found.'
    );
  });

  it.each([
    ['nobody answered', new HttpErrorResponse({ status: 0, error: null })],
    [
      'a proxy answered',
      new HttpErrorResponse({ status: 502, error: '<h1>Bad Gateway</h1>' }),
    ],
    [
      'the answer has another form',
      new HttpErrorResponse({ status: 400, error: { error: { code: 1 } } }),
    ],
    ['it is no answer', new Error('Offline')],
  ])('gives nothing when %s', (_, error) => {
    expect(serverReason(error)).toBeUndefined();
  });
});
