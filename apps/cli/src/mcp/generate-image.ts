import { mkdir, writeFile } from "node:fs/promises";
import { dirname, extname, join } from "node:path";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import * as z from "zod";
import { realpathNative } from "@sidecanvas/server/assets";
import { API, pointSchema } from "@sidecanvas/shared/api";
import {
  IMAGE_EXTENSIONS,
  MAX_TEXT_LENGTH,
} from "@sidecanvas/shared/constants";
import {
  GENERATED_DIR,
  IMAGE_SIZES,
  MAX_IMAGE_PROMPT_LENGTH,
} from "@sidecanvas/shared/generate-image";
import type { BoardConnection } from "../connection";
import {
  additive,
  guard,
  json,
  rootRelative,
  shapeId,
  writablePath,
} from "./common";
import { type GeneratedImage, pickProvider } from "./image-providers";

const argsSchema = z.object({
  prompt: z
    .string()
    .trim()
    .min(1)
    .max(MAX_IMAGE_PROMPT_LENGTH)
    .describe("What to generate: subject, style, composition, colors."),
  size: z
    .enum(IMAGE_SIZES)
    .optional()
    .describe(
      "square 1024x1024 (default), landscape 1536x1024, portrait 1024x1536.",
    ),
  reply_to: shapeId("The mark this image answers.").optional(),
  near: shapeId(
    "Place beside this shape, without an arrow. Ignored with reply_to.",
  ).optional(),
  at: pointSchema
    .optional()
    .describe("Explicit top-left {x, y} in page space."),
  caption: z
    .string()
    .min(1)
    .max(MAX_TEXT_LENGTH)
    .optional()
    .describe("Text under the image."),
  save_to: z
    .string()
    .min(1)
    .optional()
    .describe(
      "File path inside the repo, e.g. docs/hero.png. The extension follows the real format. Default: .sidecanvas/generated/<time>-<prompt>.<ext>.",
    ),
});
type Args = z.output<typeof argsSchema>;

function slug(prompt: string): string {
  const words = prompt
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(" ")
    .slice(0, 6)
    .join("-");
  return words.slice(0, 48).replace(/-+$/, "") || "image";
}

function withExtension(path: string, extension: string): string {
  const current = extname(path);
  return `${current ? path.slice(0, -current.length) : path}${extension}`;
}

/** save_to (with the extension of the real format) or a fresh name under .sidecanvas/generated. */
async function targetPaths(
  realRoot: string,
  args: Args,
  extension: string,
): Promise<{ path: string; sidecar: string }> {
  if (args.save_to === undefined) {
    const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
    const path = join(
      realRoot,
      GENERATED_DIR,
      `${stamp}-${slug(args.prompt)}${extension}`,
    );
    return { path, sidecar: withExtension(path, ".json") };
  }
  const current = extname(args.save_to).toLowerCase();
  const wanted =
    current === extension || (extension === ".jpg" && current === ".jpeg")
      ? args.save_to
      : withExtension(args.save_to, extension);
  const [image, sidecar] = await Promise.all([
    writablePath(realRoot, wanted),
    writablePath(realRoot, withExtension(wanted, ".json")),
  ]);
  return { path: image.absolute, sidecar: sidecar.absolute };
}

async function save(realRoot: string, args: Args, image: GeneratedImage) {
  const { path, sidecar } = await targetPaths(
    realRoot,
    args,
    `.${IMAGE_EXTENSIONS[image.mimeType]}`,
  );
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, image.bytes);
  const meta = {
    prompt: args.prompt,
    provider: image.provider,
    model: image.model,
    size: args.size ?? "square",
    mimeType: image.mimeType,
    bytes: image.bytes.length,
    createdAt: new Date().toISOString(),
  };
  await writeFile(sidecar, `${JSON.stringify(meta, null, 2)}\n`);
  return { path, sidecar };
}

async function generate(
  connection: BoardConnection,
  args: Args,
  signal: AbortSignal,
): Promise<CallToolResult> {
  // Fail on bad input or a missing key before paying for a generation.
  const realRoot = await realpathNative(connection.root);
  if (args.save_to !== undefined) await writablePath(realRoot, args.save_to);
  const provider = pickProvider(process.env);
  const client = await connection.client();
  const previous = await client
    .request(API.activity, { signal })
    .then((response) => response.activity.step)
    .catch(() => null);
  await client
    .request(API.agentStatus, {
      body: { text: "Generating an image", focus: args.reply_to ?? args.near },
      signal,
    })
    .catch(() => undefined);
  try {
    const image = await provider.generate(
      args.prompt,
      args.size ?? "square",
      signal,
    );
    const saved = await save(realRoot, args, image);
    // add_image's path: a local board reads the file, a linked hosted board gets it uploaded.
    const placed = await connection.run((board) =>
      board.images(
        {
          path: saved.path,
          caption: args.caption,
          replyTo: args.reply_to,
          near: args.near,
          at: args.at,
        },
        signal,
      ),
    );
    const result = {
      ...placed,
      provider: image.provider,
      model: image.model,
      saved: {
        path: rootRelative(realRoot, saved.path),
        sidecar: rootRelative(realRoot, saved.sidecar),
      },
    };
    return json(result);
  } finally {
    await client
      .request(API.agentStatus, { body: { text: previous } })
      .catch(() => undefined);
  }
}

export function registerGenerateImageTool(
  server: McpServer,
  connection: BoardConnection,
): void {
  server.registerTool(
    "generate_image",
    {
      title: "Generate an image",
      description:
        "Generates an image from a text prompt and puts it on the board: concept art, mood boards, mockup textures, illustrations. Runs on this machine with the user's own OPENAI_API_KEY or GEMINI_API_KEY (SIDECANVAS_IMAGE_PROVIDER forces one) and fails with a clear message when neither is set. The file and a JSON sidecar with the prompt and provider are saved under .sidecanvas/generated/ (or save_to). With reply_to it sits beside that mark with an arrow. Takes 5-60 s. Prefer draw for diagrams and sketches the human should edit.",
      inputSchema: argsSchema.shape,
      annotations: { ...additive, openWorldHint: true },
    },
    (args, extra) => guard(() => generate(connection, args, extra.signal)),
  );
}
