import { HttpErrorResponse } from '@angular/common/http';
import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MatSnackBar } from '@angular/material/snack-bar';
import { extendedSchema as schema } from '@components/element-ref/extended-schema';
import { type AutoReviewMarkAttrs } from '@inkweld/prosemirror/schema';
import { AutoReviewApiService } from '@services/lint/auto-review.service';
import { EditorState } from 'prosemirror-state';
import { EditorView } from 'prosemirror-view';
import { Subject } from 'rxjs';
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  type Mock,
  vi,
} from 'vitest';

import { translocoTestProvider } from '../../../testing/transloco-test-provider';
import { AutoReviewPopoverService } from './auto-review-popover.service';

const DOCUMENT = { username: 'ann', slug: 'novel', docId: 'chapter-1' };

const attrs: AutoReviewMarkAttrs = {
  id: 's1',
  message: 'Contraction requires an apostrophe.',
  suggestion: "He doesn't",
  category: 'grammar',
  severity: 'error',
  original: 'He dont',
};
const REVIEWED = 'He dont knock.';

describe('AutoReviewPopoverService', () => {
  let service: AutoReviewPopoverService;
  let view: EditorView;
  let api: {
    acceptSuggestion: Mock<() => Promise<boolean>>;
    rejectSuggestion: Mock<() => Promise<boolean>>;
  };
  let open: Mock;
  let dismiss: Mock;
  let undo: Subject<void>;

  const mark = schema.marks['auto_review'].create(attrs);
  const length = 'He dont'.length;

  beforeEach(() => {
    view = new EditorView(null, {
      state: EditorState.create({
        doc: schema.node('doc', null, [
          schema.node('paragraph', null, [
            schema.text('He dont', [mark]),
            schema.text(' knock.'),
          ]),
        ]),
      }),
    });
    // What the server does reaches the text as a change from outside
    api = {
      acceptSuggestion: vi.fn(() => {
        view.dispatch(
          view.state.tr.replaceWith(1, 1 + length, schema.text("He doesn't"))
        );
        return Promise.resolve(true);
      }),
      rejectSuggestion: vi.fn(() => {
        view.dispatch(view.state.tr.removeMark(1, 1 + length, mark));
        return Promise.resolve(true);
      }),
    };
    dismiss = vi.fn();
    open = vi.fn(() => {
      const clicks = new Subject<void>();
      undo = clicks;
      return { onAction: () => clicks.asObservable(), dismiss };
    });

    TestBed.configureTestingModule({
      imports: [translocoTestProvider()],
      providers: [
        provideZonelessChangeDetection(),
        { provide: AutoReviewApiService, useValue: api },
        { provide: MatSnackBar, useValue: { open } },
      ],
    });
    service = TestBed.inject(AutoReviewPopoverService);
  });

  afterEach(() => view.destroy());

  const resolve = (action: 'accept' | 'reject') =>
    service.resolve(action, attrs, DOCUMENT, view);

  it('accepts a suggestion and puts the text back on Undo', async () => {
    const before = view.state.doc;

    expect(await resolve('accept')).toBe(true);

    expect(api.acceptSuggestion).toHaveBeenCalledExactlyOnceWith(
      'ann',
      'novel',
      'chapter-1',
      's1',
      "He doesn't"
    );
    expect(view.state.doc.textContent).toBe("He doesn't knock.");
    expect(open).toHaveBeenCalledExactlyOnceWith(
      'Suggestion accepted',
      'Undo',
      expect.objectContaining({ duration: 8000 })
    );

    undo.next();
    expect(view.state.doc.toJSON()).toEqual(before.toJSON());
  });

  it('rejects a suggestion and marks the text again on Undo', async () => {
    const before = view.state.doc;

    expect(await resolve('reject')).toBe(true);

    expect(api.rejectSuggestion).toHaveBeenCalledExactlyOnceWith(
      'ann',
      'novel',
      'chapter-1',
      's1'
    );
    expect(view.state.doc.textContent).toBe(REVIEWED);
    expect(view.state.doc.eq(before)).toBe(false);
    expect(open.mock.lastCall![0]).toBe('Suggestion rejected');

    undo.next();
    expect(view.state.doc.toJSON()).toEqual(before.toJSON());
  });

  it('says so when Undo no longer finds the place', async () => {
    await resolve('accept');
    view.dispatch(view.state.tr.insertText('She knocks', 1, 12));

    undo.next();

    expect(view.state.doc.textContent).toBe('She knocksknock.');
    expect(open.mock.lastCall![0]).toBe(
      "This can't be undone: the text has changed since."
    );
  });

  it('offers the Undo again when the change takes longer to arrive', async () => {
    const before = view.state.doc;
    const arrive = api.acceptSuggestion.getMockImplementation()!;
    api.acceptSuggestion.mockResolvedValue(true);
    await resolve('accept');

    undo.next();
    expect(view.state.doc.eq(before)).toBe(true);
    expect(open).toHaveBeenLastCalledWith(
      'The change is still on its way here. Try again in a moment.',
      'Undo',
      expect.objectContaining({ duration: 8000 })
    );

    await arrive();
    expect(view.state.doc.textContent).toBe("He doesn't knock.");
    undo.next();
    expect(view.state.doc.toJSON()).toEqual(before.toJSON());
    expect(open).toHaveBeenCalledTimes(2);
  });

  it('leaves a text alone that can only be read by then', async () => {
    await resolve('accept');
    view.setProps({ editable: () => false });

    undo.next();

    expect(view.state.doc.textContent).toBe("He doesn't knock.");
    expect(open.mock.lastCall![0]).toBe(
      "This can't be undone: you can only read this text now."
    );
  });

  it.each([
    [
      'the words were changed since the review',
      'accept',
      409,
      'Nothing was replaced: these words have changed since the review. Edit them yourself, or review again.',
    ],
    [
      'accepting fails',
      'accept',
      500,
      "The suggestion couldn't be accepted. Please try again.",
    ],
    [
      'rejecting fails',
      'reject',
      0,
      "The suggestion couldn't be rejected. Please try again.",
    ],
  ] as const)(
    'says so when %s, and offers no Undo',
    async (_what, action, status, message) => {
      const error = new HttpErrorResponse({ status });
      api.acceptSuggestion.mockRejectedValue(error);
      api.rejectSuggestion.mockRejectedValue(error);

      expect(await resolve(action)).toBe(false);

      expect(open).toHaveBeenCalledExactlyOnceWith(
        message,
        'Dismiss',
        expect.anything()
      );
      expect(service.resolving()).toBe(false);
    }
  );

  it('asks the server once when a button is pressed twice', async () => {
    const first = resolve('accept');
    expect(service.resolving()).toBe(true);
    expect(await resolve('accept')).toBe(false);
    expect(await first).toBe(true);
    expect(api.acceptSuggestion).toHaveBeenCalledOnce();
    expect(service.resolving()).toBe(false);
  });

  it('takes the Undo away with the text it is for', async () => {
    await resolve('accept');
    const other = new EditorView(null, {
      state: EditorState.create({ schema }),
    });

    service.withdrawUndo(other);
    expect(dismiss).not.toHaveBeenCalled();
    service.withdrawUndo(view);
    service.withdrawUndo(view);
    expect(dismiss).toHaveBeenCalledOnce();
    other.destroy();
  });

  it('offers no Undo for a text that was closed meanwhile', async () => {
    const resolved = resolve('accept');
    view.destroy();
    expect(await resolved).toBe(true);
    expect(open).not.toHaveBeenCalled();
  });

  describe('the words a suggestion is for', () => {
    it('are those that were reviewed', () => {
      view.dispatch(view.state.tr.insertText('really ', 4));
      expect(service.describe(view, attrs).original).toBe('He dont');
    });

    it('are all that would be replaced when an earlier version made the suggestion', () => {
      const earlier = { ...attrs, original: null };
      view.dispatch(
        view.state.tr
          .removeMark(1, 1 + length, mark)
          .addMark(1, 1 + REVIEWED.length, mark.type.create(earlier))
      );
      expect(service.describe(view, earlier).original).toBe(REVIEWED);
    });
  });
});
