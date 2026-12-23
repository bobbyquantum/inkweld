import { Location } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  signal,
  untracked,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { Router } from '@angular/router';
import { type Element } from '@inkweld/index';
import { TranslocoModule } from '@jsverse/transloco';
import { DocumentSyncState } from '@models/document-sync-state';
import { PublicProjectContextService } from '@services/core/public-project-context.service';
import { SetupService } from '@services/core/setup.service';
import { MediaSyncService } from '@services/local/media-sync.service';
import { DocumentService } from '@services/project/document.service';
import {
  ElementNavigationService,
  typeRouteForElement,
} from '@services/project/element-navigation.service';
import { ProjectStateService } from '@services/project/project-state.service';
import { HtmlGeneratorService } from '@services/publish/html-generator.service';
import { htmlExcerpt } from '@utils/html-excerpt';
import { projectRouteCommands } from '@utils/tab-route';

import { HomeRichTextComponent } from '../home-rich-text/home-rich-text.component';

/** How much text "show only the beginning" shows, at least. */
const EXCERPT_CHARS = 600;

type DocumentContent =
  | { kind: 'loading' | 'empty' | 'unavailable' }
  | { kind: 'ready'; html: string };

/**
 * The text of a document on the project home page: what is on this device
 * first, then again once the server's copy has been fetched.
 */
@Component({
  selector: 'app-home-document-block',
  imports: [HomeRichTextComponent, MatButtonModule, TranslocoModule],
  templateUrl: './home-document-block.component.html',
  styleUrl: './home-document-block.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  // Its own instance: the generator keeps state per run, and the shared one
  // may be in the middle of an export.
  providers: [HtmlGeneratorService],
})
export class HomeDocumentBlockComponent {
  private readonly projectState = inject(ProjectStateService);
  private readonly documentService = inject(DocumentService);
  private readonly generator = inject(HtmlGeneratorService);
  private readonly elementNavigation = inject(ElementNavigationService);
  private readonly mediaSync = inject(MediaSyncService);
  private readonly setupService = inject(SetupService);
  private readonly publicContext = inject(PublicProjectContextService);
  private readonly router = inject(Router);
  private readonly location = inject(Location);

  readonly element = input.required<Element>();
  readonly excerpt = input(false);

  private readonly content = signal<DocumentContent>({ kind: 'loading' });
  protected readonly state = computed(() => {
    const { kind } = this.content();
    // Nothing here yet, but the server may still have it.
    return kind !== 'ready' && this.fetching() === this.documentId()
      ? 'loading'
      : kind;
  });
  protected readonly elementLinks = signal<ReadonlyMap<string, string>>(
    new Map()
  );

  protected readonly text = computed(() => {
    const content = this.content();
    if (content.kind !== 'ready') return { html: '', truncated: false };
    return this.excerpt()
      ? htmlExcerpt(content.html, EXCERPT_CHARS)
      : { html: content.html, truncated: false };
  });

  /** `username:slug:elementId`, or null while no project is open. */
  private readonly documentId = computed(() => {
    const project = this.projectState.project();
    return project
      ? `${project.username}:${project.slug}:${this.element().id}`
      : null;
  });

  /** Document being fetched from the server. */
  private readonly fetching = signal<string | null>(null);

  /** Document last fetched, so showing it again doesn't fetch it again. */
  private fetchedId: string | null = null;

  /**
   * Document that is not on this device and could not be fetched. Trying
   * leaves an empty local copy behind, which would pass for an empty document.
   */
  private missingId: string | null = null;

  /** Number of the latest read; the result of an older one is dropped. */
  private latestRead = 0;

  constructor() {
    effect(() => {
      const documentId = this.documentId();
      // Images a media sync has just brought to this device can now show.
      this.mediaSync.mediaSyncVersion();
      if (documentId) untracked(() => void this.show(documentId));
    });
    effect(() => {
      const documentId = this.documentId();
      // Fetch only while connected; going online again tries again.
      const online =
        this.projectState.getSyncState() === DocumentSyncState.Synced;
      if (documentId && online) untracked(() => void this.fetch(documentId));
    });
  }

  protected open(): void {
    this.elementNavigation.openElement(this.element());
  }

  private async show(documentId: string): Promise<void> {
    const read = ++this.latestRead;
    const content = await this.read(documentId);
    if (read === this.latestRead) this.content.set(content);
  }

  private async fetch(documentId: string): Promise<void> {
    if (!this.shouldFetch(documentId)) return;
    this.fetchedId = documentId;
    this.fetching.set(documentId);
    const missing =
      this.missingId === documentId ||
      (await this.projectState.isDocumentUnavailable(this.element().id));
    try {
      await this.documentService.syncDocumentToServer(documentId);
      this.missingId = null;
    } catch {
      // Refused or cut off: what is on this device stays.
      this.fetchedId = null;
      if (missing) this.missingId = documentId;
    }
    if (this.documentId() !== documentId) return;
    await this.show(documentId);
    this.fetching.set(null);
  }

  /** An open document is already live, and a public link reads the server. */
  private shouldFetch(documentId: string): boolean {
    return (
      this.fetchedId !== documentId &&
      !this.publicContext.active() &&
      this.setupService.getMode() === 'server' &&
      !this.documentService.getConnectedDocumentIds().includes(documentId)
    );
  }

  private async read(documentId: string): Promise<DocumentContent> {
    const elementId = this.element().id;
    try {
      // Asked first: reading a document that isn't here would create an
      // empty local copy of it.
      if (
        this.missingId === documentId ||
        (await this.projectState.isDocumentUnavailable(elementId))
      ) {
        return { kind: 'unavailable' };
      }
      const stored = await this.documentService.getDocumentContent(documentId);
      if (!hasContent(stored)) return { kind: 'empty' };

      const links = new Map<string, string>();
      this.generator.resetRenderState();
      this.generator.setElementRefResolver(id => {
        const href = this.elementHref(id);
        if (href) links.set(href, id);
        return href;
      });
      const html = await this.generator.getDocumentContent(elementId);
      this.elementLinks.set(links);
      return { kind: 'ready', html };
    } catch {
      return { kind: 'unavailable' };
    }
  }

  /** Address of an element's tab, so its link can open in a new one. */
  private elementHref(elementId: string): string | undefined {
    const project = this.projectState.project();
    const element = this.projectState.elements().find(e => e.id === elementId);
    if (!project || !element) return undefined;
    const tree = this.router.createUrlTree([
      ...projectRouteCommands(project, this.publicContext.active()),
      typeRouteForElement(element.type),
      element.id,
    ]);
    return this.location.prepareExternalUrl(this.router.serializeUrl(tree));
  }
}

/** Whether a stored document holds any text, image or other content. */
function hasContent(node: unknown): boolean {
  if (Array.isArray(node)) return node.some(hasContent);
  if (typeof node !== 'object' || node === null) return false;
  const { type, content } = node as { type?: unknown; content?: unknown };
  if (content !== undefined) return hasContent(content);
  return type !== 'paragraph' && type !== 'heading';
}
