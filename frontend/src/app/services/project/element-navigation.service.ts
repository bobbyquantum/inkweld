import { inject, Injectable } from '@angular/core';
import { Router } from '@angular/router';
import type { NewElementDialogData } from '@dialogs/new-element-dialog/new-element-dialog.component';
import type { Element, ElementType } from '@inkweld/index';
import type { ElementTypeSchema } from '@models/schema-types';
import { projectRouteCommands } from '@utils/tab-route';
import { isWorldbuildingType } from '@utils/worldbuilding.utils';

import { PublicProjectContextService } from '../core/public-project-context.service';
import { ProjectStateService } from './project-state.service';

/**
 * Maps an element's type to the route segment used in project URLs, e.g.
 * `/:username/:slug/<typeRoute>/:elementId`.
 *
 * Folders -> `folder`, worldbuilding elements -> `worldbuilding`, and so on.
 * Anything else (regular documents/items) falls back to `document`.
 */
export function typeRouteForElement(type: ElementType | string): string {
  const t = String(type);
  if (t === 'FOLDER') return 'folder';
  if (t === 'RELATIONSHIP_CHART') return 'relationship-chart';
  if (t === 'CANVAS') return 'canvas';
  if (t === 'TIMELINE') return 'timeline';
  if (isWorldbuildingType(t)) return 'worldbuilding';
  return 'document';
}

/**
 * Single source of truth for "open this element in a tab and navigate to its
 * route". Previously this logic was duplicated in at least four places
 * (project-tree, project component, home tab, breadcrumb flyout).
 *
 * Calling `openElement` performs both halves atomically:
 *   1. registers the element as an open tab via `ProjectStateService.openDocument`
 *   2. navigates the router to `/:username/:slug/<typeRoute>/:elementId`
 *
 * Both are needed: only the tab bar follows a tab that was merely selected,
 * and a phone, a pop-out window and a desktop without tabs have none.
 *
 * If no project is loaded the navigation step is skipped (the tab is still
 * opened) so callers don't need to defensively guard for project presence
 * themselves.
 */
@Injectable({ providedIn: 'root' })
export class ElementNavigationService {
  private readonly projectState = inject(ProjectStateService);
  private readonly router = inject(Router);
  private readonly publicContext = inject(PublicProjectContextService);

  /**
   * Open `element` in a tab and navigate to its route. No-op when `element`
   * has no id. Navigation is skipped (but the tab is still opened) when no
   * project is loaded into `ProjectStateService`.
   */
  openElement(element: Element): void {
    if (!element?.id) return;

    this.projectState.openDocument(element);
    this.goTo(typeRouteForElement(element.type), element.id);
  }

  /** Ask for a new element, and open it once it is created. */
  async createAndOpen(
    parent?: Element,
    after?: Element,
    data?: NewElementDialogData
  ): Promise<void> {
    const created = await this.projectState.showNewElementDialog(
      parent,
      after,
      data
    );
    if (created) this.openElement(created);
  }

  /** Ask for a new folder, and open it once it is created. */
  async createFolderAndOpen(parent?: Element): Promise<void> {
    const created = await this.projectState.showNewFolderDialog(parent);
    if (created) this.openElement(created);
  }

  /** Open the editor of an element template, also of one still to be saved. */
  openTemplate(template: ElementTypeSchema): void {
    this.projectState.openSchemaEditor(template);
    this.goTo('schema', template.id);
  }

  private goTo(typeRoute: string, id: string): void {
    const project = this.projectState.project();
    if (!project?.username || !project?.slug) return;

    void this.router.navigate([
      ...projectRouteCommands(project, this.publicContext.active()),
      typeRoute,
      id,
    ]);
  }
}
