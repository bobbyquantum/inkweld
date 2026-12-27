---
id: relationships
title: Relationships
description: Define and visualize semantic connections between story elements.
sidebar_position: 3
---

import ThemedImage from '@site/src/components/ThemedImage';

# Relationships

Relationships define meaningful connections between your story elements—family ties, alliances, ownership, or spatial connections. [Element references](./element-references) are also relationships, automatically created when you mention an element in a document.

## Manual vs. Automatic Relationships

| Feature       | Element References (@mentions)               | Manual Relationships                |
| ------------- | -------------------------------------------- | ----------------------------------- |
| **Creation**  | Automatic when typing `@`                    | Explicit via dialog                 |
| **Display**   | Inline links in text                         | Listed in the Relationships section |
| **Backlinks** | Yes, on the referenced worldbuilding element | Yes, with inverse label             |
| **Types**     | Generic "references"                         | Familial, Social, Spatial, etc.     |

## Quick Start

1. Open any worldbuilding element
2. Open the **Relationships** section in the element navigation
3. Click **"Add Relationship"** at the top of the section
4. Select a relationship type (e.g., "Parent of", "Sibling", "Located in")
5. Search and select the target element
6. Optionally add a note (it is saved with the relationship, but the app doesn't show it afterwards)
7. Click **Add Relationship**

The dialog walks you through three steps: **1. Select Relationship Type**, **2. Select Target Element**, and **3. Add Note (Optional)**. Under the type you pick, it shows how the target will see the link (for example _Target will see this as: Child of_).

## The Relationships Section

When you open a worldbuilding element, the Relationships section shows all connections for that element.

### Panel Structure

- **Add Relationship** button at the top
- **Relationship type sections** (e.g., "Parent of", "Child of", "Sibling")
  - Each type expands/collapses independently
  - Shows count of relationships in that category
  - Lists all relationships of that type

### Relationship Cards

Each relationship displays as a card showing:

- **Element icon** based on the element's template
- **Element name** as a clickable link
- A **more options** (⋮) menu with **Go to element** and, for relationships you created from this element, **Remove relationship**

Click any relationship card to navigate directly to that element.

## Bidirectional Nature

When you create a relationship, it appears on **both** elements:

- **Outgoing**: Shows on the source element with the primary label
- **Incoming (Backlink)**: Shows on the target element with the inverse label

**Example**: If you mark "Marcus" as the **Parent** of "Elena":

- On Marcus's page, you see the outgoing relationship, labelled **Parent of**.
- On Elena's page, you see the incoming backlink, labelled **Child of**.

## Relationship Types

All relationship types are defined per-project in Project Settings. Projects made from the **Novel**, **Worldbuilding** and **Tabletop RPG** templates start with more than 50 types. The **Script** demo has a few, and an **Empty Project** has none.

Two types are created automatically the first time you use them: **Pinned on canvas** (shown on the other element as **Has pin**) when you link a canvas pin to an element, and **Mapped area on canvas** (shown as **Has mapped area**) when you link a shape as a region. They appear alongside your own types and show which [maps](./interactive-maps) an element is placed on. In the same way, marking a document as a scene creates the **POV character** and **Set in** types.

### Template-managed relationship types

When a template has a **Relationship** field (for example a **Mother** field on a Character), Inkweld creates a matching relationship type for it automatically. These types appear in the list with a **Template field** badge and have no Edit, Duplicate or Delete buttons: they're managed by the template field, so to change one, edit the field in the template. See [Relationship Fields](./elements#relationship-fields).

<ThemedImage
  src="/img/features/relationships-tab-overview"
  alt="Relationship types in Project Settings"
/>

### Creating a Relationship Type

1. Go to **Project Settings** → **Relationships**
2. Click **New Type** (the search box beside it filters the list)
3. Use the full editor to configure the type (see below)
4. Click **Create** to save the type

### Editing a Relationship Type

Click the **Edit** (pencil) button on any type to open the full editor with all existing values pre-filled, change what you need, then click **Save**.

<ThemedImage
  src="/img/features/relationships-edit-dialog"
  alt="Full relationship type editor dialog"
/>

### Relationship Type Editor

The editor lets you configure every aspect of a relationship type:

| Field                              | Description                                                                                                                                                                                                    |
| ---------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Name** (forward label)           | Primary (outgoing) label, read as "source _name_ target", e.g. "Parent of", "Mentor of", "Located in"                                                                                                          |
| **Inverse label**                  | Backlink label shown on the target element, e.g. "Child of", "Student of"                                                                                                                                      |
| **Show inverse label**             | Toggle whether backlinks appear on the target element                                                                                                                                                          |
| **Category**                       | Organises types for sorting: Family, Social, Professional, Location, Timeline, Ownership, Political, Structure, Conflict, Religious, Biological, Scholarly, Magical, Economic, Transport, References, or Other |
| **Icon**                           | Choose from a grid of Material icons                                                                                                                                                                           |
| **Color**                          | Choose from 16 preset colors (same palette as Tags)                                                                                                                                                            |
| **Source — allowed element types** | Which element schemas can use this relationship as the source. Toggle "Any element type" for no restriction, or select specific types.                                                                         |
| **Source — max relationships**     | Optional cap on how many of this type a source element can have. Adding one more replaces the oldest.                                                                                                          |
| **Target — allowed element types** | Which element schemas can be the target. Same options as source.                                                                                                                                               |
| **Target — max relationships**     | Optional cap on the target side. Once a target has that many, it is no longer offered for this type.                                                                                                           |

### Duplicating a Relationship Type

Click the **Duplicate** button on any type. The full editor opens pre-filled with the original type's data (name gets a "(Copy)" suffix). Modify anything you need, then click **Create** to save the copy.

### Deleting a Relationship Type

Click the **Delete** button on the type and confirm. Deleting a type does not remove existing relationships that use it, but they disappear from the Relationships section of both elements, because there is no type to list them under.

### Common Patterns

| Category     | Primary → Inverse                                                   |
| ------------ | ------------------------------------------------------------------- |
| Family       | Parent of ↔ Child of, Sibling ↔ Sibling of, Spouse ↔ Spouse of      |
| Social       | Friend ↔ Friend of, Rival ↔ Rival of, Ally ↔ Ally of                |
| Professional | Mentor of ↔ Student of, Employer of ↔ Works for, Leader of ↔ Led by |
| Location     | Located in ↔ Contains, Adjacent to ↔ Adjacent to                    |
| Ownership    | Owns ↔ Owned by, Created ↔ Created by, Wields ↔ Wielded by          |

## Multiple Relationships

An element can have many relationships of different types. Each type gets its own collapsible section in the Relationships panel.

## Managing Relationships

### Deleting Relationships

To remove a relationship:

1. Find the relationship card in the Relationships section
2. Open its **⋮** menu and choose **Remove relationship**

The relationship is removed immediately, with no confirmation step, and disappears from both elements. Backlinks (incoming relationships) can only be removed from the element that created them.

### Elements in the Trash

When you move an element to the [Trash](../organizing/documents#the-trash), its relationships are kept, and the panel shows **(in the Trash)** after its name. Restore the element and they work as before.

### Changing a Relationship

To change a relationship's type or target:

1. Remove the existing relationship
2. Create a new one with the correct type and target
