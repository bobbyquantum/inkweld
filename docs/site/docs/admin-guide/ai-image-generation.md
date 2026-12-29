---
title: AI Image Generation Setup
description: Configure AI image generation providers for your instance.
sidebar_position: 5
---

import ThemedImage from '@site/src/components/ThemedImage';

# AI Image Generation Setup

AI image generation is an optional feature. When enabled, users can generate images for project covers, character portraits, and other visuals.

For how users interact with this feature, see the [User Guide: AI Image Generation](/user-guide/media/ai-generation).

## Supported Providers

| Provider                  | Requirements                                              |
| ------------------------- | --------------------------------------------------------- |
| **OpenAI**                | OpenAI API key                                            |
| **OpenRouter**            | OpenRouter API key                                        |
| **Fal.ai**                | Fal.ai API key                                            |
| **Stable Diffusion**      | Self-hosted AUTOMATIC1111 WebUI with `--api` flag         |
| **ComfyUI**               | Self-hosted ComfyUI                                       |
| **Open WebUI**            | Set up as **OpenAI Compatible**, see [below](#open-webui) |
| **Cloudflare Workers AI** | Cloudflare Account ID + API Token                         |

## Configuration

Image generation is set up on two admin pages: **Admin → AI Providers** holds the API keys, and **Admin → AI Images** holds the on/off switch and the model profiles users pick from.

<ThemedImage
  src="/img/features/admin-ai-settings"
  alt="The AI Images admin page, with the Enable Image Generation switch above the Image Model Profiles list"
/>

### Global Toggle

**Enable Image Generation** controls whether the feature is available to users. When disabled, no generation buttons appear in the UI.

### Image Model Profiles

Profiles define which AI models users can choose from. Each profile wraps a provider + model combination. A profile card shows its provider and model, whether it accepts an input image, and its supported sizes; use the switch to hide a profile from users without deleting it, or the pencil and trash buttons to edit or delete it.

<ThemedImage
  src="/img/features/admin-ai-image-profiles"
  alt="Image model profile cards, each showing provider and model, image-input support, supported sizes, and an enable switch with edit and delete buttons"
/>

To create a profile:

1. Click **Create Profile**
2. Fill in **Name** (what users see) and an optional **Description**
3. Pick a **Provider**, then choose the model (see below)
4. Set the capability switches and sizes
5. Click **Create Profile** (or **Save Changes** when editing)

<ThemedImage
  src="/img/features/admin-ai-image-profile-dialog"
  alt="The Create Image Profile dialog with name, description, provider, capability switches and supported sizes"
/>

Which fields appear depends on the provider:

| Field                                  | Applies to                             | What it does                                                                                                                                                                                                                     |
| -------------------------------------- | -------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Model Type**                         | Fal.ai                                 | **Text to Image** or **Image to Image**. Choose it first; it filters the model list and sets **Supports Image Input**.                                                                                                           |
| **Model**                              | OpenAI, OpenRouter, Fal.ai, Workers AI | OpenAI suggests its own models; for another server with the same API, type the model ID that server uses. The others search the provider's live model list (use the refresh button if it is empty or your API key just changed). |
| **Workflow**                           | ComfyUI                                | The workflow to draw with, what Inkweld fills in and its model files, see [below](#comfyui).                                                                                                                                     |
| **Model ID**                           | Stable Diffusion                       | Typed in by hand: the model identifier from your Stable Diffusion API.                                                                                                                                                           |
| **Enabled**                            | All                                    | Whether users can pick the profile. Same switch as on the profile card.                                                                                                                                                          |
| **Supports Image Input**               | All except OpenRouter and ComfyUI      | Lets users attach reference images. OpenRouter and a ComfyUI workflow say so themselves.                                                                                                                                         |
| **Custom Resolutions**                 | All except OpenRouter                  | Stored with the profile, but has no effect yet: users still pick a listed size.                                                                                                                                                  |
| **Aspect Ratio Only**                  | All except OpenRouter                  | For models that accept an aspect ratio (such as 16:9) rather than pixel dimensions; the size list then shows ratios.                                                                                                             |
| **Supported Sizes** / **Default Size** | All except OpenRouter                  | Sizes users can choose, as `1024x1024`, and the one pre-selected. OpenRouter models use fixed aspect ratios, configured automatically.                                                                                           |
| **Sort Order**                         | All                                    | Lower numbers appear first in the user's profile list.                                                                                                                                                                           |
| **Advanced: Model Config JSON**        | All except ComfyUI                     | Provider-specific options as a JSON object, for example `{"quality": "hd", "style": "vivid"}`.                                                                                                                                   |

The server enforces a profile's sizes, for the app and for direct API calls. A profile with no size list accepts only its default size, `auto`, an aspect ratio, or up to 4 megapixels (2048×2048). In the admin API, leave `supportedSizes` out when you create the profile (or set it to `null` in an update) for that: an empty array counts as a list with nothing in it, so any size a request sends is refused, and so is the profile's default. A `quality` set in **Model Config JSON** can't be changed by the person generating.

Each account can send 60 generation requests an hour through the app or the image API. Requests that fail count too. How the hour is measured depends on the server, see [rate limits](../developer/api.md#rate-limiting).

### Custom Image Sizes

The **Custom Image Sizes** card on **Admin → AI Images** adds your own entries to the sizes people see when they generate an image with a profile that uses pixel sizes. They don't extend a profile's own list: if the profile has **Supported Sizes**, add the size there too (for example `1600x2560`), or the server refuses it. Give each one a name, and a width and height from 256 to 4096 pixels, click **Add Custom Size**, then **Save Custom Sizes**.

### Provider Setup

On **Admin → AI Providers**, expand a provider card and add your API key to enable it.

| Provider         | API Key Source                                                                                                                  |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| OpenAI           | [platform.openai.com/api-keys](https://platform.openai.com/api-keys)                                                            |
| OpenRouter       | [openrouter.ai/keys](https://openrouter.ai/keys)                                                                                |
| Fal.ai           | [fal.ai/dashboard/keys](https://fal.ai/dashboard/keys)                                                                          |
| ComfyUI          | Self-hosted — enter its address, such as `http://localhost:8188`. A key is only needed for a proxy that asks for a bearer token |
| Stable Diffusion | Self-hosted — enter your WebUI endpoint URL                                                                                     |
| Workers AI       | [dash.cloudflare.com](https://dash.cloudflare.com) — Account ID + [API Token](https://dash.cloudflare.com/profile/api-tokens)   |

The Inkweld server makes the requests, so a self-hosted address has to be reachable from there. From inside a Docker container `localhost` is the container itself: use the host's address or the other container's name.

### ComfyUI

1. On **Admin → AI Providers**, add the endpoint of your ComfyUI server to the **ComfyUI** card.
2. On **Admin → AI Images**, create a profile with the provider **ComfyUI**.
3. Get your workflow running in ComfyUI and save it there with **File → Export (API)**. The normal export and **Save** write another format, which Inkweld can't use.
4. Choose **Upload workflow** and pick that file.
5. Check **What Inkweld fills in**. Inkweld finds the inputs by following the workflow back from the image it saves; correct what it got wrong, or connect what it left empty. It warns about an input that the saved image doesn't use.

| Filled in             | With                                                                                                                                                                    | If you leave it empty                                                          |
| --------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| **Prompt**            | The author's prompt                                                                                                                                                     | The profile can't be saved                                                     |
| **Negative prompt**   | What the author wants to avoid; the workflow's own text if the author writes nothing. Models that run at a guidance (`cfg`) of 1, such as most turbo models, ignore it. | Authors don't get the field                                                    |
| **Width**, **Height** | The size the author picked                                                                                                                                              | Authors can't pick a size, and the workflow's own applies                      |
| **Seed**              | A new seed for each image                                                                                                                                               | A request for several images gives one                                         |
| **Reference image**   | The picture of the first element with **Reference** on, uploaded to ComfyUI for a **Load Image** node. Every request needs one.                                         | Authors can't attach one, and the workflow keeps the picture it was saved with |

You can connect one value to several inputs, for example a prompt to both encoders of an SDXL workflow.

**Model files** lists every file the workflow loads: the diffusion model or checkpoint, text encoders, VAE and LoRAs. Choose from what your ComfyUI server has; a file it lacks is marked. To use the same workflow with another model, create a second profile and choose another file there.

Inkweld replaces the whole value of an input. To keep text of your own around the prompt, write it in ComfyUI with `%prompt%` in it, such as `ink drawing of %prompt%`, before you export the workflow.

The workflow has to end in a **Save Image** node. ComfyUI gets only the prompt as the author sees it, not the raw data of the selected elements. A request may take up to 10 minutes.

ComfyUI has no accounts of its own. Keep it on your internal network, or behind a proxy that asks for a key.

### Open WebUI

Open WebUI passes images on to the engine it is set up with (ComfyUI, AUTOMATIC1111 and others) through an API compatible with OpenAI's:

1. In Open WebUI, turn on image generation in its admin settings and create an API key for an account that may generate images.
2. In Inkweld, on **Admin → AI Providers**, set the endpoint of the **OpenAI Compatible** card to `http://your-open-webui:3000/api/v1` and add that API key.
3. On **Admin → AI Images**, create a profile with the provider **OpenAI Compatible** and type the image model's ID as Open WebUI shows it.

The same endpoint serves Open WebUI's chat models, so Auto-Review and **Improve with AI** in the image dialog use it too. There is one endpoint and one key for this provider: it is either OpenAI or your own server.

### Prompts without image generation

Once the [AI kill switch](./ai-kill-switch.md) is off, **Generate with AI** appears for everyone who allows AI, even with no provider or profile set up. Authors can then build a prompt from their characters and places and copy it into another tool, and the dialog says what is missing to generate images. If [AI text features](../configuration.md#ai-features) are on, they can also have it rewritten by the text model. Choose the model on **Admin → AI Text**.

To keep these prompts on your own server, set its endpoint on the **OpenAI Compatible** card and choose **OpenAI Compatible** as the default text provider. Every request then goes to that endpoint, whatever the model is called, and without a model chosen it uses the Auto-Review model. With any other default provider, or without an endpoint of your own, the model's name decides: names with a slash go to OpenRouter, `claude…` to Anthropic and `gpt…` or `o1…` to the **OpenAI Compatible** provider. All others go to the default provider.

## Environment Variables

Providers can be configured via environment variables, except on Cloudflare Workers, which don't read them. A key or setting saved in the admin panel takes precedence.

```bash
AI_IMAGE_ENABLED=true

# OpenAI (or any OpenAI-compatible API)
AI_IMAGE_OPENAI_ENABLED=true
OPENAI_API_KEY=sk-...
# OPENAI_API_BASE=https://your-compatible-endpoint/v1

# OpenRouter
AI_IMAGE_OPENROUTER_ENABLED=true
OPENROUTER_API_KEY=sk-or-...

# Fal.ai
AI_IMAGE_FALAI_ENABLED=true
FALAI_API_KEY=fal-...

# Stable Diffusion
AI_IMAGE_SD_ENABLED=true
SD_API_ENDPOINT=http://localhost:7860
# SD_API_KEY=...   # only if your endpoint requires one

# ComfyUI
AI_IMAGE_COMFYUI_ENABLED=true
COMFYUI_API_ENDPOINT=http://localhost:8188
# COMFYUI_API_KEY=...   # only for a proxy that asks for a bearer token

# Cloudflare Workers AI
AI_IMAGE_WORKERSAI_ENABLED=true
WORKERSAI_ACCOUNT_ID=your-cloudflare-account-id
WORKERSAI_API_TOKEN=your-workers-ai-api-token
```

A provider is on as soon as its key (or endpoint) is set, so the `AI_IMAGE_*_ENABLED` variables are mainly for turning one off. `AI_IMAGE_ENABLED` is on by default only when `OPENAI_API_KEY` is set.

These keys are shared with the AI text features (linting, Auto-Review, prompt optimization), which read `OPENAI_API_KEY`, `OPENROUTER_API_KEY` and `ANTHROPIC_API_KEY` from the same place. The environment does not create image profiles; add those in the admin panel.

:::note
Image generation is also gated by the [AI Kill Switch](./ai-kill-switch), which is on by default. Turn it off before expecting any AI feature to appear.
:::

## Image audits

**Admin → Image Audits** (hidden while the AI kill switch is on) lists every image generation that completed or was moderated, newest first, including images an MCP client generates with `apply_image`. Each record keeps:

- the date and the user who made the request,
- the profile used and the prompt text,
- the credits charged (the profile's credit cost, times the number of images returned, and at least one),
- the status: **success**, or **moderated** when the provider returned a text refusal instead of an image,
- links to the generated image where the provider returned one (an image it sends as data, and any image an MCP client saves to a project, has no link), plus the reference images and any moderation message in the underlying record.

The page header shows totals for **Total Requests**, **Total Credits Used**, **Successful** and **Moderated**. Search the prompt text with **Search prompts**, filter by **Status**, and page through the results (10 to 100 per page); the **view generated image** button opens the output. Requests that fail before the provider responds (for example a network error) are not recorded, and neither is a generation whose record the database refuses: the image is still returned, and the server log says so. Reference-image URLs and a moderation message are also stored with each record, and are available through the audits API (`/api/v1/admin/image-audits`).

## Browser and Cloud Sync profiles

AI image generation requires a server connection and is not available with a Browser or Cloud Sync profile.

## Cost Considerations

Costs vary by provider. Check your provider's pricing. Self-hosted Stable Diffusion and ComfyUI have no per-image cost.

## Troubleshooting

- **Provider not available**: Verify API key is correct and has credits
- **Generation failures**: Content policy violation, rate limits, or network issues
- **Stable Diffusion not connecting**: Ensure WebUI is running with `--api` flag
- **ComfyUI can't be reached**: Start it with `--listen` so that it answers other machines, and check the address from the Inkweld server
- **ComfyUI refuses the workflow**: The message names the node. "Value not in list" means that a model file has another name on your server: choose it again under **Model files** in the profile
- **Every ComfyUI image shows the same**: The prompt goes to an input that the workflow doesn't use, for example the prompt enhancer of a template where that is switched off. Choose another input for **Prompt** in the profile

API keys are stored encrypted and never displayed after saving.

## Related

- [User Guide: AI Image Generation](/user-guide/media/ai-generation) — How users interact with this feature
- [AI Kill Switch](./ai-kill-switch) — Emergency disable for AI features
