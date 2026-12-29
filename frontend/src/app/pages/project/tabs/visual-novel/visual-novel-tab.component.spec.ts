import { NO_ERRORS_SCHEMA } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap } from '@angular/router';
import { DocumentBreadcrumbsComponent } from '@components/document-breadcrumbs/document-breadcrumbs.component';
import { TabPresenceIndicatorComponent } from '@components/tab-presence-indicator/tab-presence-indicator.component';
import { ElementType } from '@inkweld/index';
import {
  createNovelLook,
  type NovelConfig,
  type NovelVariable,
} from '@inkweld/visual-novel';
import { DialogGatewayService } from '@services/core/dialog-gateway.service';
import { LoggerService } from '@services/core/logger.service';
import { PresenceService } from '@services/presence/presence.service';
import { DocumentService } from '@services/project/document.service';
import { ElementNavigationService } from '@services/project/element-navigation.service';
import { ProjectStateService } from '@services/project/project-state.service';
import {
  ProjectSyncService,
  type SyncResult,
} from '@services/publish/project-sync.service';
import { NovelExportService } from '@services/visual-novel/novel-export.service';
import { NovelPicturesService } from '@services/visual-novel/novel-pictures.service';
import { VisualNovelService } from '@services/visual-novel/visual-novel.service';
import { WorldbuildingService } from '@services/worldbuilding/worldbuilding.service';
import { BehaviorSubject } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mock, type MockProxy } from 'vitest-mock-extended';

import { translocoTestProvider } from '../../../../../testing/transloco-test-provider';
import {
  conversationElement,
  FakeProjectState,
  novelElement,
  novelWith,
  storyBlocks,
  variable,
} from '../../../../../testing/visual-novel-testing';
import { STRINGS } from '../../../../../vn-player/testing';
import { VisualNovelTabComponent } from './visual-novel-tab.component';

const { choice, doc, paragraph, passage, step } = storyBlocks;

const speech = (speakerId: string, speakerName: string, text: string) => ({
  type: 'speech',
  attrs: { speakerId, speakerName },
  content: [{ type: 'dialogue', content: [{ type: 'text', text }] }],
});

/** Two chapters: a question with a way to a passage, and what comes after. */
const CHAPTERS: Record<string, unknown> = {
  c1: [
    speech('mara', 'Mara', 'You made it.'),
    ...(doc(
      choice('Look around', { target: 'deck', effects: 'trust += 1' }),
      choice('Leave'),
      paragraph('Fog.'),
      passage('deck', 'On deck'),
      paragraph('Salt.')
    ).content.toJSON() as unknown[]),
  ],
  c2: [paragraph('Morning.').toJSON()],
};

const SYNCED: SyncResult = {
  success: true,
  syncedDocuments: [],
  failedDocuments: [],
  syncedAssets: [],
  failedAssets: [],
  warnings: [],
};

describe('VisualNovelTabComponent', () => {
  let fixture: ComponentFixture<VisualNovelTabComponent>;
  let project: FakeProjectState;
  let documents: Record<string, unknown>;
  let notFetched: Set<string>;
  let params: BehaviorSubject<ReturnType<typeof convertToParamMap>>;
  let exporter: MockProxy<NovelExportService>;
  let pictures: MockProxy<NovelPicturesService>;
  let dialogs: MockProxy<DialogGatewayService>;
  let navigation: MockProxy<ElementNavigationService>;
  let presence: MockProxy<PresenceService>;
  let sync: MockProxy<ProjectSyncService>;

  const element = () => fixture.nativeElement as HTMLElement;
  const all = <T extends HTMLElement = HTMLElement>(id: string) =>
    Array.from(document.querySelectorAll<T>(`[data-testid="${id}"]`));
  function get<T extends HTMLElement = HTMLElement>(id: string, index = 0): T {
    const found = all<T>(id)[index];
    if (!found) throw new Error(`No ${id} at ${index}`);
    return found;
  }
  const textOf = (id: string) =>
    all(id).map(e => (e.textContent ?? '').replaceAll(/\s+/g, ' ').trim());
  const config = () =>
    TestBed.inject(VisualNovelService).novel('novel')!.config;
  const variables = (): Partial<NovelVariable>[] => config().variables;

  async function settle(): Promise<void> {
    // Building, loading pictures and drawing follow on each other.
    const round = async () => {
      fixture.detectChanges();
      await new Promise(resolve => setTimeout(resolve));
    };
    await round();
    await round();
    await round();
    fixture.detectChanges();
  }
  async function click(id: string, index = 0): Promise<void> {
    get(id, index).click();
    await settle();
  }
  async function enter(
    id: string,
    value: string,
    { index = 0, type = 'change' } = {}
  ): Promise<void> {
    const field = get<HTMLInputElement | HTMLSelectElement>(id, index);
    field.value = value;
    field.dispatchEvent(new Event(type, { bubbles: true }));
    await settle();
  }

  /** Open the tab on a novel with these settings, on one of its views. */
  async function open(
    settings: Partial<NovelConfig> = {},
    view = 'map'
  ): Promise<void> {
    project.elements.set([
      novelWith({
        chapters: ['c1', 'c2'],
        variables: [variable('trust', 'number', 'Trust')],
        ...settings,
      }),
      conversationElement('c1', 'Arrival'),
      conversationElement('c2', 'Morning'),
      conversationElement('c3', 'Spare'),
      novelElement('mara', ElementType.Worldbuilding, 'Mara Quill'),
    ]);
    fixture = TestBed.createComponent(VisualNovelTabComponent);
    document.body.append(element());
    await settle();
    if (view !== 'map') await click(`novel-view-${view}`);
  }

  beforeEach(() => {
    // jsdom has no layout, so it has nothing to scroll.
    Element.prototype.scrollIntoView ??= () => undefined;
    project = new FakeProjectState();
    documents = { ...CHAPTERS };
    notFetched = new Set();
    params = new BehaviorSubject(convertToParamMap({ tabId: 'novel' }));
    exporter = mock<NovelExportService>();
    exporter.playerStrings.mockReturnValue(STRINGS);
    pictures = mock<NovelPicturesService>();
    pictures.urls.mockImplementation(references =>
      Promise.resolve(Object.fromEntries(references.map(r => [r, `blob:${r}`])))
    );
    dialogs = mock<DialogGatewayService>();
    navigation = mock<ElementNavigationService>();
    presence = mock<PresenceService>();
    sync = mock<ProjectSyncService>();
    sync.syncDocuments.mockResolvedValue(SYNCED);
    const worldbuilding = mock<WorldbuildingService>();
    worldbuilding.getIdentityData.mockResolvedValue({});
    TestBed.configureTestingModule({
      imports: [VisualNovelTabComponent, translocoTestProvider()],
      providers: [
        { provide: ProjectStateService, useValue: project },
        {
          provide: DocumentService,
          useValue: {
            isKnownHere: (id: string) =>
              Promise.resolve(!notFetched.has(id.split(':')[2])),
            getDocumentContent: (id: string) =>
              Promise.resolve(documents[id.split(':')[2]] ?? []),
          },
        },
        { provide: ProjectSyncService, useValue: sync },
        { provide: WorldbuildingService, useValue: worldbuilding },
        { provide: ElementNavigationService, useValue: navigation },
        { provide: NovelPicturesService, useValue: pictures },
        { provide: NovelExportService, useValue: exporter },
        { provide: DialogGatewayService, useValue: dialogs },
        { provide: PresenceService, useValue: presence },
        { provide: LoggerService, useValue: mock<LoggerService>() },
        { provide: ActivatedRoute, useValue: { paramMap: params } },
      ],
    }).overrideComponent(VisualNovelTabComponent, {
      remove: {
        imports: [DocumentBreadcrumbsComponent, TabPresenceIndicatorComponent],
      },
      add: { schemas: [NO_ERRORS_SCHEMA] },
    });
  });

  afterEach(() => element().remove());

  describe('the tab', () => {
    it('sums the story up and says who is looking at it', async () => {
      await open();
      expect(element().querySelector('.bar__facts')?.textContent).toContain(
        '2 chapters'
      );
      expect(presence.setActiveLocation).toHaveBeenLastCalledWith({
        kind: 'visual-novel',
        elementId: 'novel',
      });
      fixture.destroy();
      expect(presence.setActiveLocation).toHaveBeenLastCalledWith(null);
    });

    it('walks its views with the arrow keys', async () => {
      await open();
      const press = async (id: string, key: string) => {
        get(id).dispatchEvent(new KeyboardEvent('keydown', { key }));
        await settle();
      };
      await press('novel-view-map', 'ArrowRight');
      expect(document.activeElement).toBe(get('novel-view-state'));
      expect(get('novel-view-state').ariaSelected).toBe('true');
      await press('novel-view-state', 'ArrowLeft');
      await press('novel-view-map', 'ArrowLeft');
      expect(document.activeElement).toBe(get('novel-view-play'));
      await press('novel-view-play', 'a');
      expect(document.activeElement).toBe(get('novel-view-play'));
    });

    it('fetches and reads the chapters again when asked', async () => {
      await open();
      expect(sync.syncDocuments).toHaveBeenCalledOnce();
      expect(textOf('novel-card')[0]).not.toContain('Changed');
      documents['c1'] = [paragraph('Changed.').toJSON()];
      await click('novel-refresh');
      expect(textOf('novel-card')[0]).toContain('Changed');
      expect(sync.syncDocuments).toHaveBeenCalledTimes(2);
    });

    it('fetches a chapter that is added, and only that one', async () => {
      await open();
      sync.syncDocuments.mockClear();
      sync.syncDocuments.mockImplementation(() => {
        documents['c3'] = [paragraph('From elsewhere.').toJSON()];
        return Promise.resolve(SYNCED);
      });
      TestBed.inject(VisualNovelService).update('novel', before => ({
        ...before,
        chapters: [...before.chapters, 'c3'],
      }));
      await settle();
      expect(sync.syncDocuments).toHaveBeenCalledExactlyOnceWith(['c3'], false);
      expect(textOf('novel-card').join()).toContain('From elsewhere');
    });

    it('shows fetched text even when the novel changed meanwhile', async () => {
      let arrive = () => {};
      sync.syncDocuments.mockImplementation(
        () =>
          new Promise(resolve => {
            arrive = () => {
              documents['c1'] = [paragraph('Newer.').toJSON()];
              resolve(SYNCED);
            };
          })
      );
      await open();
      TestBed.inject(VisualNovelService).update('novel', before => ({
        ...before,
        title: 'Low Water',
      }));
      await settle();
      arrive();
      await settle();
      expect(textOf('novel-card')[0]).toContain('Newer');
    });

    it('waits for text that has not been fetched yet, then says it is missing', async () => {
      notFetched.add('c2');
      let give: () => void = () => {};
      sync.syncDocuments.mockImplementation(
        () =>
          new Promise(
            (_resolve, reject) => (give = () => reject(new Error('offline')))
          )
      );
      await open();
      expect(all('novel-issues-toggle')).toHaveLength(0);
      give();
      await settle();
      expect(textOf('novel-open-chapter')).toEqual(['Arrival', 'Morning']);
      await click('novel-issues-toggle');
      expect(textOf('novel-issue').join()).toContain('isn’t on this device');
    });

    it('asks again for pictures that were not there yet', async () => {
      pictures.urls.mockResolvedValue({});
      documents['c1'] = [
        step('background', { src: 'media://sky.png' }).toJSON(),
      ];
      await open();
      pictures.urls.mockClear();
      await click('novel-refresh');
      expect(pictures.urls).toHaveBeenCalledWith(['media://sky.png']);
    });

    it('stores the field being typed in when the page goes away', async () => {
      await open({}, 'look');
      const field = element().querySelector<HTMLInputElement>('input')!;
      field.focus();
      field.value = 'Low Water';
      const state = vi.spyOn(document, 'visibilityState', 'get');
      document.dispatchEvent(new Event('visibilitychange'));
      expect(config().title).toBe('');
      state.mockReturnValue('hidden');
      document.dispatchEvent(new Event('visibilitychange'));
      state.mockRestore();
      expect(config().title).toBe('Low Water');
    });

    it('comes back to the view it was left on', async () => {
      await open({}, 'cast');
      fixture.destroy();
      element().remove();
      fixture = TestBed.createComponent(VisualNovelTabComponent);
      document.body.append(element());
      await settle();
      expect(get('novel-view-cast').ariaSelected).toBe('true');
    });

    it('does not read again for changes that are not its own', async () => {
      await open();
      documents['c1'] = [paragraph('Changed.').toJSON()];
      project.elements.update(elements => [
        ...elements,
        novelElement('juno', ElementType.Worldbuilding, 'Juno'),
      ]);
      await settle();
      expect(textOf('novel-card')[0]).not.toContain('Changed');
    });

    it('lists what is wrong and goes there', async () => {
      documents['c2'] = [
        passage('hold', 'The hold').toJSON(),
        step('jump', { target: 'nowhere' }).toJSON(),
        step('set', { effects: 'coal += 1' }).toJSON(),
      ];
      await open();
      await click('novel-issues-toggle');
      all('novel-issue')
        .find(e => e.textContent?.includes('nowhere'))
        ?.click();
      expect(navigation.openElement).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'c2' })
      );
      expect(TestBed.inject(VisualNovelService).pendingPlace()).toEqual({
        elementId: 'c2',
        passageId: 'hold',
      });

      // An unknown variable can be made on the spot.
      await click('novel-define-variable');
      expect(variables().map(({ name }) => name)).toEqual(['trust', 'coal']);
      expect(all('novel-variable')).toHaveLength(2);
    });

    it('makes a variable from a label written in the text', async () => {
      documents['c2'] = [choice('I am {Reader’s name}').toJSON()];
      await open();
      await click('novel-issues-toggle');
      await click('novel-define-variable');
      expect(variables().at(-1)).toMatchObject({
        name: 'readers_name',
        label: 'Reader’s name',
      });
    });

    it('has no complaints about a story that is not begun', async () => {
      await open({ chapters: [] });
      expect(all('novel-issues-toggle')).toHaveLength(0);
      await click('novel-view-play');
      expect(all('novel-play-empty')).toHaveLength(1);
      await click('novel-view-cast');
      expect(all('novel-cast-member')).toHaveLength(0);
    });
  });

  describe('the map', () => {
    it('draws the chapters with their passages and endings', async () => {
      await open();
      expect(textOf('novel-open-chapter')).toEqual(['Arrival', 'Morning']);
      expect(all('novel-card').map(card => card.dataset['id'])).toEqual([
        'c1',
        'c1#deck',
        'c2',
      ]);
      expect(all('novel-ending')).toHaveLength(1);
    });

    it('opens and plays the place of a card', async () => {
      await open();
      get('novel-card-open', 1).click();
      expect(TestBed.inject(VisualNovelService).pendingPlace()).toEqual({
        elementId: 'c1',
        passageId: 'deck',
      });
      await click('novel-card-play', 1);
      expect(get('novel-view-play').ariaSelected).toBe('true');
      expect(get<HTMLSelectElement>('novel-start-from').value).toBe('c1#deck');
    });

    it('zooms within limits', async () => {
      await open();
      const presses = async (id: string) => {
        let count = 0;
        while (!get<HTMLButtonElement>(id).disabled && count < 20) {
          get(id).click();
          fixture.detectChanges();
          count++;
        }
        await settle();
        return count;
      };
      expect(await presses('novel-zoom-in')).toBe(1);
      expect(await presses('novel-zoom-out')).toBe(4);
    });

    it('moves chapters and takes them out, keeping the text', async () => {
      await open();
      await click('novel-chapter-menu', 0);
      expect(get<HTMLButtonElement>('novel-chapter-up').disabled).toBe(true);
      await click('novel-chapter-down');
      expect(config().chapters).toEqual(['c2', 'c1']);

      await click('novel-chapter-menu', 0);
      all('novel-chapter-remove').at(-1)?.click();
      await settle();
      expect(config().chapters).toEqual(['c1']);
      expect(project.elements().some(({ id }) => id === 'c2')).toBe(true);
    });

    it('adds a conversation of the project, or a new one', async () => {
      await open();
      await click('novel-add-chapter');
      await click('novel-add-existing');
      expect(textOf('novel-existing-chapter').join()).toContain('Spare');
      await click('novel-existing-chapter');
      expect(config().chapters).toEqual(['c1', 'c2', 'c3']);

      await click('novel-add-chapter');
      all('novel-new-chapter').at(-1)?.click();
      await settle();
      expect(config().chapters).toHaveLength(4);
      expect(navigation.openElement).toHaveBeenCalledWith(
        expect.objectContaining({ name: 'Chapter 4' })
      );
      // Its name says which one it is already.
      const lanes = textOf('novel-lane');
      expect(lanes[2]).toContain('Chapter 3');
      expect(lanes[3].match(/Chapter 4/g)).toHaveLength(1);
    });

    it('starts the story with its first chapter', async () => {
      await open({ chapters: [] });
      await click('novel-first-chapter');
      expect(config().chapters).toHaveLength(1);
      expect(all('novel-lane')).toHaveLength(1);
    });

    it('keeps the place of a chapter that was deleted', async () => {
      await open({ chapters: ['c1', 'gone'] });
      expect(all('novel-lane')).toHaveLength(2);
      expect(all('novel-open-chapter')).toHaveLength(1);
    });
  });

  describe('state', () => {
    it('adds a variable under a name for conditions', async () => {
      await open({}, 'state');
      await enter('novel-new-variable', 'Met the captain', { type: 'input' });
      await enter('novel-new-type', 'flag');
      await click('novel-add-variable');
      expect(variables().at(-1)).toMatchObject({
        name: 'met_the_captain',
        label: 'Met the captain',
        type: 'flag',
        initial: false,
      });
      expect(get<HTMLInputElement>('novel-new-variable').value).toBe('');
    });

    it('does not take a name twice', async () => {
      await open({}, 'state');
      await enter('novel-new-variable', 'Trust', { type: 'input' });
      expect(get<HTMLButtonElement>('novel-add-variable').disabled).toBe(true);
      get('novel-add-variable').closest('form')?.requestSubmit?.();
      expect(variables()).toHaveLength(1);
    });

    it('changes what a variable is called, is and starts with', async () => {
      await open({}, 'state');
      await enter('novel-variable-label', ' Her trust ');
      await enter('novel-variable-initial', '3');
      get<HTMLInputElement>('novel-variable-shown').click();
      await settle();
      expect(variables()[0]).toMatchObject({
        name: 'trust',
        label: 'Her trust',
        initial: 3,
        shown: true,
      });

      await enter('novel-variable-type', 'text');
      expect(variables()[0]).toMatchObject({ type: 'text', initial: '3' });
      await click('novel-variable-ask');
      expect(variables()[0].ask).toBe(true);

      // Only text can be asked for.
      await enter('novel-variable-type', 'flag');
      expect(variables()[0]).toMatchObject({ type: 'flag', ask: false });
      await enter('novel-variable-initial', 'true');
      expect(variables()[0].initial).toBe(true);
    });

    it('asks before deleting only what the story uses', async () => {
      await open(
        { variables: [variable('trust', 'number'), variable('coal', 'flag')] },
        'state'
      );
      await click('novel-variable-delete', 1);
      expect(dialogs.openConfirmationDialog).not.toHaveBeenCalled();
      expect(variables().map(({ name }) => name)).toEqual(['trust']);

      dialogs.openConfirmationDialog.mockResolvedValueOnce(false);
      await click('novel-variable-delete');
      expect(variables()).toHaveLength(1);
      dialogs.openConfirmationDialog.mockResolvedValueOnce(true);
      await click('novel-variable-delete');
      expect(variables()).toHaveLength(0);
    });

    it('can only be read by a reader', async () => {
      await open({}, 'state');
      project.canWrite.set(false);
      await settle();
      expect(all('novel-add-variable')).toHaveLength(0);
      expect(get<HTMLInputElement>('novel-variable-label').disabled).toBe(true);
    });
  });

  describe('cast', () => {
    const mara = () => config().cast.find(({ key }) => key === 'id:mara');

    it('sets how a speaker looks and where they stand', async () => {
      await open({}, 'cast');
      expect(textOf('novel-cast-member')[0]).toContain('Mara Quill');
      await enter('novel-side', 'right');
      await enter('novel-color', '#112233');
      pictures.pick.mockResolvedValueOnce('media://mara.png');
      await click('novel-choose-portrait');
      expect(mara()).toMatchObject({
        side: 'right',
        color: '#112233',
        portrait: 'media://mara.png',
      });
      expect(get('novel-choose-portrait').querySelector('img')?.src).toBe(
        'blob:media://mara.png'
      );

      pictures.pick.mockResolvedValueOnce(null);
      await click('novel-choose-portrait');
      expect(mara()?.portrait).toBe('media://mara.png');
      await click('novel-clear-portrait');
      expect(mara()?.portrait).toBe('');
    });

    it('collects expressions', async () => {
      await open({}, 'cast');
      pictures.pick.mockResolvedValueOnce(null);
      await click('novel-add-expression');
      expect(mara()).toBeUndefined();
      pictures.pick.mockResolvedValueOnce('media://smile.png');
      await click('novel-add-expression');
      await enter('novel-expression-name', ' smiling ');
      expect(mara()?.expressions).toEqual([
        { name: 'smiling', image: 'media://smile.png' },
      ]);

      pictures.pick.mockResolvedValueOnce('media://grin.png');
      get('novel-expression').querySelector('button')?.click();
      await settle();
      expect(mara()?.expressions[0].image).toBe('media://grin.png');
      await click('novel-expression-remove');
      expect(mara()?.expressions).toEqual([]);
    });

    it('says who the reader is', async () => {
      await open({}, 'cast');
      const options = Array.from(
        get<HTMLSelectElement>('novel-protagonist').options
      ).map(({ value }) => value);
      expect(options).toEqual(['', 'name:you', 'id:mara']);
      await enter('novel-protagonist', 'id:mara');
      expect(config().protagonist).toBe('id:mara');
    });
  });

  describe('look', () => {
    const preview = () =>
      element().querySelector('app-novel-player')?.shadowRoot?.textContent;

    it('changes the title screen, with a preview', async () => {
      await open({}, 'look');
      expect(preview()).toContain('The Harbour');
      await enter('novel-title', 'Low Water');
      expect(config().title).toBe('Low Water');
      expect(preview()).toContain('Low Water');
    });

    it('changes the look, keeping only what differs from the theme', async () => {
      await open({}, 'look');
      await click('novel-theme-horror');
      expect(config().look).toEqual(createNovelLook('horror'));
      expect(all('novel-look-reset').length > 0).toBe(false);

      await enter('novel-accent', '#445566');
      await enter('novel-textFont', 'vt323');
      await click('novel-choices-row');
      await click('novel-effects');
      const own = {
        ...createNovelLook('horror'),
        accent: '#445566',
        textFont: 'vt323',
        choices: 'row',
        effects: false,
      };
      expect(config().look).toEqual(own);
      await click('novel-choices-list');
      expect(config().look.choices).toBe('');

      // Looking at another theme does not lose the changes to this one.
      await click('novel-theme-noir');
      expect(config().look).toEqual(createNovelLook('noir'));
      await click('novel-theme-horror');
      expect(config().look).toEqual({ ...own, choices: '' });
      await click('novel-look-reset');
      expect(config().look).toEqual(createNovelLook('horror'));
    });

    it('warns when the words would be hard to read', async () => {
      await open({}, 'look');
      expect(all('novel-hard-to-read').length > 0).toBe(false);
      await enter('novel-textColor', '#eeeeee');
      expect(all('novel-hard-to-read').length > 0).toBe(true);
      await enter('novel-textColor', '#000000');
      await enter('novel-boxOpacity', '20');
      expect(config().look.boxOpacity).toBe(20);
      expect(all('novel-hard-to-read').length > 0).toBe(true);
      await enter('novel-boxOpacity', '96');
      expect(config().look.boxOpacity).toBeNull();
    });

    it('keeps the place in the preview, and the focus on the setting', async () => {
      await open({}, 'look');
      const inPreview = (id: string) =>
        element()
          .querySelector('app-novel-player')!
          .shadowRoot!.querySelector<HTMLElement>(`[data-testid="${id}"]`);
      inPreview('novel-start')!.click();
      expect(inPreview('novel-chapter')).not.toBeNull();
      get('novel-theme-comic').focus();
      await click('novel-theme-comic');
      expect(inPreview('novel-player')!.dataset['theme']).toBe('comic');
      expect(inPreview('novel-chapter')).not.toBeNull();
      expect(document.activeElement).toBe(get('novel-theme-comic'));
    });

    it('takes a picture for the title and lets go of it', async () => {
      await open({}, 'look');
      pictures.pick.mockResolvedValueOnce(null);
      await click('novel-choose-cover');
      expect(config().cover).toBe('');
      pictures.pick.mockResolvedValueOnce('media://pier.jpg');
      await click('novel-choose-cover');
      expect(config().cover).toBe('media://pier.jpg');
      await click('novel-clear-cover');
      expect(config().cover).toBe('');
    });
  });

  describe('play', () => {
    const inPlayer = (id: string) =>
      Array.from(
        element()
          .querySelector('app-novel-player')!
          .shadowRoot!.querySelectorAll<HTMLElement>(`[data-testid="${id}"]`)
      );

    it('plays from a passage and shows the state beside it', async () => {
      await open({}, 'play');
      expect(inPlayer('novel-start')).toHaveLength(1);
      await enter('novel-start-from', 'c1#deck');
      expect(inPlayer('novel-start')).toHaveLength(0);
      expect(inPlayer('novel-line').length).toBeGreaterThan(0);
      expect(textOf('novel-live-state')).toEqual(['Trust0']);

      await enter('novel-start-from', '');
      expect(inPlayer('novel-start')).toHaveLength(1);
    });

    it('starts again from the same place', async () => {
      await open({}, 'play');
      await enter('novel-start-from', 'c1');
      const stage = element().querySelector('app-novel-player')!.shadowRoot!;
      const before = stage.querySelector('[data-testid="novel-player"]');
      await click('novel-restart');
      const after = stage.querySelector('[data-testid="novel-player"]');
      expect(after).not.toBe(before);
      expect(get<HTMLSelectElement>('novel-start-from').value).toBe('c1');
    });

    it('does not start over when the same story is read again', async () => {
      await open({}, 'play');
      const stage = element().querySelector('app-novel-player')!.shadowRoot!;
      const before = stage.querySelector('[data-testid="novel-player"]');
      await click('novel-refresh');
      expect(stage.querySelector('[data-testid="novel-player"]')).toBe(before);
    });
  });
});
