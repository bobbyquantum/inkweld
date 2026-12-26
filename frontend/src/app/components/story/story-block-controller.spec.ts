import { TestBed } from '@angular/core/testing';
import { ElementType } from '@inkweld/index';
import { DialogGatewayService } from '@services/core/dialog-gateway.service';
import { LocalStorageService } from '@services/local/local-storage.service';
import { NovelBuildService } from '@services/visual-novel/novel-build.service';
import { StoryEditorService } from '@services/visual-novel/story-editor.service';
import { VisualNovelService } from '@services/visual-novel/visual-novel.service';
import { type Node as PMNode } from 'prosemirror-model';
import { EditorState, NodeSelection } from 'prosemirror-state';
import { EditorView } from 'prosemirror-view';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mock, type MockProxy } from 'vitest-mock-extended';

import { translocoTestProvider } from '../../../testing/transloco-test-provider';
import {
  conversationElement,
  FakeProjectState,
  novelWith,
  storyBlocks,
  storyEditorProviders,
} from '../../../testing/visual-novel-testing';
import { StoryBlockController } from './story-block-controller';
import { createStoryPlugin } from './story-plugin';

const { choice, doc, paragraph, passage, step } = storyBlocks;

describe('StoryBlockController', () => {
  let project: FakeProjectState;
  let controller: StoryBlockController;
  let story: StoryEditorService;
  let build: MockProxy<NovelBuildService>;
  let dialogs: MockProxy<DialogGatewayService>;
  let localStorage: MockProxy<LocalStorageService>;
  let view: EditorView;

  function open(...blocks: PMNode[]): void {
    view = new EditorView(
      document.body.appendChild(document.createElement('div')),
      {
        state: EditorState.create({
          doc: doc(...blocks),
          plugins: [createStoryPlugin(story.viewHost('c1'))],
        }),
        handleScrollToSelection: () => true,
        dispatchTransaction(tr) {
          view.updateState(view.state.apply(tr));
          controller.tick();
        },
      }
    );
    controller.connect(view, 'c1');
    TestBed.tick();
  }

  /** Open the editor of a block the way a writer does. */
  const clickChip = (index = 0) => {
    view.dom.querySelectorAll<HTMLElement>('.story-chip')[index].click();
    TestBed.tick();
  };
  const cursorBlock = () => view.state.selection.$from.index(0);
  const chips = () =>
    Array.from(view.dom.querySelectorAll('.story-chip')).map(
      chip => chip.lastElementChild?.textContent
    );

  beforeEach(() => {
    project = new FakeProjectState([
      conversationElement('c1', 'Arrival'),
      conversationElement('c2', 'Departure'),
      novelWith({ chapters: ['c1', 'c2'] }),
    ]);
    build = mock<NovelBuildService>();
    build.readPassages.mockResolvedValue(
      new Map([['c2', [{ id: 'deck', title: 'On deck' }]]])
    );
    dialogs = mock<DialogGatewayService>();
    localStorage = mock<LocalStorageService>();
    localStorage.listMedia.mockResolvedValue([]);
    TestBed.configureTestingModule({
      imports: [translocoTestProvider()],
      providers: [
        ...storyEditorProviders(project),
        StoryBlockController,
        { provide: NovelBuildService, useValue: build },
        { provide: DialogGatewayService, useValue: dialogs },
        { provide: LocalStorageService, useValue: localStorage },
      ],
    });
    story = TestBed.inject(StoryEditorService);
    controller = TestBed.inject(StoryBlockController);
  });

  afterEach(() => {
    controller.disconnect();
    const place = view?.dom.parentElement;
    view?.destroy();
    place?.remove();
  });

  it('opens the block that was clicked and applies changes to it', () => {
    open(paragraph('Hi'), choice('Go'), passage('ship', 'The ship'));
    expect(controller.open()).toBeNull();
    clickChip();
    expect(controller.open()?.node.textContent).toBe('Go');
    controller.setAttrs({ target: 'ship' });
    expect(controller.open()?.node.attrs['target']).toBe('ship');
    expect(chips()).toEqual(['The ship', '1 way here']);
    controller.close();
    expect(controller.open()).toBeNull();
  });

  it('leaves clicks in another editor alone', () => {
    open(choice('Go'));
    const event = {
      view: mock<EditorView>(),
      pos: 0,
      rect: new DOMRect(),
    };
    story.blockClick.set(event);
    TestBed.tick();
    expect(controller.open()).toBeNull();
    expect(story.blockClick()).toBe(event);
    story.blockClick.set(null);
  });

  it('keeps what was typed in a field when the writer clicks away', () => {
    open(choice('Go'));
    clickChip();
    // Browsers report the change to a field when it loses focus.
    const input = document.body.appendChild(document.createElement('input'));
    input.addEventListener('blur', () =>
      controller.setAttrs({ when: 'trust >= 5' })
    );
    input.focus();
    controller.close();
    input.remove();
    expect(view.state.doc.child(0).attrs['when']).toBe('trust >= 5');
    expect(controller.open()).toBeNull();
  });

  it('opens the step that was just added', () => {
    open(paragraph('Hi'), step('set'), paragraph());
    controller.openSelected();
    expect(controller.open()).toBeNull();
    view.dispatch(
      view.state.tr.setSelection(NodeSelection.create(view.state.doc, 4))
    );
    controller.openSelected();
    expect(controller.open()?.node.attrs['kind']).toBe('set');
  });

  it('branches to a new passage and goes there to write it', () => {
    open(choice('Ask about the ship'), paragraph('Later'));
    clickChip();
    controller.branch();
    const { doc: now } = view.state;
    expect(now.child(0).attrs['target']).toBe('ask-about-the-ship');
    expect(now.child(2).attrs['id']).toBe('ask-about-the-ship');
    expect(now.child(2).textContent).toBe('Ask about the ship');
    expect(cursorBlock()).toBe(3);
    expect(controller.open()).toBeNull();
  });

  it('deletes the block', () => {
    open(paragraph('Hi'), choice('Go'));
    clickChip();
    controller.delete();
    expect(view.state.doc.childCount).toBe(1);
    expect(controller.open()).toBeNull();
  });

  it('makes a novel of a conversation without one', () => {
    project.elements.update(all =>
      all.filter(({ type }) => type !== ElementType.VisualNovel)
    );
    open(step('if'), paragraph());
    expect(story.novel()).toBeUndefined();
    controller.createNovel();
    expect(story.novel()?.element.name).toBe('Arrival (visual novel)');
    expect(story.novel()?.config.chapters).toEqual(['c1']);
  });

  it('shows passages of the other chapters once they are read', async () => {
    open(choice('Go', { target: 'chapter:c2#deck' }));
    expect(build.readPassages).toHaveBeenCalledExactlyOnceWith(['c2']);
    expect(chips()).toEqual(['Departure']);
    await Promise.resolve();
    TestBed.tick();
    expect(chips()).toEqual(['Departure: On deck']);
  });

  describe('a passage that is not known here', () => {
    const problem = () => view.dom.querySelector('.story-chip--problem');
    const settle = async () => {
      for (let i = 0; i < 4; i++) await Promise.resolve();
      TestBed.tick();
      for (let i = 0; i < 4; i++) await Promise.resolve();
      TestBed.tick();
    };

    it('is looked for in the newest text of its chapter', async () => {
      build.syncChapters.mockImplementation(() => {
        const hold = { id: 'hold', title: 'The hold' };
        build.readPassages.mockResolvedValue(new Map([['c2', [hold]]]));
        return Promise.resolve([]);
      });
      open(choice('Go', { target: 'chapter:c2#hold' }));
      await settle();
      expect(chips()).toEqual(['Departure: The hold']);
      expect(problem()).toBeNull();
      expect(
        build.syncChapters.mock.calls.map(([novel]) => novel.config.chapters)
      ).toEqual([['c2']]);
    });

    it('is missing when it is not in there', async () => {
      build.syncChapters.mockResolvedValue([]);
      open(choice('Go', { target: 'chapter:c2#hold' }));
      await settle();
      expect(problem()).not.toBeNull();
      view.dispatch(view.state.tr.insertText('!', 3));
      await settle();
      expect(build.syncChapters).toHaveBeenCalledOnce();
    });

    it('is not called missing when nobody could be asked', async () => {
      build.syncChapters.mockResolvedValue(['offline']);
      open(choice('Go', { target: 'chapter:c2#hold' }));
      await settle();
      expect(chips()).toEqual(['Departure']);
      expect(problem()).toBeNull();
    });
  });

  it('leaves a step when its form closes, so that nothing replaces it', () => {
    open(paragraph('Hi'), step('set'), paragraph());
    const select = () =>
      view.dispatch(
        view.state.tr.setSelection(NodeSelection.create(view.state.doc, 4))
      );
    select();
    controller.openSelected();
    controller.close(document.body);
    expect(cursorBlock()).toBe(2);
    // A click in the text puts the cursor there by itself.
    select();
    controller.openSelected();
    controller.close(view.dom);
    expect(view.state.selection).toBeInstanceOf(NodeSelection);
  });

  it('reads the chapters again only when there are others', async () => {
    open(choice('Go'));
    await Promise.resolve();
    TestBed.tick();
    story.addVariable('Trust', 'number');
    project.createElement(ElementType.Item, 'Notes');
    TestBed.tick();
    expect(build.readPassages).toHaveBeenCalledTimes(1);
    const added = TestBed.inject(VisualNovelService).createChapter(
      'novel',
      'At sea'
    );
    TestBed.tick();
    expect(build.readPassages).toHaveBeenLastCalledWith(['c2', added?.id]);
  });

  it('forgets passages that arrive after the document was left', async () => {
    story.passages.set(new Map());
    open(choice('Go'));
    controller.disconnect();
    await Promise.resolve();
    expect(story.passages().size).toBe(0);
  });

  it('names a variable as soon as the novel has it', () => {
    open(choice('Go', { when: 'trust > 1' }));
    expect(view.dom.querySelector('.story-chip--problem')).not.toBeNull();
    story.addVariable('Trust', 'number');
    TestBed.tick();
    expect(chips()[0]).toBe('if Trust > 1');
    expect(view.dom.querySelector('.story-chip--problem')).toBeNull();
  });

  it('goes to the passage a link in another chapter led to', () => {
    const { pendingPlace } = TestBed.inject(VisualNovelService);
    pendingPlace.set({ elementId: 'c1', passageId: 'ship' });
    open(paragraph('Hi'), passage('ship'), paragraph());
    expect(cursorBlock()).toBe(1);
    expect(pendingPlace()).toBeNull();
  });

  it('leaves a link to another conversation for that one', () => {
    const { pendingPlace } = TestBed.inject(VisualNovelService);
    open(paragraph('Hi'), passage('ship'), paragraph());
    const place = { elementId: 'c2', passageId: 'ship' };
    pendingPlace.set(place);
    TestBed.tick();
    expect(cursorBlock()).toBe(0);
    expect(pendingPlace()).toBe(place);
  });

  describe('choosing a backdrop', () => {
    const sky = { mediaId: 'sky', filename: 'sky.png' };

    it('uses the picture', async () => {
      dialogs.openMediaSelectorDialog.mockResolvedValue({
        selected: sky as never,
      });
      open(step('background'), paragraph());
      clickChip();
      await controller.pickImage();
      expect(view.state.doc.child(0).attrs['src']).toBe('media://sky.png');
      expect(controller.open()).toBeNull();
    });

    it('changes nothing when the writer picks none', async () => {
      dialogs.openMediaSelectorDialog.mockResolvedValue(undefined);
      open(step('background', { src: 'media://sea.png' }), paragraph());
      clickChip();
      await controller.pickImage();
      expect(view.state.doc.child(0).attrs['src']).toBe('media://sea.png');
      expect(controller.open()).toBeNull();
    });

    it('changes nothing when the document was left meanwhile', async () => {
      dialogs.openMediaSelectorDialog.mockImplementation(() => {
        controller.disconnect();
        return Promise.resolve({ selected: sky as never });
      });
      open(step('background'), paragraph());
      clickChip();
      await controller.pickImage();
      expect(view.state.doc.child(0).attrs['src']).toBeNull();
    });
  });
});
