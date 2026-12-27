import { HttpErrorResponse } from '@angular/common/http';
import { provideZonelessChangeDetection, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MatSnackBar } from '@angular/material/snack-bar';
import { extendedSchema as schema } from '@components/element-ref/extended-schema';
import { AutoReviewSuggestionSeverity } from '@inkweld/index';
import {
  AutoReviewApiService,
  type AutoReviewSuggestion,
} from '@services/lint/auto-review.service';
import { EditorState } from 'prosemirror-state';
import { EditorView } from 'prosemirror-view';

import { translocoTestProvider } from '../../../testing/transloco-test-provider';
import { AutoReviewPanelComponent } from './auto-review-panel.component';

describe('AutoReviewPanelComponent', () => {
  let component: AutoReviewPanelComponent;
  let mockAutoReviewApi: Partial<AutoReviewApiService>;
  let fixture: ReturnType<
    typeof TestBed.createComponent<AutoReviewPanelComponent>
  >;

  beforeEach(async () => {
    mockAutoReviewApi = {
      reviewing: signal(false),
      docVersion: signal(0),
      scanDocumentMarks: vi.fn().mockReturnValue([]),
      reviewDocument: vi
        .fn()
        .mockResolvedValue({ suggestions: [], clearedMarks: 0 }),
      acceptSuggestion: vi.fn().mockResolvedValue(true),
      rejectSuggestion: vi.fn().mockResolvedValue(true),
      clearAllMarks: vi.fn().mockResolvedValue(undefined),
    };

    await TestBed.configureTestingModule({
      imports: [translocoTestProvider(), AutoReviewPanelComponent],
      providers: [
        provideZonelessChangeDetection(),
        { provide: AutoReviewApiService, useValue: mockAutoReviewApi },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(AutoReviewPanelComponent);
    component = fixture.componentInstance;
    fixture.componentRef.setInput('username', 'testuser');
    fixture.componentRef.setInput('slug', 'test-slug');
    fixture.componentRef.setInput('docId', 'doc-1');
    fixture.componentRef.setInput('canWrite', true);
    fixture.detectChanges();
  });

  it('lists suggestions about the last lines one below the other', () => {
    vi.mocked(mockAutoReviewApi.scanDocumentMarks!).mockReturnValue(
      ['a', 'b', 'c'].map(id => ({
        id,
        message: 'msg',
        suggestion: 'sug',
        category: 'grammar',
        severity: AutoReviewSuggestionSeverity.Suggestion,
        paragraphStart: 0,
        paragraphEnd: 10,
        originalText: 'text',
      }))
    );
    fixture.componentRef.setInput('editorView', {
      dom: document.createElement('div'),
    });
    fixture.componentRef.setInput('suggestionPositions', {
      a: 600,
      b: 600,
      c: 620,
    });

    const tops = component.positionedSuggestions().map(s => s.displayTop);
    expect(tops).toEqual([600, 656, 712]);
  });

  it('should have correct severity label mappings', () => {
    expect(component.getSeverityLabel('error')).toBe('Error');
    expect(component.getSeverityLabel('warning')).toBe('Warning');
    expect(component.getSeverityLabel('suggestion')).toBe('Suggestion');
  });

  it('should truncate preview text longer than 60 chars', () => {
    const longText = 'a'.repeat(70);
    const preview = component.getPreview({
      id: '1',
      message: 'msg',
      suggestion: 'sug',
      category: 'grammar',
      severity: AutoReviewSuggestionSeverity.Suggestion,
      paragraphStart: 0,
      paragraphEnd: 10,
      originalText: longText,
    });
    expect(preview).toHaveLength(58);
    expect(preview.endsWith('…')).toBe(true);
  });

  it('should not truncate short preview text', () => {
    const preview = component.getPreview({
      id: '1',
      message: 'msg',
      suggestion: 'sug',
      category: 'grammar',
      severity: AutoReviewSuggestionSeverity.Suggestion,
      paragraphStart: 0,
      paragraphEnd: 10,
      originalText: 'short text',
    });
    expect(preview).toBe('short text');
  });

  it('should toggle expanded suggestion on click', () => {
    const suggestion: AutoReviewSuggestion = {
      id: 'sug-1',
      message: 'fix',
      suggestion: 'fixed',
      category: 'grammar',
      severity: AutoReviewSuggestionSeverity.Suggestion,
      paragraphStart: 0,
      paragraphEnd: 5,
      originalText: 'test',
    };
    component.onSuggestionClick(suggestion);
    expect(component.expandedSuggestionId()).toBe('sug-1');
    component.onSuggestionClick(suggestion);
    expect(component.expandedSuggestionId()).toBeNull();
  });

  it('should call reviewDocument on review', async () => {
    await component.onReview();
    expect(mockAutoReviewApi.reviewDocument).toHaveBeenCalledWith(
      'testuser',
      'test-slug',
      'doc-1'
    );
  });

  it('should reset hasReviewed when the review is cleared', async () => {
    await component.onReview();
    expect(component.hasReviewed()).toBe(true);
    await component.onClearAll();
    expect(component.hasReviewed()).toBe(false);
  });

  describe('reviewing again', () => {
    const suggestion = (id: string): AutoReviewSuggestion => ({
      id,
      message: 'fix',
      suggestion: 'fixed',
      category: 'grammar',
      severity: AutoReviewSuggestionSeverity.Suggestion,
      paragraphStart: 0,
      paragraphEnd: 4,
      originalText: 'test',
    });
    const button = (testId: string) =>
      (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>(
        `[data-testid="${testId}"]`
      );

    /** One suggestion of the last review is open, another was rejected. */
    beforeEach(async () => {
      await component.onReject(suggestion('rejected'), new Event('click'));
      vi.mocked(mockAutoReviewApi.scanDocumentMarks!).mockReturnValue([
        suggestion('open'),
      ]);
      fixture.componentRef.setInput('editorView', {
        dom: document.createElement('div'),
      });
      await fixture.whenStable();
      expect(component.totalCount()).toBe(2);
    });

    it('should leave everything as it is when the review fails', async () => {
      const open = vi.spyOn(TestBed.inject(MatSnackBar), 'open');
      vi.mocked(mockAutoReviewApi.reviewDocument!).mockRejectedValue(
        new HttpErrorResponse({ status: 503 })
      );

      button('auto-review-rereview-btn')!.click();
      await fixture.whenStable();

      expect(open.mock.lastCall![0]).toContain("The review couldn't be run");
      expect(mockAutoReviewApi.clearAllMarks).not.toHaveBeenCalled();
      expect(component.totalCount()).toBe(2);
    });

    it('should take what was decided off the list when the review is done', async () => {
      const cleared = vi.fn();
      component.reviewCleared.subscribe(cleared);

      button('auto-review-rereview-btn')!.click();
      await fixture.whenStable();

      expect(mockAutoReviewApi.reviewDocument).toHaveBeenCalledOnce();
      expect(component.positionedSuggestions().map(({ id }) => id)).toEqual([
        'open',
      ]);
      expect(cleared).toHaveBeenCalledOnce();
    });
  });

  it.each([
    ['a correction', 'fixed', true],
    ['a remark, which has no text to put in', '', false],
  ])('should offer to accept %s: %s', async (_kind, suggestion, offered) => {
    vi.mocked(mockAutoReviewApi.scanDocumentMarks!).mockReturnValue([
      {
        id: 'sug-1',
        message: 'This tells instead of showing.',
        suggestion,
        category: 'style',
        severity: AutoReviewSuggestionSeverity.Suggestion,
        paragraphStart: 0,
        paragraphEnd: 4,
        originalText: 'test',
      },
    ]);
    fixture.componentRef.setInput('editorView', {
      dom: document.createElement('div'),
    });
    await fixture.whenStable();
    const panel = fixture.nativeElement as HTMLElement;
    const find = (testId: string) =>
      panel.querySelector<HTMLElement>(`[data-testid="${testId}"]`);

    find('auto-review-panel-suggestion')!.click();
    await fixture.whenStable();

    expect(panel.textContent).toContain('This tells instead of showing.');
    expect(find('auto-review-accept-btn') !== null).toBe(offered);
    expect(find('auto-review-reject-btn')).not.toBeNull();
  });

  it('should not say that there are no suggestions when the first review fails', async () => {
    vi.mocked(mockAutoReviewApi.reviewDocument!).mockRejectedValue(
      new HttpErrorResponse({ status: 503 })
    );

    await component.onReview();
    await fixture.whenStable();

    const panel = fixture.nativeElement as HTMLElement;
    expect(
      panel.querySelector('[data-testid="auto-review-panel-form"]')
    ).not.toBeNull();
    expect(panel.textContent).not.toContain('No suggestions');
  });

  it('should show totalCount of active + resolved suggestions', async () => {
    // Initially idle: no suggestions.
    expect(component.totalCount()).toBe(0);

    // Set a mock editorView so the suggestions computed can scan.
    fixture.componentRef.setInput('editorView', {});
    fixture.detectChanges();

    // Run a review that returns no suggestions → reviewed but no items.
    await component.onReview();
    expect(component.hasReviewed()).toBe(true);
    expect(component.totalCount()).toBe(0);

    // Simulate marks appearing in the doc (e.g. via Yjs sync). The
    // computed re-evaluates suggestions against the mocked scan.
    (
      mockAutoReviewApi.scanDocumentMarks as ReturnType<typeof vi.fn>
    ).mockReturnValue([
      {
        id: 'sug-1',
        message: 'fix',
        suggestion: 'fixed',
        category: 'grammar',
        severity: AutoReviewSuggestionSeverity.Suggestion,
        paragraphStart: 0,
        paragraphEnd: 4,
        originalText: 'test',
      },
    ] satisfies AutoReviewSuggestion[]);
    (mockAutoReviewApi.docVersion as ReturnType<typeof signal>).set(1);
    expect(component.totalCount()).toBe(1);
  });

  it('should call acceptSuggestion on accept', async () => {
    const suggestion: AutoReviewSuggestion = {
      id: 'sug-1',
      message: 'fix',
      suggestion: 'fixed',
      category: 'grammar',
      severity: AutoReviewSuggestionSeverity.Suggestion,
      paragraphStart: 0,
      paragraphEnd: 5,
      originalText: 'test',
    };
    const event = { stopPropagation: vi.fn() } as unknown as Event;
    await component.onAccept(suggestion, event);
    expect(mockAutoReviewApi.acceptSuggestion).toHaveBeenCalledWith(
      'testuser',
      'test-slug',
      'doc-1',
      'sug-1',
      'fixed'
    );
  });

  describe('taking back what was accepted', () => {
    const suggestion: AutoReviewSuggestion = {
      id: 'sug-1',
      message: 'fix',
      suggestion: 'the',
      category: 'grammar',
      severity: AutoReviewSuggestionSeverity.Suggestion,
      paragraphStart: 1,
      paragraphEnd: 4,
      originalText: 'teh',
    };
    const mark = schema.marks['auto_review'].create(suggestion);
    let view: EditorView;
    let open: ReturnType<typeof vi.spyOn>;

    /** What the server did reaches the text as a change from outside. */
    const arrive = () => view.dispatch(view.state.tr.insertText('the', 1, 4));

    beforeEach(async () => {
      view = new EditorView(null, {
        state: EditorState.create({
          doc: schema.node('doc', null, [
            schema.node('paragraph', null, [
              schema.text('teh', [mark]),
              schema.text(' boat'),
            ]),
          ]),
        }),
      });
      open = vi.spyOn(TestBed.inject(MatSnackBar), 'open');
      fixture.componentRef.setInput('editorView', view);
      await component.onAccept(suggestion, new Event('click'));
    });

    afterEach(() => view.destroy());

    it('should put the words and the suggestion back', () => {
      arrive();
      expect(view.state.doc.textContent).toBe('the boat');

      component.onUndo(suggestion, new Event('click'));

      expect(view.state.doc.textContent).toBe('teh boat');
      expect(component.totalCount()).toBe(0);
      expect(open).not.toHaveBeenCalled();
    });

    it('should stay possible when the change takes longer to arrive', () => {
      component.onUndo(suggestion, new Event('click'));

      expect(open.mock.lastCall![0]).toBe(
        'The change is still on its way here. Try again in a moment.'
      );
      expect(component.totalCount()).toBe(1);

      arrive();
      component.onUndo(suggestion, new Event('click'));
      expect(view.state.doc.textContent).toBe('teh boat');
    });

    it('should say so when the words were rewritten since', () => {
      view.dispatch(view.state.tr.insertText('One', 1, 9));

      component.onUndo(suggestion, new Event('click'));

      expect(open.mock.lastCall![0]).toBe(
        "This can't be undone: the text has changed since."
      );
      expect(view.state.doc.textContent).toBe('One');
      expect(component.totalCount()).toBe(1);
    });
  });

  it('should keep a suggestion whose words were changed since, and say why', async () => {
    const open = vi.spyOn(TestBed.inject(MatSnackBar), 'open');
    vi.mocked(mockAutoReviewApi.acceptSuggestion!).mockRejectedValue(
      new HttpErrorResponse({ status: 409 })
    );
    await component.onAccept(
      { id: 'sug-1', suggestion: 'fixed' } as AutoReviewSuggestion,
      { stopPropagation: vi.fn() } as unknown as Event
    );
    expect(open.mock.lastCall![0]).toContain('Nothing was replaced');
    expect(component.positionedSuggestions()).toEqual([]);
  });

  it('should call rejectSuggestion on reject', async () => {
    const suggestion: AutoReviewSuggestion = {
      id: 'sug-1',
      message: 'fix',
      suggestion: 'fixed',
      category: 'grammar',
      severity: AutoReviewSuggestionSeverity.Suggestion,
      paragraphStart: 0,
      paragraphEnd: 5,
      originalText: 'test',
    };
    const event = { stopPropagation: vi.fn() } as unknown as Event;
    await component.onReject(suggestion, event);
    expect(mockAutoReviewApi.rejectSuggestion).toHaveBeenCalledWith(
      'testuser',
      'test-slug',
      'doc-1',
      'sug-1'
    );
  });

  it('should call clearAllMarks on clear all', async () => {
    await component.onClearAll();
    expect(mockAutoReviewApi.clearAllMarks).toHaveBeenCalledWith(
      'testuser',
      'test-slug',
      'doc-1'
    );
  });

  it('should emit closed event', () => {
    const emitted = vi.fn();
    component.closed.subscribe(emitted);
    component.onClose();
    expect(emitted).toHaveBeenCalledOnce();
  });

  it('should emit suggestionHovered event', () => {
    const emitted = vi.fn();
    component.suggestionHovered.subscribe(emitted);
    component.onHover('sug-1');
    expect(emitted).toHaveBeenCalledWith('sug-1');
    component.onHover(null);
    expect(emitted).toHaveBeenCalledWith(null);
  });
});
