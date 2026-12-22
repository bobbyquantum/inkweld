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
  protected readonly state = computed(() => this.content().kind);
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

  /** Document last fetched from the server. */
  private fetchedId: string | null = null;

  constructor() {
    effect(onCleanup => {
      const documentId = this.documentId();
      // Images a media sync has just brought to this device can now show.
      this.mediaSync.mediaSyncVersion();
      if (!documentId) return;
      const run = { current: true };
      onCleanup(() => (run.current = false));
      untracked(() => void this.load(documentId, run));
    });
  }

  protected open(): void {
    this.elementNavigation.openElement(this.element());
  }

  private async load(
    documentId: string,
    run: { current: boolean }
  ): Promise<void> {
    const willFetch = this.shouldFetch(documentId);
    await this.render(documentId, run, willFetch);
    if (!willFetch || !run.current) return;

    this.fetchedId = documentId;
    try {
      await this.documentService.syncDocumentToServer(documentId);
    } catch {
      // Offline or refused: what is on this device stays.
    }
    await this.render(documentId, run, false);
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

  private async render(
    documentId: string,
    run: { current: boolean },
    fetching: boolean
  ): Promise<void> {
    const content = await this.read(documentId);
    if (!run.current) return;
    // Nothing here yet, but the server may still have it.
    const waiting = fetching && content.kind !== 'ready';
    this.content.set(waiting ? { kind: 'loading' } : content);
  }

  private async read(documentId: string): Promise<DocumentContent> {
    const elementId = this.element().id;
    try {
      // Asked first: reading a document that isn't here would create an
      // empty local copy of it.
      if (await this.projectState.isDocumentUnavailable(elementId)) {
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
