import { dirname, join, relative, resolve, sep } from "node:path";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { isInside, realpathNative } from "@sidecanvas/server/assets";
import { isMissingFile } from "@sidecanvas/server/persistence";
import { type ErrorCode, shapeIdSchema } from "@sidecanvas/shared/api";
import { SIDECANVAS_DIR } from "@sidecanvas/shared/constants";
import { BoardApiError, CliError, errorMessage } from "../errors";

export const readOnly = { readOnlyHint: true, openWorldHint: false } as const;
export const additive = {
  readOnlyHint: false,
  destructiveHint: false,
  openWorldHint: false,
} as const;

export const shapeId = (description: string) =>
  shapeIdSchema.describe(`${description} A shape id such as "shape:abc123".`);

const ERROR_HINTS = new Map<ErrorCode, string>([
  ["bad_request", "Check the arguments against the tool description."],
  [
    "protected_shape",
    "Those shapes belong to the human. Leave them, or pass force: true only if the human asked you to change them.",
  ],
  [
    "invalid_record",
    "That change does not fit the shape kind (for example text on an image).",
  ],
  [
    "no_tab",
    "No board tab is open, so nothing can be rendered. Ask the human to open the board (`sidecanvas open` prints the URL), or work from the structured data.",
  ],
  [
    "tab_timeout",
    "The board tab did not answer in time. Try again, or work from the structured data.",
  ],
]);

const UNKNOWN_IDS_HINT = "Call get_board to see the current ids.";

function hasIds(details: unknown): boolean {
  return typeof details === "object" && details !== null && "ids" in details;
}

export function json(value: unknown): CallToolResult {
  return { content: [{ type: "text", text: JSON.stringify(value) }] };
}

export function failure(message: string): CallToolResult {
  return { isError: true, content: [{ type: "text", text: message }] };
}

export function describeError(error: unknown): string {
  const message = errorMessage(error);
  if (!(error instanceof BoardApiError)) return message;
  const parts = [message];
  if (error.details !== undefined)
    parts.push(`details: ${JSON.stringify(error.details)}`);
  const hint =
    error.code === "not_found" && hasIds(error.details)
      ? UNKNOWN_IDS_HINT
      : ERROR_HINTS.get(error.code);
  if (hint !== undefined) parts.push(hint);
  return parts.join("\n");
}

export async function guard(
  run: () => Promise<CallToolResult>,
): Promise<CallToolResult> {
  try {
    return await run();
  } catch (error) {
    return failure(describeError(error));
  }
}

/** `target` relative to `root`, with forward slashes. */
export function rootRelative(root: string, target: string): string {
  return relative(root, target).split(sep).join("/");
}

const PROTECTED_DIRS = new Set([".git", SIDECANVAS_DIR]);

/** The deepest existing ancestor of `path`, resolved through symlinks, plus the missing segments. */
async function realAncestor(
  path: string,
): Promise<{ real: string; rest: string[] }> {
  const rest: string[] = [];
  let current = path;
  for (;;) {
    try {
      return { real: await realpathNative(current), rest };
    } catch (error) {
      if (!isMissingFile(error)) throw error;
      const parent = dirname(current);
      if (parent === current) throw new CliError(`cannot resolve ${path}`);
      rest.unshift(current.slice(parent.length).replace(/^[\\/]+/, ""));
      current = parent;
    }
  }
}

/** `wanted` resolved through symlinks. It must stay inside the root and outside .git and .sidecanvas. */
export async function writablePath(
  realRoot: string,
  wanted: string,
): Promise<{ absolute: string; relative: string }> {
  const { real, rest } = await realAncestor(resolve(realRoot, wanted));
  const absolute = join(real, ...rest);
  if (!isInside(realRoot, absolute))
    throw new CliError(
      `${wanted} is outside the board root (${realRoot}); pass a path inside it.`,
    );
  const rel = rootRelative(realRoot, absolute);
  if (rel.split("/").some((part) => PROTECTED_DIRS.has(part)))
    throw new CliError(
      `refusing to write into ${rel}; choose a path outside .git and ${SIDECANVAS_DIR}.`,
    );
  return { absolute, relative: rel };
}
