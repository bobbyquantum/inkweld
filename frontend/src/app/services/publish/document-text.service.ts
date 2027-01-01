import { inject, Injectable } from '@angular/core';
import { TranslocoService } from '@jsverse/transloco';

import { LoggerService } from '../core/logger.service';
import { DocumentService } from '../project/document.service';
import { ProjectStateService } from '../project/project-state.service';
import { flattenConversation } from './conversation-publish';
import { blocksOf, type DocumentNode, isPrinted } from './document-node';
import { nestHeadings } from './nested-headings';
import { smartenDocument } from './typography';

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

  private typeset(
    stored: unknown,
    { typography, headingLevel }: DocumentTextOptions
  ): DocumentNode[] {
    const flat = flattenConversation(
      stored,
      id =>
        this.projectState.elements().find(element => element.id === id)?.name
    );
    const smart = typography ? smartenDocument(flat, typography) : flat;
    return blocksOf(headingLevel ? nestHeadings(smart, headingLevel) : smart);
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
