import { isShapeId } from "@tldraw/tlschema";
import * as z from "zod";
import { MAX_STATUS_TEXT_LENGTH, REPO_FILES_PREFIX } from "./constants";
import { ITEM_KINDS } from "./describe";

// Kept free of imports from ./api, which imports this module for its route table.

export { REPO_FILES_PREFIX };
export const REPO_FILES_KEY_MARK = "~";

export const EMBED_DEFAULT_WIDTH = 800;
export const EMBED_DEFAULT_HEIGHT = 560;
export const EMBED_MIN_SIZE = 160;
export const EMBED_MAX_SIZE = 4096;
export const EMBED_MAX_URL_LENGTH = 2048;
/** Height of the title bar the web draws above the page, inside the shape's `h`. */
export const EMBED_BAR_HEIGHT = 34;

/** `meta.embed` on an embed shape the agent made: a title, and `rev`, bumped to reload it. */
export const EMBED_META_KEY = "embed";
export const embedMetaSchema = z.object({
  rev: z.number().int().nonnegative(),
  title: z.string().optional(),
});
export type EmbedMeta = z.infer<typeof embedMetaSchema>;

export function readEmbedMeta(meta: unknown): EmbedMeta {
  const record =
    typeof meta === "object" && meta !== null && !Array.isArray(meta)
      ? (meta as Record<string, unknown>)
      : {};
  const parsed = embedMetaSchema.safeParse(record[EMBED_META_KEY]);
  return parsed.success ? parsed.data : { rev: 0 };
}

export function embedMetaJson(meta: EmbedMeta): {
  rev: number;
  title?: string;
} {
  return meta.title === undefined
    ? { rev: meta.rev }
    : { rev: meta.rev, title: meta.title };
}

export type EmbedTarget =
  | { kind: "web"; url: string }
  /** `path` is repo-relative with forward slashes; `url` is `/repo/<encoded path>`. */
  | { kind: "repo"; path: string; url: string };

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);
const SCHEME = /^[a-z][a-z0-9+.-]*:/i;
const WINDOWS_DRIVE = /^[a-z]:[\\/]/i;

function isLoopback(hostname: string): boolean {
  return (
    LOOPBACK_HOSTS.has(hostname) ||
    hostname.endsWith(".localhost") ||
    /^127(\.\d{1,3}){3}$/.test(hostname)
  );
}

/**
 * Reads what an embed points at. `local` is false on hosted boards, which accept only https.
 * Locally: any https URL, http on loopback (dev servers), or a repo-relative file path. Returns
 * the reason as a string when the input is refused.
 */
export function parseEmbedTarget(
  input: string,
  local: boolean,
): EmbedTarget | string {
  const value = input.trim();
  if (value.length === 0) return "the url is empty";
  if (SCHEME.test(value) && !WINDOWS_DRIVE.test(value)) {
    // This package has no DOM or Node types, so no URL class: zod checks validity, a regex splits.
    const parts = /^(https?):\/\/([^/?#]*)/i.exec(value);
    if (!z.url().safeParse(value).success || !parts)
      return `use an https URL, http on localhost (a dev server), or a file path inside the repo, not ${value}`;
    const protocol = (parts[1] ?? "").toLowerCase();
    const authority = parts[2] ?? "";
    if (authority.includes("@"))
      return "URLs with credentials are not accepted";
    const hostname = (
      authority.startsWith("[")
        ? authority.slice(0, authority.indexOf("]") + 1)
        : authority.replace(/:\d*$/, "")
    ).toLowerCase();
    if (protocol === "https") return { kind: "web", url: value };
    if (!local) return "hosted boards accept only https URLs";
    if (isLoopback(hostname)) return { kind: "web", url: value };
    return "http works only on localhost (a dev server); use https for other sites";
  }
  if (!local) return "hosted boards accept only https URLs, not repo files";
  return parseRepoPath(value);
}

function parseRepoPath(value: string): EmbedTarget | string {
  const cut = value.search(/[?#]/);
  const rawPath = (cut === -1 ? value : value.slice(0, cut)).replace(
    /\\/g,
    "/",
  );
  const suffix = cut === -1 ? "" : value.slice(cut);
  const path = rawPath.startsWith(REPO_FILES_PREFIX)
    ? rawPath.slice(REPO_FILES_PREFIX.length)
    : rawPath.replace(/^(\.\/)+/, "");
  if (path.startsWith("/") || WINDOWS_DRIVE.test(path))
    return "pass a file path relative to the board root";
  if (path.includes("\0")) return "the path contains a NUL byte";
  // A trailing slash names a folder, which serves its index.html.
  const folder = path.endsWith("/");
  const segments = (folder ? path.slice(0, -1) : path).split("/");
  for (const segment of segments) {
    if (segment === "" || segment === "." || segment === "..")
      return `${value} must be a plain path inside the board root (no empty, . or .. parts)`;
    if (segment.startsWith("."))
      return `${value} goes through a hidden file or folder, which is never served`;
  }
  const encoded = segments.map(encodeURIComponent).join("/");
  return {
    kind: "repo",
    path: segments.join("/"),
    url: `${REPO_FILES_PREFIX}${encoded}${folder ? "/" : ""}${suffix}`,
  };
}

/** The repo path an embed URL serves, or null for a web URL. */
export function repoPathOf(url: string): string | null {
  if (!url.startsWith(REPO_FILES_PREFIX)) return null;
  const path = url.slice(REPO_FILES_PREFIX.length).split(/[?#]/, 1)[0] ?? "";
  try {
    return path.split("/").map(decodeURIComponent).join("/");
  } catch {
    return null;
  }
}

// Wire schemas -------------------------------------------------------------------------------

const shapeId = z.string().refine((value) => isShapeId(value), {
  message: 'expected a shape id like "shape:abc123"',
});
const point = z.object({ x: z.number(), y: z.number() });
const embedSize = z.number().int().min(EMBED_MIN_SIZE).max(EMBED_MAX_SIZE);
const itemRef = z.object({
  id: z.string(),
  kind: z.enum(ITEM_KINDS),
  bounds: z.object({
    x: z.number(),
    y: z.number(),
    w: z.number().nonnegative(),
    h: z.number().nonnegative(),
  }),
});

/**
 * POST /api/embeds. `url` is an https URL, http on loopback, or a repo-relative file path (local
 * boards only). Placed at `at`, beside `near`, or beside the board's content.
 */
export const embedRequestSchema = z
  .strictObject({
    url: z.string().min(1).max(EMBED_MAX_URL_LENGTH),
    w: embedSize.default(EMBED_DEFAULT_WIDTH),
    h: embedSize.default(EMBED_DEFAULT_HEIGHT),
    near: shapeId.optional(),
    at: point.optional(),
    title: z.string().min(1).max(MAX_STATUS_TEXT_LENGTH).optional(),
  })
  .refine((r) => r.near === undefined || r.at === undefined, {
    message: "pass at most one of near or at",
  });
export const embedResponseSchema = z.object({
  embed: itemRef,
  /** What the shape stores: the normalized URL, or `/repo/<path>` for a repo file. */
  url: z.string(),
  source: z.enum(["web", "repo"]),
});

/** POST /api/embeds/refresh: bumps `meta.embed.rev`, which reloads the page in every tab. */
export const embedRefreshRequestSchema = z.strictObject({ id: shapeId });
export const embedRefreshResponseSchema = z.object({
  embed: itemRef,
  rev: z.number().int().nonnegative(),
});

export type ParsedEmbedRequest = z.output<typeof embedRequestSchema>;

/** Spread into api.ts `API`. */
export const EMBED_ROUTES = {
  embed: {
    method: "POST",
    path: "/api/embeds",
    auth: "session",
    roles: ["agent"],
    query: null,
    body: embedRequestSchema,
    response: embedResponseSchema,
  },
  embedRefresh: {
    method: "POST",
    path: "/api/embeds/refresh",
    auth: "session",
    roles: ["agent"],
    query: null,
    body: embedRefreshRequestSchema,
    response: embedRefreshResponseSchema,
  },
} as const;
/** Spread into api.ts `ACTIVITY_TOOL_BY_ROUTE`. */
export const EMBED_TOOL_BY_ROUTE = {
  embed: "embed",
  embedRefresh: "embed_refresh",
} as const;
