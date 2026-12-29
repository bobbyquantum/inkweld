import { inject, Injectable } from '@angular/core';
import { firstResultSequential } from '@inkweld/async';
import { type Element, ElementType } from '@inkweld/index';
import { TranslocoService } from '@jsverse/transloco';
import { type PublishPlan } from '@models/publish-plan';
import {
  countDirections,
  languageDirection,
  mainDirection,
  sumDirections,
  type TextDirection,
} from '@utils/text-direction';

import { LoggerService } from '../core/logger.service';
import { DocumentService } from '../project/document.service';
import { ProjectStateService } from '../project/project-state.service';
import { flattenConversation } from './conversation-publish';
import { withDirections } from './document-direction';
import {
  blocksOf,
  type DocumentNode,
  isPrinted,
  plainTextOf,
} from './document-node';
import { nestHeadings } from './nested-headings';
import { printedElements } from './plan-contents';
import { smartenDocument } from './typography';

/** So many words show which way a book is written. */
const ENOUGH_WORDS = 300;

export interface DocumentTextOptions {
  /** What a warning calls the document. */
  name: string;
  /** Language to typeset quotes and dashes for, or null to leave them as typed. */
  typography: string | null;
  /**
   * Level that its shallowest heading gets, when the document is printed under
   * a heading of its own.
   */
  headingLevel?: number;
  /**
   * Direction of the book, for a format that shows it: the blocks that differ
   * from it are marked.
   */
  direction?: TextDirection;
  /** Takes what the writer should know about the finished file. */
  warnings: string[];
}

/**
 * Prints the documents of a book for every generator, so that a chapter without
 * a text looks the same in all formats: the book says nothing about it, and the
 * writer is told by a warning.
 */
@Injectable({ providedIn: 'root' })
export class DocumentTextService {
  private readonly documents = inject(DocumentService);
  private readonly projectState = inject(ProjectStateService);
  private readonly transloco = inject(TranslocoService);
  private readonly logger = inject(LoggerService);

  /**
   * What `write` makes of the content of a document, or an empty text for one
   * in which nothing is written, or which can't be read.
   */
  async print(
    elementId: string,
    options: DocumentTextOptions,
    write: (content: DocumentNode[]) => string | Promise<string>
  ): Promise<string> {
    const { name, warnings } = options;
    const documentId = this.documentIdOf(elementId);
    try {
      const content = this.typeset(
        await this.documents.getDocumentContent(documentId),
        options
      );
      if (content.some(isPrinted)) return await write(content);
      warnings.push(this.warning('emptyDocument', name));
    } catch (error) {
      this.logger.warn('DocumentText', `Failed to print ${documentId}`, error);
      warnings.push(this.warning('unreadableDocument', name));
    }
    return '';
  }

  /**
   * The direction in which a book is written. Its language says it, but a new
   * plan says that the book is in English, and many never say anything else. So
   * the words count too: those of the titles, and of the text as many as it
   * takes to be sure.
   */
  async directionOf(plan: PublishPlan): Promise<TextDirection> {
    const { language, title } = plan.metadata;
    if (languageDirection(language) === 'rtl') return 'rtl';

    const elements = printedElements(plan, this.projectState.elements());
    let words = countDirections(title);
    await firstResultSequential(elements, async element => {
      const text = countDirections(await this.textOf(element));
      words = sumDirections([words, countDirections(element.name), text]);
      return words.ltr + words.rtl >= ENOUGH_WORDS || undefined;
    });
    return mainDirection(words, 'ltr');
  }

  private async textOf({ id, type }: Element): Promise<string> {
    if (type !== ElementType.Item) return '';
    try {
      const documentId = this.documentIdOf(id);
      const content = await this.documents.getDocumentContent(documentId);
      return blocksOf(content).map(plainTextOf).join('\n');
    } catch {
      return ''; // `print` tells the writer
    }
  }

  private typeset(
    stored: unknown,
    { typography, headingLevel, direction }: DocumentTextOptions
  ): DocumentNode[] {
    const flat = flattenConversation(
      stored,
      id =>
        this.projectState.elements().find(element => element.id === id)?.name
    );
    const smart = typography ? smartenDocument(flat, typography) : flat;
    const blocks = blocksOf(
      headingLevel ? nestHeadings(smart, headingLevel) : smart
    );
    return direction ? withDirections(blocks, direction) : blocks;
  }

  private warning(key: string, name: string): string {
    return this.transloco.translate(`publish.complete.${key}`, { name });
  }

  private documentIdOf(elementId: string): string {
    if (elementId.includes(':')) return elementId;
    const project = this.projectState.project();
    return project
      ? `${project.username}:${project.slug}:${elementId}`
      : elementId;
  }
}
