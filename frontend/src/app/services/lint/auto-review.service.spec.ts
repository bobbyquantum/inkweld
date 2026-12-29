import { HttpErrorResponse, provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { AutoReviewService } from '@inkweld/index';
import { AUTO_REVIEW_MARK_NAME } from '@inkweld/prosemirror/schema';
import { SetupService } from '@services/core/setup.service';

import { translocoTestProvider } from '../../../testing/transloco-test-provider';
import {
  AutoReviewApiService,
  autoReviewFailureKey,
} from './auto-review.service';

// Minimal prosemirror mocks for scanDocumentMarks
// Use the same object reference so `mark.type === markType` passes
const markTypeObj = { name: AUTO_REVIEW_MARK_NAME };

const mockMark = (attrs: Record<string, unknown>) => ({
  type: markTypeObj,
  attrs,
});

const mockNode = (text: string, marks: ReturnType<typeof mockMark>[]) => ({
  textContent: text,
  marks,
  nodeSize: text.length,
});

const mockDoc = {
  descendants: (fn: (node: unknown, pos: number) => boolean) => {
    fn(
      mockNode('test', [
        mockMark({
          id: 'sug-1',
          message: 'msg',
          suggestion: 'fix',
          category: 'grammar',
          severity: 'suggestion',
        }),
      ]),
      0
    );
    return false;
  },
};

const mockState = {
  schema: {
    marks: { [AUTO_REVIEW_MARK_NAME]: markTypeObj } as Record<string, unknown>,
  },
  doc: mockDoc,
};

const mockView = { state: mockState } as never;

// Minimal Observable mock
function obs<T>(value: T): {
  subscribe: (fn: { next: (v: T) => void }) => { unsubscribe: () => void };
} {
  return {
    subscribe: (fn: { next: (v: T) => void }) => {
      fn.next(value);
      return { unsubscribe: () => {} };
    },
  };
}

describe('AutoReviewApiService', () => {
  let service: AutoReviewApiService;
  let mockGeneratedService: Partial<AutoReviewService>;

  beforeEach(async () => {
    mockGeneratedService = {
      reviewDocumentAutoReview: vi
        .fn()
        .mockReturnValue(obs({ suggestions: [], clearedMarks: 0 })) as never,
      acceptAutoReviewSuggestion: vi
        .fn()
        .mockReturnValue(obs({ success: true })) as never,
      rejectAutoReviewSuggestion: vi
        .fn()
        .mockReturnValue(obs({ success: true })) as never,
      clearAutoReviewMarks: vi
        .fn()
        .mockReturnValue(obs({ success: true })) as never,
    };

    await TestBed.configureTestingModule({
      imports: [translocoTestProvider()],
      providers: [
        provideZonelessChangeDetection(),
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: AutoReviewService, useValue: mockGeneratedService },
        {
          provide: SetupService,
          useValue: { getServerUrl: () => 'http://localhost:8333' },
        },
      ],
    }).compileComponents();

    service = TestBed.inject(AutoReviewApiService);
  });

  it('should call reviewDocumentAutoReview on review', async () => {
    await service.reviewDocument('user', 'slug', 'doc-1');
    expect(mockGeneratedService.reviewDocumentAutoReview).toHaveBeenCalledWith(
      'user',
      'slug',
      'doc-1',
      expect.objectContaining({ style: 'general' })
    );
  });

  it('should set reviewing signal during review', async () => {
    expect(service.reviewing()).toBe(false);
    const promise = service.reviewDocument('user', 'slug', 'doc-1');
    expect(service.reviewing()).toBe(true);
    await promise;
    expect(service.reviewing()).toBe(false);
  });

  it('should call acceptAutoReviewSuggestion on accept', async () => {
    const result = await service.acceptSuggestion(
      'user',
      'slug',
      'doc-1',
      'sug-1',
      'fixed'
    );
    expect(result).toBe(true);
    expect(
      mockGeneratedService.acceptAutoReviewSuggestion
    ).toHaveBeenCalledWith('user', 'slug', 'doc-1', {
      suggestionId: 'sug-1',
      replacement: 'fixed',
    });
  });

  it('should call rejectAutoReviewSuggestion on reject', async () => {
    const result = await service.rejectSuggestion(
      'user',
      'slug',
      'doc-1',
      'sug-1'
    );
    expect(result).toBe(true);
    expect(
      mockGeneratedService.rejectAutoReviewSuggestion
    ).toHaveBeenCalledWith('user', 'slug', 'doc-1', {
      suggestionId: 'sug-1',
    });
  });

  it('should call clearAutoReviewMarks on clear', async () => {
    await service.clearAllMarks('user', 'slug', 'doc-1');
    expect(mockGeneratedService.clearAutoReviewMarks).toHaveBeenCalledWith(
      'user',
      'slug',
      'doc-1'
    );
  });

  it('should scan document marks and return suggestions', () => {
    const suggestions = service.scanDocumentMarks(mockView);
    expect(suggestions).toHaveLength(1);
    expect(suggestions[0].id).toBe('sug-1');
    expect(suggestions[0].message).toBe('msg');
  });

  it('should name the words that were reviewed, not the first piece of them', () => {
    const attrs = { id: 'sug-1', original: 'the whole passage' };
    const doc = {
      descendants: (fn: (node: unknown, pos: number) => boolean) => {
        fn(mockNode('the ', [mockMark(attrs)]), 0);
        fn(mockNode('whole', [mockMark(attrs)]), 4);
      },
    };
    const view = { state: { ...mockState, doc } } as never;

    expect(service.scanDocumentMarks(view)).toEqual([
      expect.objectContaining({ originalText: 'the whole passage' }),
    ]);
  });

  it.each([
    ['accept', new HttpErrorResponse({ status: 409 }), 'changed'],
    ['accept', new HttpErrorResponse({ status: 404 }), 'accept'],
    ['reject', new HttpErrorResponse({ status: 409 }), 'reject'],
    ['review', undefined, 'review'],
  ] as const)('should tell why it could not %s (%o)', (action, error, key) => {
    expect(autoReviewFailureKey(action, error)).toBe(
      `editor.autoReview.failed.${key}`
    );
  });

  describe('rejection endpoints', () => {
    it('should keep the document id in its own path segment', async () => {
      const httpMock = TestBed.inject(HttpTestingController);
      const count = service.getRejectionCount('user', 'slug', '../x?y');

      const req = httpMock.expectOne(() => true);
      expect(new URL(req.request.url).pathname).toBe(
        '/api/v1/projects/user/slug/docs/..%2Fx%3Fy/auto-review/rejections'
      );
      req.flush({ count: 3 });
      await expect(count).resolves.toBe(3);
      httpMock.verify();
    });

    it('should not send a dot-segment document id', async () => {
      const httpMock = TestBed.inject(HttpTestingController);

      await expect(
        service.getRejectionCount('user', 'slug', '..')
      ).resolves.toBe(0);
      await expect(service.clearRejections('user', 'slug', '..')).resolves.toBe(
        false
      );
      httpMock.expectNone(() => true);
      httpMock.verify();
    });
  });
});
