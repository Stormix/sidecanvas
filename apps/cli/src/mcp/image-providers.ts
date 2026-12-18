import { Buffer } from "node:buffer";
import * as z from "zod";
import { sniffImage } from "@sidecanvas/server/image-info";
import type { AllowedImageMimeType } from "@sidecanvas/shared/constants";
import {
  DEFAULT_IMAGE_MODELS,
  IMAGE_ASPECT_RATIOS,
  IMAGE_ENV,
  IMAGE_PROVIDER_BASE_URLS,
  IMAGE_PROVIDERS,
  IMAGE_SIZE_PIXELS,
  type ImageProviderName,
  type ImageSize,
} from "@sidecanvas/shared/generate-image";
import { CliError, errorMessage } from "../errors";

/** Image models usually answer in 5-60 s, but a busy provider can queue the request. */
const GENERATION_TIMEOUT_MS = 180_000;

export type GeneratedImage = {
  bytes: Buffer;
  mimeType: AllowedImageMimeType;
  provider: ImageProviderName;
  model: string;
};

type ImageProvider = {
  generate: (
    prompt: string,
    size: ImageSize,
    signal: AbortSignal,
  ) => Promise<GeneratedImage>;
};

type Env = Readonly<Record<string, string | undefined>>;

const MISSING_KEYS_MESSAGE = `generate_image needs your own provider key in the environment of the MCP server (the process that runs \`sidecanvas mcp\`). Set one of:
- ${IMAGE_ENV.openai} (OpenAI, default model ${DEFAULT_IMAGE_MODELS.openai})
- ${IMAGE_ENV.gemini} (Google Gemini, default model ${DEFAULT_IMAGE_MODELS.gemini})
${IMAGE_ENV.provider}=openai|gemini forces one when both are set; ${IMAGE_ENV.model} overrides the model. Images are generated on this machine and billed to that key, also for linked hosted boards.`;

function decoded(
  base64: string,
  provider: ImageProviderName,
  model: string,
): GeneratedImage {
  const bytes = Buffer.from(base64, "base64");
  const info = sniffImage(bytes);
  if (!info) {
    throw new CliError(
      `${provider} returned something that is not a PNG, JPEG, GIF or WebP image.`,
    );
  }
  return { bytes, mimeType: info.mimeType, provider, model };
}

/** The human-readable part of an OpenAI or Google error body. */
function providerMessage(json: unknown): string | undefined {
  const parsed = z
    .object({
      error: z.union([z.string(), z.object({ message: z.string() })]),
    })
    .safeParse(json);
  if (!parsed.success) return undefined;
  const { error } = parsed.data;
  return typeof error === "string" ? error : error.message;
}

async function postJson(
  label: string,
  url: string,
  headers: Record<string, string>,
  body: unknown,
  signal: AbortSignal,
): Promise<unknown> {
  const timeout = AbortSignal.timeout(GENERATION_TIMEOUT_MS);
  let response: Response;
  try {
    response = await fetch(url, {
      method: "POST",
      headers: { ...headers, "content-type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.any([signal, timeout]),
    });
  } catch (error) {
    if (signal.aborted) throw signal.reason;
    throw new CliError(
      timeout.aborted
        ? `${label} did not answer within ${GENERATION_TIMEOUT_MS / 1000} s.`
        : `Could not reach ${label}: ${errorMessage(error)}`,
    );
  }
  const text = await response.text();
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    json = undefined;
  }
  if (!response.ok) {
    throw new CliError(
      `${label} failed with HTTP ${response.status}: ${providerMessage(json) ?? text.slice(0, 300)}`,
    );
  }
  return json;
}

function openai(key: string, model: string, baseUrl: string): ImageProvider {
  return {
    async generate(prompt, size, signal) {
      const { w, h } = IMAGE_SIZE_PIXELS[size];
      const json = await postJson(
        "OpenAI",
        `${baseUrl}/images/generations`,
        { authorization: `Bearer ${key}` },
        { model, prompt, size: `${w}x${h}`, n: 1, output_format: "png" },
        signal,
      );
      const parsed = z
        .object({ data: z.array(z.object({ b64_json: z.string().min(1) })) })
        .safeParse(json);
      const data = parsed.success ? parsed.data.data[0]?.b64_json : undefined;
      if (!data) throw new CliError("OpenAI returned no image.");
      return decoded(data, "openai", model);
    },
  };
}

/** Gemini's Interactions API, the documented REST path for the Nano Banana models. */
function gemini(key: string, model: string, baseUrl: string): ImageProvider {
  return {
    async generate(prompt, size, signal) {
      const json = await postJson(
        "Google Gemini",
        `${baseUrl}/v1beta/interactions`,
        { "x-goog-api-key": key, "api-revision": "2026-05-20" },
        {
          model,
          input: prompt,
          response_format: {
            type: "image",
            mime_type: "image/png",
            aspect_ratio: IMAGE_ASPECT_RATIOS[size],
            image_size: "1K",
          },
        },
        signal,
      );
      const parsed = z
        .object({
          steps: z.array(
            z.object({
              type: z.string(),
              content: z
                .array(
                  z.object({ type: z.string(), data: z.string().optional() }),
                )
                .optional(),
            }),
          ),
        })
        .safeParse(json);
      const data = parsed.success
        ? parsed.data.steps
            .filter((step) => step.type === "model_output")
            .flatMap((step) => step.content ?? [])
            .findLast((block) => block.type === "image" && block.data)?.data
        : undefined;
      if (!data) {
        throw new CliError(
          "Google Gemini returned no image (the prompt may have been refused).",
        );
      }
      return decoded(data, "gemini", model);
    },
  };
}

function build(name: ImageProviderName, env: Env): ImageProvider | null {
  const key = env[IMAGE_ENV[name]]?.trim();
  if (!key) return null;
  const model = env[IMAGE_ENV.model]?.trim() || DEFAULT_IMAGE_MODELS[name];
  const base = (
    env[
      name === "openai" ? IMAGE_ENV.openaiBaseUrl : IMAGE_ENV.geminiBaseUrl
    ]?.trim() || IMAGE_PROVIDER_BASE_URLS[name]
  ).replace(/\/+$/, "");
  return name === "openai"
    ? openai(key, model, base)
    : gemini(key, model, base);
}

/** The forced provider, else the first with a key (OpenAI, then Gemini). Throws when none is set. */
export function pickProvider(env: Env): ImageProvider {
  const forced = env[IMAGE_ENV.provider]?.trim().toLowerCase();
  if (forced) {
    const name = IMAGE_PROVIDERS.find((provider) => provider === forced);
    if (!name) {
      throw new CliError(
        `${IMAGE_ENV.provider} must be one of ${IMAGE_PROVIDERS.join(", ")}, not "${forced}".`,
      );
    }
    const provider = build(name, env);
    if (!provider) {
      throw new CliError(
        `${IMAGE_ENV.provider}=${name} needs ${IMAGE_ENV[name]} in the MCP server's environment.\n${MISSING_KEYS_MESSAGE}`,
      );
    }
    return provider;
  }
  for (const name of IMAGE_PROVIDERS) {
    const provider = build(name, env);
    if (provider) return provider;
  }
  throw new CliError(MISSING_KEYS_MESSAGE);
}
