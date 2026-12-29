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

| Field                                  | Applies to            | What it does                                                                                                                                                                                                                                                                            |
| -------------------------------------- | --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Model Type**                         | Fal.ai                | **Text to Image** or **Image to Image**. Choose it first; it filters the model list.                                                                                                                                                                                                    |
| **Model**                              | All except ComfyUI    | Search the provider's live list, or type an ID that isn't in it. When the list can't be loaded, the form says why; use the refresh button once that is solved. With OpenAI, the models Inkweld knows by name come first. For Stable Diffusion, see [your own WebUI](#stable-diffusion). |
| **Workflow**                           | ComfyUI               | The workflow to draw with, what Inkweld fills in and its model files, see [below](#comfyui).                                                                                                                                                                                            |
| **Enabled**                            | All                   | Whether users can pick the profile. Same switch as on the profile card.                                                                                                                                                                                                                 |
| **Supports Image Input**               | All except ComfyUI    | A ComfyUI workflow says so itself. Lets people send images of characters and places along, see [reference images](#reference-images). Set when you choose a model from the list. Set it yourself for Stable Diffusion, and for a model whose ID you type.                               |
| **Custom Resolutions**                 | All except OpenRouter | Stored with the profile, but has no effect yet: users still pick a listed size.                                                                                                                                                                                                         |
| **Aspect Ratio Only**                  | All except OpenRouter | For models that accept an aspect ratio (such as 16:9) rather than pixel dimensions; the size list then shows ratios.                                                                                                                                                                    |
| **Supported Sizes** / **Default Size** | All except OpenRouter | Sizes users can choose, and the one pre-selected: pixels (`1024x1024`), a ratio (`16:9`), or `auto` to let the model choose. OpenRouter models use fixed aspect ratios, configured automatically.                                                                                       |
| **Sort Order**                         | All                   | Lower numbers appear first in the user's profile list.                                                                                                                                                                                                                                  |
| **Advanced: Model Config JSON**        | All except ComfyUI    | Options of the provider as a JSON object, for example `{"quality": "medium"}`, see [model options](#model-options). OpenAI's models decide the quality themselves when you leave it out, and a higher one costs more.                                                                   |

The server enforces a profile's sizes, for the app and for direct API calls. A profile with no size list accepts only its default size, `auto`, an aspect ratio, or up to 4 megapixels (2048×2048). In the admin API, leave `supportedSizes` out when you create the profile (or set it to `null` in an update) for that: an empty array counts as a list with nothing in it, so any size a request sends is refused, and so is the profile's default. A `quality` set in **Model Config JSON** can't be changed by the person generating.

Each account can send 60 generation requests an hour through the app or the image API. Requests that fail count too. How the hour is measured depends on the server, see [rate limits](../developer/api.md#rate-limiting).

#### Model options

What you enter in **Model Config JSON** goes along with every request for the profile. The prompt can't be replaced this way.

| Provider             | Options                                                                                                                                                                                                                     |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **OpenAI**           | The fields of [its API](https://developers.openai.com/api/reference/resources/images/methods/generate/), such as `{"moderation": "low"}` for a less strict content filter or `{"output_format": "webp"}` for smaller files. |
| **OpenRouter**       | None.                                                                                                                                                                                                                       |
| **Fal.ai**           | The fields that the model's page on fal.ai lists.                                                                                                                                                                           |
| **Stable Diffusion** | The fields of the WebUI's API, such as `{"steps": 6, "cfg_scale": 2}` for a turbo model. Without them it draws 30 steps with a CFG scale of 7 and the sampler DPM++ 2M Karras.                                              |
| **Workers AI**       | `steps`.                                                                                                                                                                                                                    |

Some servers, SD.Next for one, load the model that is set there again after each image. If switching takes long, `{"override_settings_restore_afterwards": false}` keeps the last one loaded. A profile with `sd-default` then draws with that one too.

#### Several images

People can ask for 2 or 4 images at once. Where a model makes one at a time, Inkweld asks for each of them, all at the same time. When some fail, the others are kept, and the person sees how many are missing and why.

#### Reference images

With **Supports Image Input** on, people can send the images of the elements they choose along with a prompt, so that a character keeps their looks. The server reads the images from the project, makes large ones smaller, and hands them on as the provider wants them:

| Provider             | What it does with the images                                                                                                                                                                        |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **OpenAI**           | Takes up to 16, at the API's address for editing (`/images/edits`, or `/images/edit` in Open WebUI). A server of your own may have neither: switch **Supports Image Input** off then.               |
| **OpenRouter**       | Takes up to 16 beside the prompt.                                                                                                                                                                   |
| **Fal.ai**           | The model takes them itself. For one that only reads a prompt, such as `fal-ai/flux-2-pro`, Inkweld asks its variant for editing, `fal-ai/flux-2-pro/edit`. How many it takes depends on the model. |
| **ComfyUI**          | Takes one, in a [workflow](#comfyui) whose **Reference image** is connected. Every request then needs it.                                                                                           |
| **Stable Diffusion** | Starts from one image (img2img), so the new one keeps its composition.                                                                                                                              |
| **Workers AI**       | The FLUX.2 models take up to 4, other models that change images take 1. They are made smaller than 512 pixels.                                                                                      |

A request with more images than the model takes is refused before it costs anything. A model of Fal.ai that changes an image instead of making a new one can only be used with a reference image.

#### Models that are switched off

Providers retire their image models, OpenAI after about a year ([its list of dates](https://developers.openai.com/api/docs/deprecations)). A profile keeps the model you chose, and every picture with it fails from then on. When your OpenAI account no longer lists the model of a profile, its card says so. Edit the profile and choose another model.

### Custom Image Sizes

The **Custom Image Sizes** card on **Admin → AI Images** adds your own entries to the sizes people see when they generate an image with a profile that has no **Supported Sizes**. They don't extend a profile's own list: to offer one there, add it to the list too (for example `1600x2560`), and people see it under the name you gave it here. Give each one a name, and a width and height from 256 to 4096 pixels, click **Add Custom Size**, then **Save Custom Sizes**.

### Provider Setup

On **Admin → AI Providers**, press **Add Key** on a provider's card and enter your API key. The provider can be used from then on. Stable Diffusion and ComfyUI need an endpoint instead of a key, and Workers AI an account ID as well.

- **Use for images** and **Use for text** say what a provider may be used for. Turn one off and nothing of that kind is sent there any more. With **Use for text** off, AI review is not offered while this is the default provider of **Admin → AI Text**, nor **Improve with AI** while the model for image prompts runs there.
- The card says which settings are there, and shows the address of a server of your own. A key is never shown.
- **Delete Key** removes a saved key for every AI feature at once. To remove an endpoint or an account ID, press **Update Endpoint** or **Update Account ID**, empty the field and save. Without an endpoint, the **OpenAI Compatible** provider uses OpenAI's own address.
- After you save a setting, Inkweld asks the provider for something small, such as its list of models, and the card says whether that worked or what is wrong. Nothing is generated, and your setting stays saved either way: a server at home may just be switched off. **Test Connection** asks again.
- What comes from the server's environment is marked as such. It can't be removed on this page, but a value saved here is used instead, and once that is removed the environment counts again.

| Provider         | API Key Source                                                                                                                  |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| OpenAI           | [platform.openai.com/api-keys](https://platform.openai.com/api-keys)                                                            |
| OpenRouter       | [openrouter.ai/keys](https://openrouter.ai/keys)                                                                                |
| Fal.ai           | [fal.ai/dashboard/keys](https://fal.ai/dashboard/keys)                                                                          |
| ComfyUI          | Self-hosted — enter its address, such as `http://localhost:8188`. A key is only needed for a proxy that asks for a bearer token |
| Stable Diffusion | Self-hosted — enter the address of [your WebUI](#stable-diffusion)                                                              |
| Workers AI       | [dash.cloudflare.com](https://dash.cloudflare.com) — Account ID + [API Token](https://dash.cloudflare.com/profile/api-tokens)   |

The Inkweld server makes the requests, so a self-hosted address has to be reachable from there. From inside a Docker container `localhost` is the container itself: use the host's address or the other container's name. An Inkweld [on Cloudflare](../installation/cloudflare.md) can't call an IP address, `localhost` or a name on your home network at all ([Cloudflare's rules](https://developers.cloudflare.com/workers/runtime-apis/fetch/)): give the server a public address with a name, and let something in front of it ask for a key when it has no login of its own, as with ComfyUI.

### Stable Diffusion

The endpoint is the address of your WebUI, such as `http://192.168.1.20:7860`. Start the WebUI with `--api`, and with `--listen` when Inkweld runs on another machine or in Docker ([its list of options](https://github.com/AUTOMATIC1111/stable-diffusion-webui/wiki/Command-Line-Arguments-and-Settings)).

- **A key** is only needed when something asks for one. For a WebUI started with `--api-auth user:password`, enter `user:password`. Any other key is sent as a bearer token.
- **The model** of a profile is one of those installed in the WebUI, which loads it for the images of this profile. The first entry of the list, `sd-default`, leaves the choice to the WebUI, which then draws with the model that is set there. It does the same, without an error, when you type a name that it doesn't know.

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
| **Reference image**   | The picture of the element with **Reference** on, uploaded to ComfyUI for a **Load Image** node. Every request needs one.                                               | Authors can't attach one, and the workflow keeps the picture it was saved with |

You can connect one value to several inputs, for example a prompt to both encoders of an SDXL workflow.

**Model files** lists every file the workflow loads: the diffusion model or checkpoint, text encoders, VAE and LoRAs. Choose from what your ComfyUI server has; a file it lacks is marked. To use the same workflow with another model, create a second profile and choose another file there.

Inkweld replaces the whole value of an input. To keep text of your own around the prompt, write it in ComfyUI with `%prompt%` in it, such as `ink drawing of %prompt%`, before you export the workflow.

The workflow has to end in a **Save Image** node. ComfyUI gets only the prompt as the author sees it, not the raw data of the selected elements. A request may take up to 10 minutes.

ComfyUI has no accounts of its own. Keep it on your internal network, or behind a proxy that asks for a key.

### Open WebUI

Open WebUI passes images on to the engine it is set up with (ComfyUI, AUTOMATIC1111 and others) through an API compatible with OpenAI's:

1. In Open WebUI, turn on image generation in its admin settings and create an API key for an account that may generate images.
2. In Inkweld, on **Admin → AI Providers**, set the endpoint of the **OpenAI Compatible** card to `http://your-open-webui:3000/api/v1` and add that API key.
3. On **Admin → AI Images**, create a profile with the provider **OpenAI Compatible** and choose the model from the list. Open WebUI lists its image models with the connection each one comes from. When the list is empty, image generation is off there, or the account of the API key may not use it.

Choosing a model also sets **Supports Image Input**, which is on for a model that Open WebUI can edit images with. [Reference images](#reference-images) then go to Open WebUI's own address for editing (`/images/edit`), as long as image editing is on in its admin settings.

#### ComfyUI workflows in Open WebUI

Use Open WebUI 0.13.4 or later. Older versions have only one ComfyUI workflow for generating images and ignore the model chosen in Inkweld.

In Open WebUI's admin settings, under **Images**, add one connection for each workflow:

1. Choose **ComfyUI** as the type and name the connection after what the workflow does, for example "Qwen Turbo". Inkweld shows this name in its list of models.
2. Export the workflow in ComfyUI with **File → Export (API)** and upload it as **Generation Workflow**.
3. Below the workflow, fill in where each value goes: the ID of the node, and the key, which is the name of the input on that node.
4. Leave **Model IDs** empty. The workflow then draws with the model set in it, so a model can't end up in a workflow that it doesn't fit.
5. If the API key belongs to an account that isn't an admin, give that account access to the connection.

Then load the list of models again in the Inkweld profile and choose the connection by its name.

The keys that Open WebUI starts with suit workflows built on a single checkpoint. Look up the right ones in the exported file. For a Qwen Image 2.1 Turbo workflow, for example:

| Value      | Key at first | Key for Qwen Image 2.1 Turbo                    |
| ---------- | ------------ | ----------------------------------------------- |
| **Prompt** | `text`       | `prompt`, on the **TextEncodeQwenImage21** node |
| **Seed**   | `seed`       | `noise_seed`, on the **RandomNoise** node       |

A wrong key or an empty node ID gives no error, and the workflow keeps the value it was saved with. When every image shows the same thing whatever the prompt, correct the **Prompt** row.

**To switch between models within one workflow**, add their file names under **Model IDs**. Press **+** after each one, or it isn't saved. Inkweld then lists these models instead of the connection. Fill in the **Model** row too: its key starts as `ckpt_name`, and a workflow with a **UNETLoader** node needs `unet_name`. If the row is wrong, choosing another model changes nothing. Only the file name is replaced, so add models of the family the workflow was made for. With one of another family, the text encoder and VAE don't fit, and the workflow fails.

Reference images need a second workflow, the connection's **Edit Workflow**, with its own list of values.

#### When Open WebUI refuses

"403 You do not have permission to access this resource" comes from Open WebUI. Check there:

- **A reference image was sent along**: turn on **Image Edit** in its image settings. If you don't want to use reference images, switch **Supports Image Input** off in the Inkweld profile.
- **Image Generation** is off in its image settings.
- The API key belongs to an account that isn't an admin and lacks the **Image Generation** permission.
- **API Key Endpoint Restrictions** are on in its authentication settings, and **Allowed Endpoints** leaves out `/api/v1/images`. Add `/api/v1/files` as well: Inkweld fetches the finished image from there, and otherwise reports "The image server answered 403 for the finished image". Text models need `/api/v1/models` and `/api/v1/chat/completions`.

"400 Image model "…" was not found" means that Open WebUI no longer offers the profile's model under that name, for example after an update or a change to its **Model IDs**, or that the account may not use the connection. Load the list of models again in the profile and choose one from it.

#### Text models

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
# SD_API_KEY=...   # only if your endpoint requires one, user:password for --api-auth

# ComfyUI
AI_IMAGE_COMFYUI_ENABLED=true
COMFYUI_API_ENDPOINT=http://localhost:8188
# COMFYUI_API_KEY=...   # only for a proxy that asks for a bearer token

# Cloudflare Workers AI
AI_IMAGE_WORKERSAI_ENABLED=true
WORKERSAI_ACCOUNT_ID=your-cloudflare-account-id
WORKERSAI_API_TOKEN=your-workers-ai-api-token
```

A provider is on as soon as its key (or endpoint) is set, so the `AI_IMAGE_*_ENABLED` variables are mainly for turning one off. For text, that is what `AI_TEXT_OPENAI_ENABLED`, `AI_TEXT_OPENROUTER_ENABLED` and `AI_TEXT_ANTHROPIC_ENABLED` are for. `AI_IMAGE_ENABLED` is on by default only when `OPENAI_API_KEY` is set.

These keys are shared with the AI text features (linting, Auto-Review, prompt optimization), which read `OPENAI_API_KEY`, `OPENROUTER_API_KEY` and `ANTHROPIC_API_KEY` from the same place. The environment does not create image profiles; add those in the admin panel.

:::note
Image generation is also gated by the [AI Kill Switch](./ai-kill-switch), which is on by default. Turn it off before expecting any AI feature to appear.
:::

## Image audits

**Admin → Image Audits** (hidden while the AI kill switch is on) lists every image generation that completed or was moderated, newest first, including images an MCP client generates with `apply_image`. Each record keeps:

- the date and the user who made the request,
- the profile used and the prompt text,
- the credits charged (the profile's credit cost, times the number of images returned, and at least one). An image costs 1 credit; another cost can only be set through the admin API (`creditCost` in `/api/v1/admin/image-profiles`),
- the status: **success**, or **moderated** when the provider sent a refusal instead of an image or its content filter blacked out every one,
- links to the generated image where the provider returned one (an image it sends as data, and any image an MCP client saves to a project, has no link), plus the reference images and any moderation message in the underlying record.

The page header shows totals for **Total Requests**, **Total Credits Used**, **Successful** and **Moderated**. Search the prompt text with **Search prompts**, filter by **Status**, and page through the results (10 to 100 per page). A record with a link has a **View generated image** button that opens the image. Requests that fail before the provider responds (for example a network error) are not recorded, and neither is a generation whose record the database refuses: the image is still returned, and the server log says so. Reference-image URLs and a moderation message are also stored with each record, and are available through the audits API (`/api/v1/admin/image-audits`).

## Browser and Cloud Sync profiles

AI image generation requires a server connection and is not available with a Browser or Cloud Sync profile.

## Cost Considerations

Costs vary by provider. Check your provider's pricing. Self-hosted Stable Diffusion and ComfyUI have no per-image cost.

## Troubleshooting

- **Provider not available**: Verify API key is correct and has credits
- **Generation failures**: Content policy violation, rate limits, or network issues
- **Content Moderated**: The provider's content filter stopped an image. Some providers have an [option](#model-options) for a less strict one
- **Stable Diffusion not connecting**: Choose Stable Diffusion in the form for a new profile, which says what [your WebUI](#stable-diffusion) answers. A common cause is a WebUI that was started without `--api`
- **ComfyUI can't be reached**: Start it with `--listen` so that it answers other machines, and check the address from the Inkweld server
- **ComfyUI refuses the workflow**: The message names the node. "Value not in list" means that a model file has another name on your server: choose it again under **Model files** in the profile
- **Every ComfyUI image shows the same**: The prompt goes to an input that the workflow doesn't use, for example the prompt enhancer of a template where that is switched off. Choose another input for **Prompt** in the profile

API keys are stored encrypted and never displayed after saving.

## Related

- [User Guide: AI Image Generation](/user-guide/media/ai-generation) — How users interact with this feature
- [AI Kill Switch](./ai-kill-switch) — Emergency disable for AI features
