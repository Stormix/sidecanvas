import { createReadStream, type Stats } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import type { ServerResponse } from "node:http";
import {
  dirname,
  extname,
  isAbsolute,
  join,
  relative,
  resolve,
  sep,
} from "node:path";
import { fileURLToPath } from "node:url";
import { APP_NAME, WEB_BUNDLE_DIR } from "@sidecanvas/shared/constants";

const MIME_TYPES = new Map(
  Object.entries({
    ".html": "text/html; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".mjs": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".map": "application/json; charset=utf-8",
    ".txt": "text/plain; charset=utf-8",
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
  }),
);

/**
 * `dist/web` of the installed package: found by walking up from this module to the package.json
 * named sidecanvas, which works both from the bundled CLI (dist/cli) and from source (packages/server/src).
 */
export async function defaultWebDir(): Promise<string> {
  let dir = dirname(fileURLToPath(import.meta.url));
  for (;;) {
    try {
      const pkg: unknown = JSON.parse(
        await readFile(join(dir, "package.json"), "utf8"),
      );
      if (
        typeof pkg === "object" &&
        pkg !== null &&
        "name" in pkg &&
        (pkg.name === APP_NAME || pkg.name === "sidecanvas-workspace")
      ) {
        return join(dir, "dist", "web");
      }
    } catch {
      // no package.json here; keep walking up
    }
    const parent = dirname(dir);
    if (parent === dir)
      return join(dirname(fileURLToPath(import.meta.url)), "..", "web");
    dir = parent;
  }
}

async function fileStats(path: string): Promise<Stats | null> {
  try {
    const info = await stat(path);
    return info.isFile() ? info : null;
  } catch {
    return null;
  }
}

/** Serves the prebuilt web UI with an SPA fallback to index.html for app routes. */
export class WebFiles {
  private readonly root: string;

  constructor(dir: string) {
    this.root = resolve(dir);
  }

  /**
   * `beforeIndex` runs right before index.html is sent (to set the session cookie). Returns false
   * when nothing matched, so the caller can answer 404.
   */
  async serve(
    pathname: string,
    res: ServerResponse,
    headOnly: boolean,
    beforeIndex: () => void,
  ): Promise<boolean> {
    let decoded: string;
    try {
      decoded = decodeURIComponent(pathname);
    } catch {
      return false;
    }
    if (decoded.includes("\0")) return false;
    const target = resolve(this.root, `.${decoded.split("/").join(sep)}`);
    const rel = relative(this.root, target);
    if (rel.startsWith("..") || isAbsolute(rel)) return false;

    const indexPath = join(this.root, "index.html");
    const direct = rel === "" ? null : await fileStats(target);
    if (direct && target !== indexPath) {
      const immutable = rel.split(sep)[0] === WEB_BUNDLE_DIR;
      this.send(res, target, direct, immutable, headOnly);
      return true;
    }
    if (
      rel !== "" &&
      target !== indexPath &&
      (extname(rel) !== "" || rel.split(sep)[0] === WEB_BUNDLE_DIR)
    ) {
      return false;
    }
    const index = await fileStats(indexPath);
    if (!index) {
      const message = `The ${APP_NAME} web UI is not built (no ${indexPath}). Run \`pnpm build:web\`.\n`;
      res.writeHead(503, {
        "content-type": "text/plain; charset=utf-8",
        "cache-control": "no-store",
      });
      res.end(headOnly ? undefined : message);
      return true;
    }
    beforeIndex();
    this.send(res, indexPath, index, false, headOnly);
    return true;
  }

  private send(
    res: ServerResponse,
    path: string,
    info: Stats,
    immutable: boolean,
    headOnly: boolean,
  ): void {
    res.writeHead(200, {
      "content-type":
        MIME_TYPES.get(extname(path).toLowerCase()) ??
        "application/octet-stream",
      "content-length": info.size,
      "cache-control": immutable
        ? "public, max-age=31536000, immutable"
        : "no-cache",
      "x-content-type-options": "nosniff",
      "referrer-policy": "no-referrer",
    });
    if (headOnly) {
      res.end();
      return;
    }
    const stream = createReadStream(path);
    stream.on("error", () => res.destroy());
    stream.pipe(res);
  }
}
