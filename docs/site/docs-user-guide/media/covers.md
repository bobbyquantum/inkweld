---
id: covers
title: Project Covers
description: Add a cover image to your project.
sidebar_position: 2
---

# Project Covers

Each project can have a cover image that appears on your bookshelf and in exports.

## Setting a Cover

Open your project's **Home** tab and click the project card, which shows the cover, title and description. The edit project dialog opens with your current cover or a placeholder. You need write access to the project.

### Adding a Cover

These options are always available:

- **Upload Image** — Select a JPEG or PNG file from your device
- **Select from Library** — Choose from your media library
- **Design on Canvas** — Build the cover yourself (see [below](#designing-the-cover-on-a-canvas)). Not shown while a live cover is already linked

If AI is available to you, one more appears:

- **Generate with AI** — Create a cover using AI image generation

:::note
AI image generation is an optional feature. It needs a server profile, an administrator who has enabled it, and **Allow AI** chosen in your settings. See [AI Image Generation](./ai-generation).
:::

After selecting an image, a cropper appears to adjust it to the correct aspect ratio (1:1.6, optimized for 1600×2560px). Click **Apply**, then **Save** in the edit dialog.

### Designing the Cover on a Canvas

A cover can be a [canvas](../worldbuilding/canvas#frame-as-project-cover) element instead of an uploaded image. Choose **Design on Canvas** in the edit dialog (or **New element → Cover** in the project tree) to create a canvas with a cover-size frame that is linked as the project's **live cover**. Whatever you arrange inside the frame — images from your media library, text, shapes, drawings — is rendered to the cover image automatically about 15 seconds after you stop editing, so the bookshelf, the sidebar, other devices and your exports show the current design. Only the project's owner can replace the cover. If Inkweld is closed before that, or somebody else changed the canvas, the cover catches up the next time the owner opens the project.

The cover is only replaced when every image inside the frame is on the device that renders it. An image that was just added on another device can still be on its way; until it arrives, the cover stays as it was.

The edit dialog shows a **Live cover** card while a canvas is linked, with **Open canvas**, **Update now** (for the owner) and **Unlink**. Uploading, picking or generating an image while a live cover is linked unlinks it (you'll be asked first); the canvas itself is kept.

Any existing canvas frame can become the live cover from its **⋮** menu → **Use as live cover…**. For a one-off render that doesn't stay linked, use **Set as project cover…** instead.

### Removing a Cover

Click the delete button on the cover image in the edit dialog. The project will show a placeholder with its title instead.

## Covers in Exports

Your project cover is included when **Include cover image** is ticked in the Style section of a publish plan. EPUB and PDF exports carry it, and so does the landing page of a Website export; single-file HTML shows it on its Title Page when the plan includes **Frontmatter > Title Page**, and Markdown exports have no cover. For PDF and single-file HTML you can also tick **Cover fills the page edge to edge**, which puts the cover on a page of its own at the start. An EPUB always has a cover: if the project has none, Inkweld draws a default one from the title and author.

A cover that isn't on the device yet is fetched from the server when you publish. If that doesn't work, or a live cover can't be rendered there, the message after publishing tells you that the cover was left out or may be an earlier one.

## Worldbuilding Images

Characters, locations, and other worldbuilding elements can also have images via their identity panel. See [AI Image Generation](./ai-generation) for details on generating these (if enabled).
