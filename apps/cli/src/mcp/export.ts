import { Buffer } from "node:buffer";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, extname, join } from "node:path";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import * as z from "zod";
import { realpathNative } from "@sidecanvas/server/assets";
import { API, boundsSchema, shapeIdSchema } from "@sidecanvas/shared/api";
import { MAX_IDS_PER_REQUEST } from "@sidecanvas/shared/constants";
import {
  EXPORT_DEFAULT_DIR,
  EXPORT_FORMATS,
  EXPORT_TIMEOUT_MS,
  type ExportFormat,
  type ExportResponse,
} from "@sidecanvas/shared/export";
import type { BoardConnection } from "../connection";
import { CliError } from "../errors";
import { additive, guard, json, writablePath } from "./common";

/**
 * `path` (default docs/board/<slug>.<ext>) resolved inside the board root. A directory-like path
 * (ending in / or without an extension) gets `<slug>.<ext>` appended.
 */
async function resolveTarget(
  root: string,
  format: ExportFormat,
  slug: string,
  path: string | undefined,
): Promise<{ absolute: string; relative: string }> {
  const realRoot = await realpathNative(root);
  let wanted = path ?? `${EXPORT_DEFAULT_DIR}/`;
  if (/[\\/]$/.test(wanted) || extname(wanted) === "")
    wanted = join(wanted, `${slug}.${format}`);
  return writablePath(realRoot, wanted);
}

function fileBytes(result: ExportResponse): Buffer {
  return result.format === "png"
    ? Buffer.from(result.data, "base64")
    : Buffer.from(result.text, "utf8");
}

export function registerExportTool(
  server: McpServer,
  connection: BoardConnection,
): void {
  server.registerTool(
    "export",
    {
      title: "Export part of the board to a file",
      description: `Writes a board region into the repo and returns the path. format png or svg is rendered by the open board tab (embeds show as a placeholder); md is an outline of the cards, notes and text in reading order (frames become headings, embeds become links) and needs no tab. Region: frame (a frame or group id and its contents), ids (those shapes and what they contain), bounds (everything on the page in that area), or none for the whole page. Default path ${EXPORT_DEFAULT_DIR}/<slug>.<format>, the slug coming from the frame title, the shape's text or the board name; paths outside the board root (or the linked checkout, for hosted boards) are refused.`,
      inputSchema: {
        format: z.enum(EXPORT_FORMATS).describe("png, svg or md."),
        frame: shapeIdSchema
          .optional()
          .describe("Export this frame and its contents."),
        ids: z
          .array(shapeIdSchema)
          .min(1)
          .max(MAX_IDS_PER_REQUEST)
          .optional()
          .describe("Export these shapes and their contents."),
        bounds: boundsSchema
          .optional()
          .describe("Export this page-space region {x, y, w, h}."),
        path: z
          .string()
          .min(1)
          .optional()
          .describe(
            `File or folder inside the board root, relative to it. Default ${EXPORT_DEFAULT_DIR}/.`,
          ),
      },
      annotations: { ...additive, idempotentHint: true },
    },
    (args, extra) =>
      guard(async () =>
        json(
          await connection.run(async (client) => {
            const regions = [args.frame, args.ids, args.bounds].filter(
              (value) => value !== undefined,
            );
            if (regions.length > 1)
              throw new CliError("Pass at most one of frame, ids or bounds.");
            const result = await client.request(API.exportRegion, {
              body: {
                format: args.format,
                frame: args.frame,
                ids: args.ids,
                bounds: args.bounds,
              },
              signal: extra.signal,
              timeoutMs: EXPORT_TIMEOUT_MS + 15_000,
            });
            const target = await resolveTarget(
              client.info.root,
              args.format,
              result.slug,
              args.path,
            );
            const bytes = fileBytes(result);
            await mkdir(dirname(target.absolute), { recursive: true });
            await writeFile(target.absolute, bytes);
            return {
              path: target.relative,
              absolutePath: target.absolute,
              format: result.format,
              bytes: bytes.length,
              bounds: result.bounds,
              ...(result.format === "md"
                ? { items: result.items }
                : { width: result.width, height: result.height }),
            };
          }),
        ),
      ),
  );
}
