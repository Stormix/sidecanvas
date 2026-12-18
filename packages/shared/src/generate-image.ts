/**
 * generate_image runs only in the local CLI/MCP process with the caller's own provider key.
 * Nothing on the board server or the hosted Worker generates images.
 */

/** Where the CLI keeps generated images, relative to the board root. */
export const GENERATED_DIR = ".sidecanvas/generated";
export const MAX_IMAGE_PROMPT_LENGTH = 4000;

export const IMAGE_SIZES = ["square", "landscape", "portrait"] as const;
export type ImageSize = (typeof IMAGE_SIZES)[number];

/** OpenAI's three recommended sizes; Gemini gets the matching aspect ratio at 1K. */
export const IMAGE_SIZE_PIXELS = {
  square: { w: 1024, h: 1024 },
  landscape: { w: 1536, h: 1024 },
  portrait: { w: 1024, h: 1536 },
} as const satisfies Record<ImageSize, { w: number; h: number }>;

export const IMAGE_ASPECT_RATIOS = {
  square: "1:1",
  landscape: "3:2",
  portrait: "2:3",
} as const satisfies Record<ImageSize, string>;

export const IMAGE_PROVIDERS = ["openai", "gemini"] as const;
export type ImageProviderName = (typeof IMAGE_PROVIDERS)[number];

export const IMAGE_ENV = {
  provider: "SIDECANVAS_IMAGE_PROVIDER",
  model: "SIDECANVAS_IMAGE_MODEL",
  openai: "OPENAI_API_KEY",
  gemini: "GEMINI_API_KEY",
  /** Same names the official SDKs read, for proxies and compatible gateways. */
  openaiBaseUrl: "OPENAI_BASE_URL",
  geminiBaseUrl: "GOOGLE_GEMINI_BASE_URL",
} as const;

export const DEFAULT_IMAGE_MODELS = {
  openai: "gpt-image-2.6-flare",
  gemini: "gemini-nano-banana-3",
} as const satisfies Record<ImageProviderName, string>;

export const IMAGE_PROVIDER_BASE_URLS = {
  openai: "https://api.openai.com/v1",
  gemini: "https://generativelanguage.googleapis.com",
} as const satisfies Record<ImageProviderName, string>;
