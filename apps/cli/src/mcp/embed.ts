import { isAbsolute, resolve } from "node:path";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import * as z from "zod";
import { isInside, realpathNative } from "@sidecanvas/server/assets";
import { resolveRepoFile } from "@sidecanvas/server/embed-files";
import { API, pointSchema } from "@sidecanvas/shared/api";
import { MAX_STATUS_TEXT_LENGTH } from "@sidecanvas/shared/constants";
import {
  EMBED_DEFAULT_HEIGHT,
  EMBED_DEFAULT_WIDTH,
  EMBED_MAX_SIZE,
  EMBED_MAX_URL_LENGTH,
  EMBED_MIN_SIZE,
  parseEmbedTarget,
} from "@sidecanvas/shared/embed";
import type { BoardClient } from "../client";
import type { BoardConnection } from "../connection";
import { CliError } from "../errors";
import { additive, guard, json, rootRelative, shapeId } from "./common";

/** An absolute path inside the root becomes root-relative, so the board stores a portable URL. */
function toRootRelative(root: string, input: string): string {
  if (!isAbsolute(input)) return input;
  const target = resolve(input);
  if (!isInside(root, target))
    throw new CliError(`${input} is outside the board root (${root}).`);
  return rootRelative(root, target);
}

/** Local repo files must exist and pass the server's path checks before the shape is made. */
async function prepareUrl(client: BoardClient, url: string): Promise<string> {
  if (client.remote) {
    const target = parseEmbedTarget(url, false);
    if (typeof target === "string")
      throw new CliError(
        `${target}. Hosted boards cannot reach this machine: deploy the page, or use a tunnel with an https URL.`,
      );
    return url;
  }
  const root = await realpathNative(client.info.root);
  const value = /^[a-z][a-z0-9+.-]*:\/\//i.test(url)
    ? url
    : toRootRelative(root, url);
  const target = parseEmbedTarget(value, true);
  if (typeof target === "string") throw new CliError(target);
  if (target.kind === "repo") await resolveRepoFile(root, target.path);
  return value;
}

export function registerEmbedTools(
  server: McpServer,
  connection: BoardConnection,
): void {
  server.registerTool(
    "embed",
    {
      title: "Embed a live web page",
      description: `Puts a LIVE web page on the board in a sandboxed frame with reload and open-in-new-tab buttons; the human double-clicks it to use it, and their marks on top of it target it. url is any https URL, a local dev server (http://localhost:5173), or an HTML file in the repo (a path relative to the board root, e.g. "docs/mockup.html", served from the board's /repo/ route; its relative CSS and JS load too). Hosted boards accept only https URLs. After you change the code, call embed_refresh({id}) to reload it in every tab. Default size ${EMBED_DEFAULT_WIDTH}x${EMBED_DEFAULT_HEIGHT}, placed beside near or the board's content unless at is given.`,
      inputSchema: {
        url: z
          .string()
          .min(1)
          .max(EMBED_MAX_URL_LENGTH)
          .describe(
            "https URL, http://localhost:<port> dev server, or a repo file path.",
          ),
        w: z
          .number()
          .int()
          .min(EMBED_MIN_SIZE)
          .max(EMBED_MAX_SIZE)
          .optional()
          .describe(
            `Width in page units, title bar included. Default ${EMBED_DEFAULT_WIDTH}.`,
          ),
        h: z
          .number()
          .int()
          .min(EMBED_MIN_SIZE)
          .max(EMBED_MAX_SIZE)
          .optional()
          .describe(
            `Height in page units, title bar included. Default ${EMBED_DEFAULT_HEIGHT}.`,
          ),
        near: shapeId("Place beside this shape.").optional(),
        at: pointSchema
          .optional()
          .describe("Explicit top-left {x, y} in page space. Not with near."),
        title: z
          .string()
          .min(1)
          .max(MAX_STATUS_TEXT_LENGTH)
          .optional()
          .describe("Title bar text. Default: the host or file path."),
      },
      annotations: { ...additive, openWorldHint: true },
    },
    (args, extra) =>
      guard(async () =>
        json(
          await connection.run(async (client) => {
            if (args.near !== undefined && args.at !== undefined)
              throw new CliError("Pass at most one of near or at.");
            const url = await prepareUrl(client, args.url);
            return client.request(API.embed, {
              body: { ...args, url },
              signal: extra.signal,
            });
          }),
        ),
      ),
  );

  server.registerTool(
    "embed_refresh",
    {
      title: "Reload an embedded page",
      description:
        "Reloads an embed (made with embed) in every open board tab, for example after you changed the code it shows. Dev servers with hot reload usually update by themselves.",
      inputSchema: { id: shapeId("The embed to reload.") },
      annotations: additive,
    },
    (args, extra) =>
      guard(async () =>
        json(
          await connection.run((client) =>
            client.request(API.embedRefresh, {
              body: args,
              signal: extra.signal,
            }),
          ),
        ),
      ),
  );
}
