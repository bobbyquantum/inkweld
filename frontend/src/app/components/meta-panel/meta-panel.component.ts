import {
  AccordionContent,
  AccordionGroup,
  AccordionPanel,
  AccordionTrigger,
} from '@angular/aria/accordion';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import { MatBadgeModule } from '@angular/material/badge';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MatTooltipModule } from '@angular/material/tooltip';
import { type AddRelationshipDialogData } from '@dialogs/add-relationship-dialog/add-relationship-dialog.component';
import { TooltipAriaLabelDirective } from '@directives/tooltip-aria-label.directive';
import { TranslocoModule, TranslocoService } from '@jsverse/transloco';
import { DialogGatewayService } from '@services/core/dialog-gateway.service';
import { ElementNavigationService } from '@services/project/element-navigation.service';
import { ProjectStateService } from '@services/project/project-state.service';
import {
  type ElementRelationship,
  RelationshipService,
  type RelationshipTypeDefinition,
} from '@services/relationship';
import { WorldbuildingService } from '@services/worldbuilding/worldbuilding.service';

import { type Element, ElementType } from '../../../api-client';
import { ElementRefService } from '../element-ref/element-ref.service';
import { type ElementRefTooltipData } from '../element-ref/element-ref-tooltip/element-ref-tooltip.component';

/**
 * Grouped relationships by type for display
 */
interface RelationshipGroup {
  /** The relationship type definition */
  type: RelationshipTypeDefinition;
  /** Relationships in this group */
  relationships: ElementRelationship[];
  /** Whether these are incoming (backlinks) or outgoing */
  isIncoming: boolean;
  /** Display label (type name or inverse label) */
  displayLabel: string;
}

/**
 * Meta panel with accordion sections for document metadata.
 * Includes relationship type panels and is extensible for future sections.
 * Toggle button is in the parent editor toolbar.
 */
@Component({
  selector: 'app-meta-panel',
  imports: [
    TooltipAriaLabelDirective,
    AccordionGroup,
    AccordionTrigger,
    AccordionPanel,
    AccordionContent,
    MatBadgeModule,
    MatButtonModule,
    MatIconModule,
    MatMenuModule,
    MatTooltipModule,
    TranslocoModule,
  ],
  templateUrl: './meta-panel.component.html',
  changeDetection: ChangeDetectionStrategy.Eager,
  styleUrl: './meta-panel.component.scss',
})
export class MetaPanelComponent {
  /** Document ID for snapshots and relationships */
  documentId = input.required<string>();

  /** Current element ID for relationships panel */
  elementId = input<string | null>(null);

  /** Whether the panel is open */
  isOpen = input<boolean>(false);

  /** Event emitted when panel open state changes */
  openChange = output<boolean>();

  /** Whether the panel is expanded (showing full content) vs collapsed (showing icons) */
  isExpanded = signal(false);

  private readonly relationshipService = inject(RelationshipService);
  private readonly projectState = inject(ProjectStateService);
  private readonly elementNavigation = inject(ElementNavigationService);
  private readonly elementRefService = inject(ElementRefService);
  private readonly worldbuildingService = inject(WorldbuildingService);
  private readonly dialogGateway = inject(DialogGatewayService);
  private readonly snackBar = inject(MatSnackBar);
  private readonly transloco = inject(TranslocoService);

  /** Whether the user may add and remove relationships. */
  protected readonly canWrite = this.projectState.canWrite;

  /** The effective element ID (elementId or documentId) */
  private readonly effectiveElementId = computed(() => {
    return this.elementId() || this.documentId();
  });

  /**
   * The normalized element ID for relationship matching.
   * Extracts the element ID from documentId format (username:slug:elementId).
   */
  private readonly normalizedElementId = computed(() => {
    const id = this.effectiveElementId();
    return this.extractElementId(id ?? '');
  });

  /** All relationships from the service */
  private readonly allRelationships = computed(() => {
    return this.relationshipService.relationships();
  });

  /** Outgoing relationships (from this element to others) */
  private readonly outgoingRelationships = computed(() => {
    const targetId = this.normalizedElementId();
    return this.allRelationships().filter(
      (r: ElementRelationship) => r.sourceElementId === targetId
    );
  });

  /** Incoming relationships (backlinks from other elements) */
  private readonly incomingRelationships = computed(() => {
    const targetId = this.normalizedElementId();
    return this.allRelationships().filter(
      (r: ElementRelationship) => r.targetElementId === targetId
    );
  });

  /** Count of outgoing relationships */
  outgoingCount = computed(() => this.outgoingRelationships().length);

  /** Count of incoming relationships */
  incomingCount = computed(() => this.incomingRelationships().length);

  /** Total count of all relationships */
  totalRelationshipsCount = computed(
    () => this.outgoingCount() + this.incomingCount()
  );

  /** All relationship types */
  private readonly allTypes = computed(() =>
    this.relationshipService.allTypes()
  );

  /** Elements map for resolving names */
  private readonly elements = computed(() => {
    return this.projectState.elements();
  });

  /** The current element (for getting schema type) */
  private readonly currentElement = computed(() => {
    const id = this.effectiveElementId();
    return this.elements().find(e => e.id === this.extractElementId(id));
  });

  /**
   * Relationships grouped by type for display.
   * Each group becomes its own expansion panel.
   */
  groupedRelationships = computed(() => {
    const outgoing = this.outgoingRelationships();
    const incoming = this.incomingRelationships();
    const types = this.allTypes();
    const groups: RelationshipGroup[] = [];

    // Group outgoing relationships by type
    const outgoingByType = new Map<string, ElementRelationship[]>();
    for (const rel of outgoing) {
      const typeId = rel.relationshipTypeId;
      if (!outgoingByType.has(typeId)) {
        outgoingByType.set(typeId, []);
      }
      outgoingByType.get(typeId)!.push(rel);
    }

    // Create groups for outgoing
    for (const [typeId, rels] of outgoingByType) {
      const typeDef = types.find(t => t.id === typeId);
      if (typeDef) {
        groups.push({
          type: typeDef,
          relationships: rels,
          isIncoming: false,
          displayLabel: this.outgoingLabel(typeDef),
        });
      }
    }

    // Group incoming relationships by type
    const incomingByType = new Map<string, ElementRelationship[]>();
    for (const rel of incoming) {
      const typeId = rel.relationshipTypeId;
      const typeDef = types.find(t => t.id === typeId);
      // Only show incoming if showInverse is true
      if (typeDef?.showInverse !== false) {
        if (!incomingByType.has(typeId)) {
          incomingByType.set(typeId, []);
        }
        incomingByType.get(typeId)!.push(rel);
      }
    }

    // Create groups for incoming (backlinks)
    for (const [typeId, rels] of incomingByType) {
      const typeDef = types.find(t => t.id === typeId);
      if (typeDef) {
        groups.push({
          type: typeDef,
          relationships: rels,
          isIncoming: true,
          displayLabel: typeDef.inverseLabel || `${typeDef.name} (backlink)`,
        });
      }
    }

    // Sort groups: outgoing first, then by display label
    groups.sort((a, b) => {
      if (a.isIncoming !== b.isIncoming) {
        return a.isIncoming ? 1 : -1;
      }
      return a.displayLabel.localeCompare(b.displayLabel);
    });

    return groups;
  });

  /**
   * The heading of a group of outgoing relationships. A mention in the
   * element's text is stored as "referenced in", which names it from the side
   * of the element that is mentioned.
   */
  private outgoingLabel(type: RelationshipTypeDefinition): string {
    return type.id === 'referenced-in'
      ? this.transloco.translate('relationships.metaPanel.mentions')
      : type.name;
  }

  /** Whether there are any relationships */
  hasRelationships = computed(() => this.groupedRelationships().length > 0);

  /**
   * Extract the element ID from a documentId or elementId
   */
  private extractElementId(id: string): string {
    const parts = id.split(':');
    if (parts.length === 3) {
      return parts[2];
    }
    return id;
  }

  /**
   * Get element by ID
   */
  getElement(elementId: string): Element | undefined {
    const actualElementId = this.extractElementId(elementId);
    return this.elements().find((e: Element) => e.id === actualElementId);
  }

  /**
   * Get display name for an element by ID. One in the Trash keeps its links,
   * so say where it is rather than call it unknown.
   */
  getElementName(elementId: string): string {
    const name = this.getElement(elementId)?.name;
    if (name) return name;

    const trashed = this.projectState
      .trashedElements()
      .get(this.extractElementId(elementId));
    return trashed
      ? this.transloco.translate('relationships.metaPanel.elementInTrash', {
          name: trashed.name,
        })
      : this.transloco.translate('relationships.metaPanel.unknownElement');
  }

  /**
   * Get icon for an element by ID.
   * For Worldbuilding elements, looks up the schema icon.
   */
  getElementIcon(elementId: string): string {
    const element = this.getElement(elementId);
    if (!element) return 'link';

    switch (element.type) {
      case ElementType.Folder:
        return 'folder';
      case ElementType.Item:
        return 'description';
      case ElementType.Worldbuilding:
        // Look up schema icon for worldbuilding elements
        if (element.schemaId) {
          const schema = this.worldbuildingService.getSchemaById(
            element.schemaId
          );
          if (schema?.icon) {
            return schema.icon;
          }
        }
        return 'category';
      default:
        return 'link';
    }
  }

  /**
   * Get the schema ID for an element.
   * For WORLDBUILDING elements, returns the schemaId.
   * For other elements, returns the element type.
   */
  private getElementSchema(element: Element): string {
    if (element.type === ElementType.Worldbuilding && element.schemaId) {
      return element.schemaId;
    }
    return element.type;
  }

  /**
   * Get a unique key for a relationship group
   */
  getGroupKey(group: RelationshipGroup): string {
    return `${group.type.id}-${group.isIncoming ? 'in' : 'out'}`;
  }

  /**
   * Navigate to the referenced element
   */
  navigateToElement(
    relationship: ElementRelationship,
    isIncoming: boolean
  ): void {
    const targetId = isIncoming
      ? relationship.sourceElementId
      : relationship.targetElementId;

    // Clear the hover preview before navigating: no mouseleave fires when a
    // row is clicked, and the shared tooltip would otherwise follow the user
    // to the next page.
    this.elementRefService.hideTooltip();

    const element = this.getElement(targetId);
    if (element) {
      this.elementNavigation.openElement(element);
    }
  }

  /**
   * Get enhanced tooltip for a relationship group.
   * Shows the relationship type label and up to 3 element names,
   * plus "and X more..." if there are additional elements.
   */
  getGroupTooltip(group: RelationshipGroup): string {
    const maxToShow = 3;
    const elementNames = group.relationships.slice(0, maxToShow).map(rel => {
      const targetId = group.isIncoming
        ? rel.sourceElementId
        : rel.targetElementId;
      return this.getElementName(targetId);
    });

    const remaining = group.relationships.length - maxToShow;
    let tooltip = `${group.displayLabel}:\n${elementNames.join('\n')}`;

    if (remaining > 0) {
      tooltip += `\n...and ${remaining} more`;
    }

    return tooltip;
  }

  /**
   * Open the add relationship dialog
   */
  async openAddRelationshipDialog(): Promise<void> {
    if (!this.canWrite()) return;
    const currentElement = this.currentElement();
    const sourceSchema = currentElement
      ? this.getElementSchema(currentElement)
      : undefined;

    const dialogData: AddRelationshipDialogData = {
      sourceElementId: this.effectiveElementId(),
      sourceSchemaType: sourceSchema,
    };

    const result =
      await this.dialogGateway.openAddRelationshipDialog(dialogData);
    if (!result) return;
    if (this.isLinked(result.targetElementId, result.relationshipTypeId)) {
      this.snackBar.open(
        this.transloco.translate('relationships.metaPanel.alreadyLinked'),
        this.transloco.translate('snackbar.close'),
        { duration: 4000 }
      );
      return;
    }
    if (
      !this.relationshipService.isTargetFull(
        result.targetElementId,
        result.relationshipTypeId
      )
    ) {
      // Store relationships against the bare element id so they match every
      // consumer that filters by sourceElementId (tree, fields, chart).
      this.enforceSourceMaxCount(result.relationshipTypeId);
      this.relationshipService.addRelationship(
        this.normalizedElementId(),
        result.targetElementId,
        result.relationshipTypeId,
        { note: result.note }
      );
    }
  }

  /** Whether this element already has this relationship to the target. */
  private isLinked(targetElementId: string, typeId: string): boolean {
    return this.outgoingRelationships().some(
      r =>
        r.targetElementId === targetElementId && r.relationshipTypeId === typeId
    );
  }

  /**
   * Whether a relationship can be removed from here. A backlink belongs to
   * the element at its other end, unless that one is gone.
   */
  protected canRemove(rel: ElementRelationship, isIncoming: boolean): boolean {
    if (!this.canWrite()) return false;
    return (
      !isIncoming ||
      (!this.getElement(rel.sourceElementId) &&
        !this.projectState
          .trashedElementIds()
          .has(this.extractElementId(rel.sourceElementId)))
    );
  }

  /**
   * Enforce the source endpoint's maxCount before adding a relationship of
   * the given type. When the source element already has the maximum number
   * of outgoing relationships of this type, the oldest ones are removed so
   * the new one fits (e.g. a single-valued "Mother" field replaces the
   * previous value instead of duplicating).
   */
  private enforceSourceMaxCount(relationshipTypeId: string): void {
    const typeDef = this.relationshipService
      .allTypes()
      .find(t => t.id === relationshipTypeId);
    const maxCount = typeDef?.sourceEndpoint?.maxCount;
    if (!maxCount || maxCount <= 0) return;

    const sourceId = this.normalizedElementId();
    const existing = this.relationshipService
      .relationships()
      .filter(
        r =>
          r.sourceElementId === sourceId &&
          r.relationshipTypeId === relationshipTypeId
      )
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));

    const slotsNeeded = 1;
    const overflow = existing.length - (maxCount - slotsNeeded);
    if (overflow <= 0) return;

    existing
      .slice(0, overflow)
      .forEach(r => this.relationshipService.removeRelationship(r.id));
  }

  /**
   * Delete a relationship
   */
  deleteRelationship(
    relationship: ElementRelationship,
    event: MouseEvent
  ): void {
    event.stopPropagation();
    this.relationshipService.removeRelationship(relationship.id);
  }

  /**
   * Show tooltip for an element on hover
   */
  showTooltipForElement(elementId: string, event: MouseEvent): void {
    const element = this.getElement(elementId);
    if (!element) return;

    const listItem = event.currentTarget as HTMLElement;
    const rect = listItem.getBoundingClientRect();
    const tooltipData: ElementRefTooltipData = {
      elementId: element.id,
      elementType: element.type,
      displayText: element.name,
      originalName: element.name,
      position: {
        x: rect.left,
        y: rect.bottom + 4,
      },
    };

    this.elementRefService.showTooltip(tooltipData);
  }

  /**
   * Hide tooltip on mouse leave
   */
  hideTooltip(): void {
    this.elementRefService.hideTooltip();
  }

  /**
   * Toggle the panel open/closed state
   */
  toggle(): void {
    this.openChange.emit(!this.isOpen());
  }

  /**
   * Open the panel
   */
  open(): void {
    if (!this.isOpen()) {
      this.openChange.emit(true);
    }
  }

  /**
   * Close the panel
   */
  close(): void {
    if (this.isOpen()) {
      this.openChange.emit(false);
    }
  }

  /**
   * Toggle between expanded and collapsed states
   */
  toggleExpanded(): void {
    this.isExpanded.set(!this.isExpanded());
  }

  /**
   * Get a summary text for the relationships tooltip
   */
  getRelationshipsSummary(): string {
    const total = this.totalRelationshipsCount();
    if (total === 0) {
      return 'No relationships';
    }
    const outgoing = this.outgoingCount();
    const incoming = this.incomingCount();
    const parts: string[] = [];
    if (outgoing > 0) {
      parts.push(`${outgoing} outgoing`);
    }
    if (incoming > 0) {
      parts.push(`${incoming} incoming`);
    }
    return parts.join(', ');
  }
}
