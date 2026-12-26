import { TestBed } from '@angular/core/testing';
import { ElementNavigationService } from '@services/project/element-navigation.service';
import { StoryEditorService } from '@services/visual-novel/story-editor.service';
import { type Node as PMNode } from 'prosemirror-model';
import { EditorState } from 'prosemirror-state';
import { EditorView } from 'prosemirror-view';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { translocoTestProvider } from '../../../testing/transloco-test-provider';
import {
  conversationElement,
  FakeProjectState,
  novelWith,
  storyBlocks,
  storyEditorProviders,
  variable,
} from '../../../testing/visual-novel-testing';
import { setStoryAttrs } from './story-commands';
import { type StoryViewHost } from './story-node-views';
import { createStoryPlugin } from './story-plugin';

const { choice, doc, paragraph, passage, step } = storyBlocks;

/** The blocks with the real words around them, as a writer sees them. */
describe('story node views', () => {
  let view: EditorView;
  let host: StoryViewHost;

  function open(...blocks: PMNode[]): void {
    view = new EditorView(
      document.body.appendChild(document.createElement('div')),
      {
        state: EditorState.create({
          doc: doc(...blocks),
          plugins: [createStoryPlugin(host)],
        }),
        // jsdom has no layout to scroll into view.
        handleScrollToSelection: () => true,
      }
    );
  }

  const chipElements = () =>
    Array.from(view.dom.querySelectorAll<HTMLElement>('.story-chip'));
  const chips = () =>
    chipElements().map(chip => chip.lastElementChild?.textContent);
  const query = (selector: string) =>
    view.dom.querySelector<HTMLElement>(selector)!;

  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [translocoTestProvider()],
      providers: storyEditorProviders(
        new FakeProjectState([
          conversationElement('c1', 'Arrival'),
          conversationElement('c2', 'Departure'),
          novelWith({
            chapters: ['c1', 'c2'],
            variables: [
              variable('trust', 'number', 'Trust'),
              variable('met_mara', 'flag', 'Met Mara'),
            ],
          }),
        ])
      ),
    });
    const story = TestBed.inject(StoryEditorService);
    story.documentId.set('c1');
    host = story.viewHost('c1');
  });

  afterEach(() => {
    const place = view.dom.parentElement;
    view.destroy();
    place?.remove();
  });

  it('puts what a choice needs, changes and leads to into words', () => {
    open(
      choice('Ask her', {
        when: 'trust >= 3 and not met_mara',
        effects: 'trust += 1; met_mara',
        target: 'ship',
        once: 'true',
      }),
      passage('ship', 'The ship')
    );
    expect(chips()).toEqual([
      'once',
      'if Trust ≥ 3, not Met Mara',
      'Trust +1, Met Mara',
      'The ship',
      '1 way here',
    ]);
  });

  it('says a problem aloud with the words it is about', () => {
    open(choice('Go', { when: 'trust >=' }));
    const [chip] = chipElements();
    expect(chip.getAttribute('aria-label')).toContain(
      "if trust >=. This condition can't be read"
    );
    setStoryAttrs(0, { when: null })(view.state, view.dispatch);
    expect(view.dom.querySelector('.story-chip--problem')).toBeNull();
    expect(view.dom.querySelector('.story-block--problem')).toBeNull();
  });

  it('counts several ways to a passage', () => {
    open(
      choice('Go', { target: 'ship' }),
      step('jump', { target: 'ship', when: 'met_mara' }),
      passage('ship')
    );
    expect(chips()).toEqual(['ship', 'if Met Mara', 'ship', '2 ways here']);
  });

  it('opens a choice from the mark beside it', () => {
    const story = TestBed.inject(StoryEditorService);
    open(paragraph('Hi'), choice('Go'));
    query('.story-choice .story-block__mark').click();
    expect(story.blockClick()).toMatchObject({ view, pos: 4 });
  });

  it('follows a jump to another chapter', () => {
    const opened = vi.spyOn(
      TestBed.inject(ElementNavigationService),
      'openElement'
    );
    open(step('jump', { target: 'chapter:c2' }), paragraph());
    query('[data-testid="story-follow"]').click();
    expect(opened).toHaveBeenCalledWith(expect.objectContaining({ id: 'c2' }));
  });

  it('has nowhere to follow a step that only ends the story', () => {
    open(step('jump', { target: '@end' }), paragraph());
    expect(query('[data-testid="story-follow"]').hidden).toBe(true);
  });

  it('does not show a picture that was replaced while it loaded', async () => {
    const loads = new Map<string, (url: string | null) => void>();
    host = {
      ...host,
      imageUrl: src => new Promise(resolve => loads.set(src, resolve)),
    };
    open(step('background', { src: 'media:day' }), paragraph());
    setStoryAttrs(0, { src: 'media:night' })(view.state, view.dispatch);
    loads.get('media:night')?.('blob:night');
    await Promise.resolve();
    loads.get('media:day')?.('blob:day');
    await Promise.resolve();
    const picture = view.dom.querySelector('img')!;
    expect(picture.getAttribute('src')).toBe('blob:night');
    setStoryAttrs(0, { src: null })(view.state, view.dispatch);
    expect(picture.hidden).toBe(true);
    expect(chips()).toEqual(['Plain backdrop']);
  });

  it('leaves keys in the words to the editor, and clicks on buttons to itself', () => {
    open(choice('Go'));
    const block = view.nodeDOM(0) as HTMLElement;
    const seen = vi.fn(() => true);
    view.setProps({ handleDOMEvents: { mousedown: seen } });
    const press = (element: Element) =>
      element.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    press(block.querySelector('.story-chip')!);
    expect(seen).not.toHaveBeenCalled();
    press(block.querySelector('.story-block__words')!);
    expect(seen).toHaveBeenCalledOnce();
  });
});
