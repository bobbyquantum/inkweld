import { type NewElementDialogData } from '@dialogs/new-element-dialog/new-element-dialog.component';
import { type Element, ElementType } from '@inkweld/index';
import { DOCUMENT_ROLE_ICONS } from '@models/scene-metadata';
import { type AppCommand } from '@services/core/command-registry.service';

/**
 * What the project page's commands need from the page and its services.
 * Kept as plain functions so the commands can be tested without the page.
 */
export interface ProjectCommandHost {
  /** Whether the visitor may edit (create elements, take snapshots). */
  canWrite(): boolean;
  /** Read-only public link: no publishing, settings or snapshots. */
  isPublicView(): boolean;
  /** A popped-out single document has no sidebar. */
  isPopout(): boolean;
  /** Whether the activity tab exists (server project with activity on). */
  canShowActivity(): boolean;
  /** Element of the selected tab, if it is an element. */
  currentElement(): Element | undefined;
  /** Parent of an element, if it has one. */
  parentOf(element: Element): Element | undefined;
  /** Full `username:slug:elementId` of the selected document tab, else null. */
  currentDocumentId(): string | null;
  isZenMode(): boolean;
  canEnableZenMode(): boolean;
  toggleZenMode(): void;
  toggleSidebar(): void;
  goHome(): void;
  /** Go to the project home and start editing it. */
  customizeHome(): void;
  showMedia(): void;
  showPublishing(): void;
  showActivity(): void;
  showSettings(): void;
  showNewElementDialog(
    parent?: Element,
    after?: Element,
    data?: NewElementDialogData
  ): void;
  showNewFolderDialog(parent?: Element): void;
  openSnapshots(documentId: string, startWithCreate: boolean): void;
  openFindInDocument(): void;
}

/**
 * Where a new element goes: inside the selected folder, or right after the
 * selected element in its parent, like the sidebar's Create button.
 */
function placement(host: ProjectCommandHost): {
  parent?: Element;
  after?: Element;
} {
  const current = host.currentElement();
  if (!current) return {};
  if (current.type === ElementType.Folder || current.expandable) {
    return { parent: current };
  }
  return { parent: host.parentOf(current), after: current };
}

/**
 * The project page's commands, registered while the page is mounted.
 * Create commands need write access and are greyed out without it; document
 * commands need a document tab.
 */
export function buildProjectCommands(host: ProjectCommandHost): AppCommand[] {
  const notPublic = (): boolean => !host.isPublicView();
  const hasDocument = (): boolean => host.currentDocumentId() !== null;
  const create = (
    id: string,
    labelKey: string,
    icon: string,
    data?: NewElementDialogData
  ): AppCommand => ({
    id,
    labelKey,
    keywordsKey: 'app.commands.keywords.create',
    icon,
    category: 'create',
    visible: notPublic,
    enabled: () => host.canWrite(),
    run: () => {
      const { parent, after } = placement(host);
      host.showNewElementDialog(parent, after, data);
    },
  });

  return [
    create('project.newElement', 'app.commands.newElement', 'add'),
    create(
      'project.newScene',
      'app.commands.newScene',
      DOCUMENT_ROLE_ICONS.scene,
      {
        skipTypeSelection: true,
        preselectedType: ElementType.Item,
        preselectedPreset: 'scene',
      }
    ),
    create(
      'project.newNote',
      'app.commands.newNote',
      DOCUMENT_ROLE_ICONS.note,
      {
        skipTypeSelection: true,
        preselectedType: ElementType.Item,
        preselectedPreset: 'note',
      }
    ),
    create(
      'project.newWorldbuilding',
      'app.commands.newWorldbuilding',
      'public',
      {
        worldbuildingOnly: true,
      }
    ),
    {
      id: 'project.newFolder',
      labelKey: 'app.commands.newFolder',
      keywordsKey: 'app.commands.keywords.create',
      icon: 'create_new_folder',
      category: 'create',
      visible: notPublic,
      enabled: () => host.canWrite(),
      run: () => host.showNewFolderDialog(placement(host).parent),
    },
    {
      id: 'project.toggleZenMode',
      labelKey: 'app.commands.toggleZenMode',
      keywordsKey: 'app.commands.keywords.zen',
      icon: 'self_improvement',
      category: 'view',
      enabled: () => host.isZenMode() || host.canEnableZenMode(),
      run: () => host.toggleZenMode(),
    },
    {
      id: 'project.toggleSidebar',
      labelKey: 'app.commands.toggleSidebar',
      icon: 'view_sidebar',
      category: 'view',
      visible: () => !host.isPopout(),
      run: () => host.toggleSidebar(),
    },
    {
      id: 'project.takeSnapshot',
      labelKey: 'app.commands.takeSnapshot',
      keywordsKey: 'app.commands.keywords.snapshot',
      icon: 'add_a_photo',
      category: 'document',
      visible: notPublic,
      enabled: () => hasDocument() && host.canWrite(),
      run: () => {
        const documentId = host.currentDocumentId();
        if (documentId) host.openSnapshots(documentId, true);
      },
    },
    {
      id: 'project.openSnapshots',
      labelKey: 'app.commands.openSnapshots',
      keywordsKey: 'app.commands.keywords.snapshot',
      icon: 'history_edu',
      category: 'document',
      visible: notPublic,
      enabled: () => hasDocument() && host.canWrite(),
      run: () => {
        const documentId = host.currentDocumentId();
        if (documentId) host.openSnapshots(documentId, false);
      },
    },
    {
      id: 'project.findInDocument',
      labelKey: 'app.commands.findInDocument',
      keywordsKey: 'app.commands.keywords.find',
      icon: 'find_in_page',
      category: 'find',
      // The editor keymap binds Mod-f; outside the editor the browser's own
      // find applies.
      shortcuts: ['Mod-f'],
      shortcutBinding: 'display',
      enabled: hasDocument,
      run: () => host.openFindInDocument(),
    },
    {
      id: 'project.home',
      labelKey: 'app.commands.projectHome',
      icon: 'dashboard',
      category: 'navigation',
      run: () => host.goHome(),
    },
    {
      id: 'project.customizeHome',
      labelKey: 'app.commands.customizeHome',
      keywordsKey: 'app.commands.keywords.customizeHome',
      icon: 'dashboard_customize',
      category: 'navigation',
      visible: () => !host.isPublicView() && !host.isPopout(),
      enabled: () => host.canWrite(),
      run: () => host.customizeHome(),
    },
    {
      id: 'project.media',
      labelKey: 'app.commands.openMedia',
      keywordsKey: 'app.commands.keywords.media',
      icon: 'perm_media',
      category: 'navigation',
      run: () => host.showMedia(),
    },
    {
      id: 'project.publishing',
      labelKey: 'app.commands.openPublishing',
      keywordsKey: 'app.commands.keywords.publishing',
      icon: 'auto_stories',
      category: 'navigation',
      visible: notPublic,
      run: () => host.showPublishing(),
    },
    {
      id: 'project.activity',
      labelKey: 'app.commands.openActivity',
      icon: 'history',
      category: 'navigation',
      visible: () => host.canShowActivity(),
      run: () => host.showActivity(),
    },
    {
      id: 'project.settings',
      labelKey: 'app.commands.openProjectSettings',
      keywordsKey: 'app.commands.keywords.projectSettings',
      icon: 'settings',
      category: 'navigation',
      visible: notPublic,
      run: () => host.showSettings(),
    },
  ];
}
