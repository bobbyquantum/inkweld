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

| Provider                  | Requirements                                      |
| ------------------------- | ------------------------------------------------- |
| **OpenAI**                | OpenAI API key                                    |
| **OpenRouter**            | OpenRouter API key                                |
| **Fal.ai**                | Fal.ai API key                                    |
| **Stable Diffusion**      | Self-hosted AUTOMATIC1111 WebUI with `--api` flag |
| **Cloudflare Workers AI** | Cloudflare Account ID + API Token                 |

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

| Field                                  | Applies to                             | What it does                                                                                                                                       |
| -------------------------------------- | -------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Model Type**                         | Fal.ai                                 | **Text to Image** or **Image to Image**. Choose it first; it filters the model list and sets **Supports Image Input**.                             |
| **Model**                              | OpenAI, OpenRouter, Fal.ai, Workers AI | OpenAI offers a fixed list. The others search the provider's live model list (use the refresh button if it is empty or your API key just changed). |
| **Model ID**                           | Stable Diffusion                       | Typed in by hand: the model identifier from your Stable Diffusion API.                                                                             |
| **Enabled**                            | All                                    | Whether users can pick the profile. Same switch as on the profile card.                                                                            |
| **Supports Image Input**               | All except OpenAI and OpenRouter       | Lets users attach reference images. OpenAI and OpenRouter set this automatically.                                                                  |
| **Custom Resolutions**                 | All except OpenRouter                  | Stored with the profile, but has no effect yet: users still pick a listed size.                                                                    |
| **Aspect Ratio Only**                  | All except OpenRouter                  | For models that accept an aspect ratio (such as 16:9) rather than pixel dimensions; the size list then shows ratios.                               |
| **Supported Sizes** / **Default Size** | All except OpenRouter                  | Sizes users can choose, as `1024x1024`, and the one pre-selected. OpenRouter models use fixed aspect ratios, configured automatically.             |
| **Sort Order**                         | All                                    | Lower numbers appear first in the user's profile list.                                                                                             |
| **Advanced: Model Config JSON**        | All                                    | Provider-specific options as a JSON object, for example `{"quality": "hd", "style": "vivid"}`.                                                     |

The server enforces a profile's sizes, for the app and for direct API calls. A profile with no size list accepts only its default size, `auto`, an aspect ratio, or up to 4 megapixels (2048×2048). In the admin API, leave `supportedSizes` out when you create the profile (or set it to `null` in an update) for that: an empty array counts as a list with nothing in it, so any size a request sends is refused, and so is the profile's default. A `quality` set in **Model Config JSON** can't be changed by the person generating.

Each account can send 60 generation requests an hour through the app or the image API. Requests that fail count too. How the hour is measured depends on the server, see [rate limits](../developer/api.md#rate-limiting).

### Custom Image Sizes

The **Custom Image Sizes** card on **Admin → AI Images** adds your own entries to the sizes people see when they generate an image with a profile that uses pixel sizes. They don't extend a profile's own list: if the profile has **Supported Sizes**, add the size there too (for example `1600x2560`), or the server refuses it. Give each one a name, and a width and height from 256 to 4096 pixels, click **Add Custom Size**, then **Save Custom Sizes**.

### Provider Setup

On **Admin → AI Providers**, expand a provider card and add your API key to enable it.

| Provider         | API Key Source                                                                                                                |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| OpenAI           | [platform.openai.com/api-keys](https://platform.openai.com/api-keys)                                                          |
| OpenRouter       | [openrouter.ai/keys](https://openrouter.ai/keys)                                                                              |
| Fal.ai           | [fal.ai/dashboard/keys](https://fal.ai/dashboard/keys)                                                                        |
| Stable Diffusion | Self-hosted — enter your WebUI endpoint URL                                                                                   |
| Workers AI       | [dash.cloudflare.com](https://dash.cloudflare.com) — Account ID + [API Token](https://dash.cloudflare.com/profile/api-tokens) |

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

Costs vary by provider. Check your provider's pricing. Self-hosted Stable Diffusion has no per-image cost.

## Troubleshooting

- **Provider not available**: Verify API key is correct and has credits
- **Generation failures**: Content policy violation, rate limits, or network issues
- **Stable Diffusion not connecting**: Ensure WebUI is running with `--api` flag

API keys are stored encrypted and never displayed after saving.

## Related

- [User Guide: AI Image Generation](/user-guide/media/ai-generation) — How users interact with this feature
- [AI Kill Switch](./ai-kill-switch) — Emergency disable for AI features
