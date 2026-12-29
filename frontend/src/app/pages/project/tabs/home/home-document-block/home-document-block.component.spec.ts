import { provideZonelessChangeDetection, signal } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { type Element, ElementType } from '@inkweld/index';
import { DocumentSyncState } from '@models/document-sync-state';
import { PublicProjectContextService } from '@services/core/public-project-context.service';
import { SetupService } from '@services/core/setup.service';
import { MediaSyncService } from '@services/local/media-sync.service';
import { DocumentService } from '@services/project/document.service';
import { ElementNavigationService } from '@services/project/element-navigation.service';
import { ProjectStateService } from '@services/project/project-state.service';
import { HtmlGeneratorService } from '@services/publish/html-generator.service';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { translocoTestProvider } from '../../../../../../testing/transloco-test-provider';
import { HomeDocumentBlockComponent } from './home-document-block.component';

const STORED = [
  { type: 'paragraph', content: [{ type: 'text', text: 'Hello' }] },
];
const BLANK = [{ type: 'paragraph' }, { type: 'heading', content: [] }];

describe('HomeDocumentBlockComponent', () => {
  const start = {
    id: 'start',
    name: 'Start',
    type: ElementType.Item,
  } as Element;
  const ann = {
    id: 'ann',
    name: 'Ann',
    type: ElementType.Worldbuilding,
  } as Element;

  const documents = {
    getDocumentContent: vi.fn(),
    syncDocumentToServer: vi.fn(),
    getConnectedDocumentIds: vi.fn(),
  };
  const generator = {
    resetRenderState: vi.fn(),
    setElementRefResolver: vi.fn(),
    documentHtml: vi.fn<HtmlGeneratorService['documentHtml']>(),
  };
  const isDocumentUnavailable = vi.fn();
  const openElement = vi.fn();
  const getMode = vi.fn();
  const publicLink = signal(false);
  const syncState = signal(DocumentSyncState.Synced);
  const mediaSyncVersion = signal(0);
  let fixture: ComponentFixture<HomeDocumentBlockComponent>;

  beforeEach(() => {
    vi.resetAllMocks();
    documents.getDocumentContent.mockResolvedValue(STORED);
    documents.syncDocumentToServer.mockResolvedValue(undefined);
    documents.getConnectedDocumentIds.mockReturnValue([]);
    generator.documentHtml.mockResolvedValue('<p>Hello</p>');
    isDocumentUnavailable.mockResolvedValue(false);
    getMode.mockReturnValue('local');
    publicLink.set(false);
    syncState.set(DocumentSyncState.Synced);
    TestBed.configureTestingModule({
      imports: [translocoTestProvider(), HomeDocumentBlockComponent],
      providers: [
        provideZonelessChangeDetection(),
        provideRouter([]),
        {
          provide: ProjectStateService,
          useValue: {
            project: signal({ username: 'ann', slug: 'novel' }),
            elements: signal([start, ann]),
            isDocumentUnavailable,
            getSyncState: syncState,
          },
        },
        { provide: DocumentService, useValue: documents },
        { provide: ElementNavigationService, useValue: { openElement } },
        {
          provide: MediaSyncService,
          useValue: { mediaSyncVersion },
        },
        { provide: SetupService, useValue: { getMode } },
        {
          provide: PublicProjectContextService,
          useValue: { active: publicLink },
        },
      ],
    }).overrideComponent(HomeDocumentBlockComponent, {
      set: {
        providers: [{ provide: HtmlGeneratorService, useValue: generator }],
      },
    });
    fixture = TestBed.createComponent(HomeDocumentBlockComponent);
    fixture.componentRef.setInput('element', start);
  });

  const settle = async () => {
    await fixture.whenStable();
    // Loading isn't tracked by whenStable(): let its promises run.
    await new Promise(resolve => setTimeout(resolve));
    await fixture.whenStable();
    return fixture.nativeElement as HTMLElement;
  };

  it('shows the text stored on this device', async () => {
    const root = await settle();
    expect(root.querySelector('app-home-rich-text')?.innerHTML).toBe(
      '<p>Hello</p>'
    );
    expect(documents.getDocumentContent).toHaveBeenCalledWith(
      'ann:novel:start'
    );
    expect(documents.syncDocumentToServer).not.toHaveBeenCalled();
  });

  it('refreshes from the server once it has been fetched', async () => {
    getMode.mockReturnValue('server');
    let finish = () => {};
    documents.syncDocumentToServer.mockReturnValue(
      new Promise<void>(resolve => (finish = resolve))
    );
    const root = await settle();
    expect(root.textContent).toContain('Hello');

    generator.documentHtml.mockResolvedValue('<p>Newer</p>');
    finish();
    await settle();
    expect(root.textContent).toContain('Newer');
    expect(documents.syncDocumentToServer).toHaveBeenCalledTimes(1);
  });

  it('keeps the local text when the server cannot be reached', async () => {
    getMode.mockReturnValue('server');
    documents.syncDocumentToServer.mockRejectedValue(new Error('offline'));
    expect((await settle()).textContent).toContain('Hello');
  });

  it('waits for a connection before fetching', async () => {
    getMode.mockReturnValue('server');
    syncState.set(DocumentSyncState.Local);
    await settle();
    expect(documents.syncDocumentToServer).not.toHaveBeenCalled();

    syncState.set(DocumentSyncState.Synced);
    await settle();
    expect(documents.syncDocumentToServer).toHaveBeenCalledTimes(1);
  });

  it('does not call a document empty when fetching it failed', async () => {
    getMode.mockReturnValue('server');
    isDocumentUnavailable.mockResolvedValue(true);
    documents.getDocumentContent.mockResolvedValue(BLANK);
    documents.syncDocumentToServer.mockImplementation(() => {
      // The attempt leaves an empty local copy behind.
      isDocumentUnavailable.mockResolvedValue(false);
      return Promise.reject(new Error('closed'));
    });
    const root = await settle();
    await settle();
    expect(
      root.querySelector('[data-testid="home-document-unavailable"]')
    ).toBeTruthy();
  });

  it('shows the fetched text when media arrives during the fetch', async () => {
    getMode.mockReturnValue('server');
    let finish = () => {};
    documents.syncDocumentToServer.mockReturnValue(
      new Promise<void>(resolve => (finish = resolve))
    );
    documents.getDocumentContent.mockResolvedValue(BLANK);
    const root = await settle();
    mediaSyncVersion.update(version => version + 1);
    await settle();
    expect(root.textContent).toContain('Loading');

    documents.getDocumentContent.mockResolvedValue(STORED);
    finish();
    await settle();
    expect(root.textContent).toContain('Hello');
  });

  it.each(['open document', 'public link'])(
    'does not fetch for an %s',
    async reason => {
      getMode.mockReturnValue('server');
      if (reason === 'public link') publicLink.set(true);
      else {
        documents.getConnectedDocumentIds.mockReturnValue(['ann:novel:start']);
      }
      expect((await settle()).textContent).toContain('Hello');
      expect(documents.syncDocumentToServer).not.toHaveBeenCalled();
    }
  );

  it('says so when the document is empty', async () => {
    documents.getDocumentContent.mockResolvedValue(BLANK);
    const root = await settle();
    expect(root.querySelector('app-home-rich-text')).toBeNull();
    expect(root.querySelector('.note')).toBeTruthy();
  });

  it('does not call a document empty when it could not be read', async () => {
    generator.documentHtml.mockResolvedValue('');
    const root = await settle();
    expect(
      root.querySelector('[data-testid="home-document-unavailable"]')
    ).toBeTruthy();
  });

  it('does not read a document that is not on this device', async () => {
    isDocumentUnavailable.mockResolvedValue(true);
    const root = await settle();
    expect(
      root.querySelector('[data-testid="home-document-unavailable"]')
    ).toBeTruthy();
    expect(documents.getDocumentContent).not.toHaveBeenCalled();
  });

  it('shows only the beginning, with a button to the rest', async () => {
    generator.documentHtml.mockResolvedValue(
      `<p>${'a'.repeat(700)}</p><p>The end</p>`
    );
    fixture.componentRef.setInput('excerpt', true);
    const root = await settle();
    expect(root.textContent).not.toContain('The end');
    root
      .querySelector<HTMLElement>('[data-testid="home-document-open"]')
      ?.click();
    expect(openElement).toHaveBeenCalledWith(start);
  });

  it('gives element references an address in the project', async () => {
    await settle();
    const resolve = generator.setElementRefResolver.mock.lastCall?.[0] as (
      id: string
    ) => string | undefined;
    expect(resolve('ann')).toContain('/ann/novel/');
    expect(resolve('ann')).toMatch(/\/ann$/);
    expect(resolve('gone')).toBeUndefined();
  });
});
