import { createHmac } from "node:crypto";
import { stat } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { extname, isAbsolute, join, relative, sep } from "node:path";
import { HOST } from "@sidecanvas/shared/constants";
import {
  REPO_FILES_KEY_MARK,
  REPO_FILES_PREFIX,
} from "@sidecanvas/shared/embed";
import { errorMessage } from "@sidecanvas/shared/text";
import { AssetStore, realpathNative } from "./assets";
import { HttpError } from "./errors";
import { isAllowedHost, isAuthorized, safeEqual } from "./security";
import type { App } from "./routes";

// Repo files for embeds, served by the local board server only (hosted boards embed https URLs).
//
// GET /repo/<path> needs the session cookie or bearer token, like the API, and redirects to
// /repo/~<key>/<path>. That form is authorized by the key in the path, because the page runs in a
// sandboxed opaque origin: its subresource requests carry no SameSite=Strict cookie and send
// `Origin: null`. Every response carries `Content-Security-Policy: sandbox`, so even when opened
// in a tab the page cannot reach the board API. Paths resolve inside the board root after
// following symlinks (the same check as add_image), and hidden files and folders are never served.

const MIME_TYPES = new Map(
  Object.entries({
    ".html": "text/html; charset=utf-8",
    ".htm": "text/html; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".mjs": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".map": "application/json; charset=utf-8",
    ".txt": "text/plain; charset=utf-8",
    ".md": "text/plain; charset=utf-8",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".gif": "image/gif",
    ".webp": "image/webp",
    ".ico": "image/x-icon",
    ".woff": "font/woff",
    ".woff2": "font/woff2",
    ".ttf": "font/ttf",
    ".otf": "font/otf",
    ".wasm": "application/wasm",
    ".mp4": "video/mp4",
    ".webm": "video/webm",
  }),
);

const SANDBOX_CSP =
  "sandbox allow-scripts allow-forms allow-modals allow-popups allow-popups-to-escape-sandbox allow-downloads";

export function isRepoFilesPath(rawUrl: string | undefined): boolean {
  return (rawUrl ?? "").startsWith(REPO_FILES_PREFIX);
}

/** Capability key for /repo/~<key>/; stable for the server's lifetime, unknown outside the board. */
function repoKey(app: App): string {
  return createHmac("sha256", app.gate.sessionSecret)
    .update("sidecanvas repo files")
    .digest("hex")
    .slice(0, 32);
}

function hasHiddenSegment(rel: string): boolean {
  return rel.split(sep).some((segment) => segment.startsWith("."));
}

/**
 * The real path of a repo file, or an HttpError. A directory resolves to its index.html, with
 * `directory` set. `path` uses forward slashes and is relative to the board root.
 */
export async function resolveRepoFile(
  root: string,
  path: string,
): Promise<{ real: string; directory: boolean }> {
  const segments = path.split("/").filter((s) => s !== "");
  if (
    segments.some((s) => s === "." || s === ".." || s.startsWith(".")) ||
    path.includes("\0")
  ) {
    throw new HttpError("forbidden", `${path} is not served`);
  }
  const realRoot = await realpathNative(root);
  let real: string;
  try {
    real = await realpathNative(join(realRoot, ...segments));
  } catch {
    throw new HttpError("not_found", `no such file: ${path}`);
  }
  const rel = relative(realRoot, real);
  if (rel.startsWith("..") || isAbsolute(rel) || hasHiddenSegment(rel))
    throw new HttpError("forbidden", `${path} is outside the board root`);
  const info = await stat(real);
  if (info.isDirectory()) {
    const index = await resolveRepoFile(
      root,
      [...segments, "index.html"].join("/"),
    );
    return { real: index.real, directory: true };
  }
  if (!info.isFile())
    throw new HttpError("bad_request", `${path} is not a file`);
  return { real, directory: false };
}

function sendText(res: ServerResponse, status: number, text: string): void {
  res.writeHead(status, {
    "content-type": "text/plain; charset=utf-8",
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
    "content-security-policy": SANDBOX_CSP,
  });
  res.end(text);
}

/**
 * Serves /repo/* before the Origin check (sandboxed pages send `Origin: null`). Checks Host itself.
 * Never throws.
 */
export async function serveRepoFiles(
  app: App,
  req: IncomingMessage,
  res: ServerResponse,
): Promise<void> {
  try {
    if (!isAllowedHost(req.headers, app.gate.port)) {
      sendText(res, 403, "forbidden host\n");
      return;
    }
    const method = req.method ?? "GET";
    if (method !== "GET" && method !== "HEAD") {
      res.setHeader("allow", "GET, HEAD");
      sendText(res, 405, "use GET\n");
      return;
    }
    const url = new URL(req.url ?? "/", `http://${HOST}:${app.gate.port}`);
    const rest = url.pathname.slice(REPO_FILES_PREFIX.length);
    const key = repoKey(app);
    if (!rest.startsWith(REPO_FILES_KEY_MARK)) {
      if (!isAuthorized(req.headers, app.gate)) {
        sendText(res, 401, "open the board first, then reload this page\n");
        return;
      }
      res.writeHead(302, {
        location: `${REPO_FILES_PREFIX}${REPO_FILES_KEY_MARK}${key}/${rest}${url.search}`,
        "cache-control": "no-store",
        "referrer-policy": "no-referrer",
      });
      res.end();
      return;
    }
    const slash = rest.indexOf("/");
    const given = rest.slice(
      REPO_FILES_KEY_MARK.length,
      slash === -1 ? undefined : slash,
    );
    if (!safeEqual(given, key)) {
      sendText(res, 403, "this link has expired; reopen it from the board\n");
      return;
    }
    let path: string;
    try {
      path = (slash === -1 ? "" : rest.slice(slash + 1))
        .split("/")
        .map(decodeURIComponent)
        .join("/");
    } catch {
      sendText(res, 400, "bad path\n");
      return;
    }
    const { real, directory } = await resolveRepoFile(app.root, path);
    if (directory && !url.pathname.endsWith("/")) {
      // Relative links in the index must resolve inside the folder.
      res.writeHead(301, {
        location: `${url.pathname}/${url.search}`,
        "cache-control": "no-store",
      });
      res.end();
      return;
    }
    const assets = new AssetStore(
      app.root,
      [await realpathNative(app.root)],
      app.root,
    );
    const file = await assets.readPath(real);
    res.writeHead(200, {
      "content-type":
        MIME_TYPES.get(extname(real).toLowerCase()) ??
        "application/octet-stream",
      "content-length": file.bytes.length,
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
      "referrer-policy": "no-referrer",
      "content-security-policy": SANDBOX_CSP,
      // Module scripts from the opaque origin are CORS requests; the key already gates access.
      "access-control-allow-origin": "*",
    });
    res.end(method === "HEAD" ? undefined : file.bytes);
  } catch (error) {
    if (error instanceof HttpError)
      sendText(res, error.status, `${error.message}\n`);
    else {
      app.log(`${req.method} ${req.url} failed`, error);
      sendText(res, 500, `${errorMessage(error)}\n`);
    }
  }
}
