---
id: ai-generation
title: AI Image Generation
description: Create images using AI (optional feature).
sidebar_position: 3
---

import ThemedImage from '@site/src/components/ThemedImage';

# AI Image Generation

:::caution[Off by default]
AI image generation is an **optional feature**. The **Generate with AI** option appears only when your server administrator has turned AI on, and you have chosen **Allow AI** in **Settings → General**. See [No AI or Allow AI](../ai-mcp/ai-preference).
:::

## Opening the Generator

You can generate images from:

- **Media tab** — Click **Add media** in the header, then **Generate with AI**
- **Project cover** — Click "Generate with AI" in the edit project dialog
- **Worldbuilding images** — Click the image in the identity panel, then "Generate with AI"
- **Documents** — Click **Insert image** in the editor toolbar, then "Generate with AI"

## Generation Steps

The dialog has three steps:

### 1. Context (Optional)

Select up to four worldbuilding elements to include as context. For each element, toggle what to send to the AI:

- **Reference** — Include the element's existing image, if it has one, so that a character keeps their looks. Not every model can use it: the next step says so under **Model Profile**
- **Description** — Include the description text
- **Data** — Include structured field data

This helps the AI understand your characters, locations, etc. You can skip this step if you prefer to write your prompt from scratch.

The next step fills the prompt in with the descriptions and data. What you take out of it there isn't sent. If you write a prompt of your own instead, the descriptions and data go along beside it. All of it goes to the AI provider your administrator has configured, so turn off here what you don't want shared.

<ThemedImage
  src="/img/features/image-generation-dialog"
  alt="The Context step of the image generation dialog, with an Add Element button and room for up to four worldbuilding elements"
/>

### 2. Prompt

Configure your generation:

| Field             | Description                                                                                                                                        |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Model Profile** | Which AI model to use (configured by admin). You can only choose when there is more than one                                                       |
| **Prompt**        | What you want the image to show, up to 16,000 characters. Starts filled in from the elements you selected, with a line for each fact               |
| **Size**          | Image dimensions, from the sizes the model profile supports. If your administrator added custom sizes, a profile may refuse one it doesn't support |
| **Count**         | How many images to generate (1, 2, or 4)                                                                                                           |

Depending on the model profile, you may also see **Quality** (OpenAI) or a **Negative Prompt** (Stable Diffusion and ComfyUI).

Below the prompt you can:

- **Copy prompt** to use it in another image tool.
- **Improve with AI** to have your server's text model rewrite it as an image prompt. The button appears only when AI text features are set up on your server.
- **Fill in again** to replace what you wrote with the text for the elements you selected.
- **Undo** to get your own text back after either of them, as long as you haven't changed the new one.

If image generation isn't set up yet, you can still write, improve and copy the prompt here. Only **Generate** is missing.

Where an image provider, a model profile or the text model is missing, the dialog says so. Administrators get a link to the setting, which opens in a new tab; the dialog offers what they set up when they come back to it. Everyone else is told to ask their administrator.

When you go back and select other elements, a prompt you haven't touched changes with them. One you have edited stays as it is.

<ThemedImage
  src="/img/features/image-generation-prompt"
  alt="The Prompt step, showing the model profile picker, a written prompt, and the Size and Count selectors"
/>

### 3. Generate

Click **Generate**. Progress is shown in the dialog. You can click **Close (Continue in Background)** and carry on working — the job runs in the background and completed images appear in your media library.

When generation completes, select an image from the results and click **Use Selected Image**. If you asked for several and some couldn't be made, a line above them says how many are missing and why.

## Background Jobs

While the images are being made, you can close the dialog. A message tells you when they are in the media library, or why there are none. How long it takes depends on the model and options.

The top of the media tab shows them under **AI images**. An image that couldn't be made stays there:

- **Try Again** opens the generator with the same prompt and options.
- **Remove** takes it off the list.

If your device has no room for a finished image, make some room and click **Save again**. Do that before you close or reload Inkweld: the list isn't kept.

## If It's Not Working

- **No Generate with AI option**: Check that you have chosen **Allow AI** in **Settings → General** and that you are using a server profile. If so, ask your administrator whether AI is turned on.
- **Generation failed**: Check your connection, or the AI service may be temporarily unavailable.
- **Content Moderated**: The provider's content filter stopped the image. Change the prompt, or choose another **Model Profile**.
- **A message about reference images**: The model takes fewer of them than you turned on, or can't use one of them. Go back to **Context** and turn **Reference** off where the message says so.
- **Poor results**: Be more specific in your prompt. Results vary each generation.

:::note
AI image generation requires a server connection and is not available with a Browser or Cloud Sync profile.
:::
