import { type ComfyWorkflow } from '@utils/comfy-workflow';

/**
 * ComfyUI's own templates for Qwen Image 2.1 Turbo, as File > Export (API)
 * writes them, with the long texts shortened. They have subgraphs, switches
 * and a prompt enhancer that is off.
 */
export const TEXT_TO_IMAGE_WORKFLOW: ComfyWorkflow = {
  '13': {
    inputs: {
      aspect_ratio: '1:1 (Square)',
      megapixels: 1,
      multiple: 8,
    },
    class_type: 'ResolutionSelector',
    _meta: {
      title: 'Resolution Selector',
    },
  },
  '461': {
    inputs: {
      filename_prefix: 'Qwen_image_2.1',
      format: 'png',
      'format.bit_depth': '8-bit',
      'format.input_color_space': 'sRGB',
      images: ['459:457', 0],
    },
    class_type: 'SaveImageAdvanced',
    _meta: {
      title: 'Save Image (Advanced)',
    },
  },
  '459:451': {
    inputs: {
      unet_name: 'qwen_image_2.1_turbo_int8_convrot.safetensors',
      weight_dtype: 'default',
    },
    class_type: 'UNETLoader',
    _meta: {
      title: 'Load Diffusion Model',
    },
  },
  '459:452': {
    inputs: {
      prompt: ['459:472', 0],
      negative_prompt: '',
      resolution: 1024,
      clip: ['459:453', 0],
    },
    class_type: 'TextEncodeQwenImage21',
    _meta: {
      title: 'Text Encode Qwen Image 2.1',
    },
  },
  '459:453': {
    inputs: {
      clip_name: 'qwen3vl_8b_int8_convrot.safetensors',
      type: 'qwen_image',
      device: 'default',
    },
    class_type: 'CLIPLoader',
    _meta: {
      title: 'Load CLIP',
    },
  },
  '459:454': {
    inputs: {
      vae_name: 'qwen_image_2.1_vae_bf16.safetensors',
    },
    class_type: 'VAELoader',
    _meta: {
      title: 'Load VAE',
    },
  },
  '459:456': {
    inputs: {
      width: ['13', 0],
      height: ['13', 1],
      batch_size: 1,
    },
    class_type: 'EmptyLatentImage',
    _meta: {
      title: 'Empty Latent Image',
    },
  },
  '459:457': {
    inputs: {
      samples: ['459:486', 0],
      vae: ['459:454', 0],
    },
    class_type: 'VAEDecode',
    _meta: {
      title: 'VAE Decode',
    },
  },
  '459:471': {
    inputs: {
      prompt: 'A techno poster',
      max_length: 4096,
      sampling_mode: 'on',
      'sampling_mode.temperature': 1,
      'sampling_mode.top_k': 20,
      'sampling_mode.top_p': 0.95,
      'sampling_mode.min_p': 0,
      'sampling_mode.repetition_penalty': 1,
      'sampling_mode.seed': 447606998181262,
      'sampling_mode.presence_penalty': 1.5,
      thinking: false,
      use_default_template: true,
      mtp: 'auto',
      clip: ['459:473', 0],
      system_prompt: ['459:475', 0],
    },
    class_type: 'TextGenerate',
    _meta: {
      title: 'Generate Text',
    },
  },
  '459:472': {
    inputs: {
      source: ['459:474', 0],
    },
    class_type: 'PreviewAny',
    _meta: {
      title: 'Preview as Text',
    },
  },
  '459:473': {
    inputs: {
      clip_name: 'qwen3.5_9b_qwen_image_2.1_pe_t2i.int8_convrot.safetensors',
      type: 'stable_diffusion',
      device: 'default',
    },
    class_type: 'CLIPLoader',
    _meta: {
      title: 'Load CLIP',
    },
  },
  '459:474': {
    inputs: {
      switch: false,
      on_false: 'A techno poster',
      on_true: ['459:471', 0],
    },
    class_type: 'ComfySwitchNode',
    _meta: {
      title: 'If/Else Switch',
    },
  },
  '459:475': {
    inputs: {
      value: 'A system prompt',
    },
    class_type: 'PrimitiveStringMultiline',
    _meta: {
      title: 'Text (System Prompt)',
    },
  },
  '459:484': {
    inputs: {
      sigmas:
        '1.0, 0.978453, 0.95418, 0.926626, 0.89508, 0.845148, 0.704534, 0.414568, 0',
    },
    class_type: 'ManualSigmas',
    _meta: {
      title: 'Manual Sigmas (Qwen-Image-2.1-Turbo 8-step schedule)',
    },
  },
  '459:486': {
    inputs: {
      noise: ['459:488', 0],
      guider: ['459:489', 0],
      sampler: ['459:487', 0],
      sigmas: ['459:484', 0],
      latent_image: ['459:456', 0],
    },
    class_type: 'SamplerCustomAdvanced',
    _meta: {
      title: 'Sampler Custom Advanced',
    },
  },
  '459:487': {
    inputs: {
      sampler_name: 'euler',
    },
    class_type: 'KSamplerSelect',
    _meta: {
      title: 'KSampler Select (euler)',
    },
  },
  '459:488': {
    inputs: {
      noise_seed: 531123706903762,
    },
    class_type: 'RandomNoise',
    _meta: {
      title: 'Random Noise',
    },
  },
  '459:489': {
    inputs: {
      cfg: 1,
      model: ['459:490', 0],
      positive: ['459:452', 0],
      negative: ['459:452', 1],
    },
    class_type: 'CFGGuider',
    _meta: {
      title: 'CFG Guider',
    },
  },
  '459:490': {
    inputs: {
      device: 'auto',
      dtype: 'default',
      model: ['459:451', 0],
    },
    class_type: 'QwenImage21Cache',
    _meta: {
      title: 'Qwen Image 2.1 Cache',
    },
  },
};

export const IMAGE_EDIT_WORKFLOW: ComfyWorkflow = {
  '461': {
    inputs: {
      filename_prefix: 'Qwen_image_2.1',
      format: 'png',
      'format.bit_depth': '8-bit',
      'format.input_color_space': 'sRGB',
      images: ['459:457', 0],
    },
    class_type: 'SaveImageAdvanced',
    _meta: {
      title: 'Save Image (Advanced)',
    },
  },
  '470': {
    inputs: {
      image: 'ballet_dancer_photography_minimalist_architecture.png',
    },
    class_type: 'LoadImage',
    _meta: {
      title: 'Load Image',
    },
  },
  '472': {
    inputs: {
      compare_view: {
        __value__: ['', ''],
      },
      image_a: ['470', 0],
      image_b: ['461', 0],
    },
    class_type: 'ImageCompare',
    _meta: {
      title: 'Compare Images',
    },
  },
  '459:451': {
    inputs: {
      unet_name: 'qwen_image_2.1_turbo_int8_convrot.safetensors',
      weight_dtype: 'default',
    },
    class_type: 'UNETLoader',
    _meta: {
      title: 'Load Diffusion Model',
    },
  },
  '459:453': {
    inputs: {
      clip_name: 'qwen3vl_8b_int8_convrot.safetensors',
      type: 'qwen_image',
      device: 'default',
    },
    class_type: 'CLIPLoader',
    _meta: {
      title: 'Load CLIP',
    },
  },
  '459:454': {
    inputs: {
      vae_name: 'qwen_image_2.1_vae_bf16.safetensors',
    },
    class_type: 'VAELoader',
    _meta: {
      title: 'Load VAE',
    },
  },
  '459:456': {
    inputs: {
      width: 1024,
      height: 1024,
      batch_size: 1,
    },
    class_type: 'EmptyLatentImage',
    _meta: {
      title: 'Empty Latent Image',
    },
  },
  '459:457': {
    inputs: {
      samples: ['459:505', 0],
      vae: ['459:454', 0],
    },
    class_type: 'VAEDecode',
    _meta: {
      title: 'VAE Decode',
    },
  },
  '459:468': {
    inputs: {
      switch: false,
      on_false: ['459:474', 2],
      on_true: ['459:456', 0],
    },
    class_type: 'ComfySwitchNode',
    _meta: {
      title: 'If/Else Switch',
    },
  },
  '459:469': {
    inputs: {
      device: 'auto',
      dtype: 'default',
      model: ['459:451', 0],
    },
    class_type: 'QwenImage21Cache',
    _meta: {
      title: 'Qwen Image 2.1 Cache',
    },
  },
  '459:474': {
    inputs: {
      prompt: ['459:480', 0],
      negative_prompt: '',
      resolution: 0,
      clip: ['459:453', 0],
      'images.image_1': ['470', 0],
      vae: ['459:454', 0],
    },
    class_type: 'TextEncodeQwenImage21',
    _meta: {
      title: 'Text Encode Qwen Image 2.1',
    },
  },
  '459:477': {
    inputs: {
      clip_name: 'qwen3.5_9b_qwen_image_2.1_pe_i2i.int8_convrot.safetensors',
      type: 'qwen_image',
      device: 'default',
    },
    class_type: 'CLIPLoader',
    _meta: {
      title: 'Load CLIP',
    },
  },
  '459:479': {
    inputs: {
      value: 'A system prompt',
    },
    class_type: 'PrimitiveStringMultiline',
    _meta: {
      title: 'Text (System Prompt)',
    },
  },
  '459:480': {
    inputs: {
      source: ['459:484', 0],
    },
    class_type: 'PreviewAny',
    _meta: {
      title: 'Preview as Text',
    },
  },
  '459:484': {
    inputs: {
      switch: false,
      on_false: 'Relight the scene',
      on_true: ['459:500', 0],
    },
    class_type: 'ComfySwitchNode',
    _meta: {
      title: 'If/Else Switch',
    },
  },
  '459:485': {
    inputs: {
      'images.image0': ['470', 0],
    },
    class_type: 'BatchImagesNode',
    _meta: {
      title: 'Batch Images',
    },
  },
  '459:500': {
    inputs: {
      prompt: 'Relight the scene',
      max_length: 4096,
      sampling_mode: 'on',
      'sampling_mode.temperature': 1,
      'sampling_mode.top_k': 20,
      'sampling_mode.top_p': 0.95,
      'sampling_mode.min_p': 0,
      'sampling_mode.repetition_penalty': 1,
      'sampling_mode.seed': 891836227295375,
      'sampling_mode.presence_penalty': 0,
      thinking: false,
      use_default_template: true,
      mtp: 'auto',
      clip: ['459:477', 0],
      image: ['459:485', 0],
      system_prompt: ['459:479', 0],
    },
    class_type: 'TextGenerate',
    _meta: {
      title: 'Generate Text',
    },
  },
  '459:502': {
    inputs: {
      sigmas:
        '1.0, 0.978453, 0.95418, 0.926626, 0.89508, 0.845148, 0.704534, 0.414568, 0',
    },
    class_type: 'ManualSigmas',
    _meta: {
      title: 'Manual Sigmas (Qwen-Image-2.1-Turbo 8-step schedule)',
    },
  },
  '459:503': {
    inputs: {
      sampler_name: 'euler',
    },
    class_type: 'KSamplerSelect',
    _meta: {
      title: 'KSampler Select (euler)',
    },
  },
  '459:504': {
    inputs: {
      noise_seed: 891836227295375,
    },
    class_type: 'RandomNoise',
    _meta: {
      title: 'Random Noise',
    },
  },
  '459:505': {
    inputs: {
      noise: ['459:504', 0],
      guider: ['459:507', 0],
      sampler: ['459:503', 0],
      sigmas: ['459:502', 0],
      latent_image: ['459:468', 0],
    },
    class_type: 'SamplerCustomAdvanced',
    _meta: {
      title: 'Sampler Custom Advanced',
    },
  },
  '459:507': {
    inputs: {
      cfg: 1,
      model: ['459:469', 0],
      positive: ['459:474', 0],
      negative: ['459:474', 1],
    },
    class_type: 'CFGGuider',
    _meta: {
      title: 'CFG Guider',
    },
  },
};
