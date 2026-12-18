import { createReadStream, realpath } from "node:fs";
import { access, readFile, stat } from "node:fs/promises";
import type { ServerResponse } from "node:http";
import { basename, isAbsolute, join, relative, resolve } from "node:path";
import { promisify } from "node:util";
import {
  ALLOWED_IMAGE_MIME_TYPES,
  type AllowedImageMimeType,
  IMAGE_EXTENSIONS,
  MAX_ASSET_BYTES,
} from "@sidecanvas/shared/constants";
import { errorMessage } from "@sidecanvas/shared/text";
import { HttpError, imageTooLarge } from "./errors";
import { prepareAsset, type StoredAsset } from "./image-info";
import { isMissingFile, writeFileAtomic } from "./persistence";

/** Native realpath resolves junctions and Windows 8.3 names that the JS fallback leaves alone. */
export const realpathNative = promisify(realpath.native);

const URL_FETCH_TIMEOUT_MS = 20_000;

export type ImageSource = { bytes: Buffer<ArrayBuffer>; name: string };

const MIME_BY_EXTENSION = new Map<string, AllowedImageMimeType>(
  ALLOWED_IMAGE_MIME_TYPES.map((mime) => [IMAGE_EXTENSIONS[mime], mime]),
);

export function isInside(dir: string, target: string): boolean {
  const rel = relative(dir, target);
  return rel !== "" && !rel.startsWith("..") && !isAbsolute(rel);
}

/** Content-addressed image files in `.sidecanvas/assets`, plus the checks on every way in. */
export class AssetStore {
  constructor(
    private readonly dir: string,
    /** Real paths (symlinks resolved) that `add_image({path})` may read from. */
    private readonly readableDirs: readonly string[],
    /** Relative `path` inputs resolve against this directory (the board root). */
    private readonly baseDir: string,
  ) {}

  async store(bytes: Buffer<ArrayBuffer>): Promise<StoredAsset> {
    const asset = await prepareAsset(bytes);
    const target = join(this.dir, asset.file);
    try {
      await access(target);
    } catch {
      await writeFileAtomic(target, bytes);
    }
    return asset;
  }

  /** Reads a file that must resolve, after following symlinks, inside one of the readable dirs. */
  async readPath(input: string): Promise<ImageSource> {
    let real: string;
    try {
      real = await realpathNative(resolve(this.baseDir, input));
    } catch (error) {
      if (isMissingFile(error))
        throw new HttpError("not_found", `no such file: ${input}`);
      throw error;
    }
    if (!this.readableDirs.some((dir) => isInside(dir, real))) {
      throw new HttpError(
        "forbidden",
        `${input} is outside the board root and the allowed directories`,
      );
    }
    const info = await stat(real);
    if (!info.isFile())
      throw new HttpError("bad_request", `${input} is not a file`);
    if (info.size > MAX_ASSET_BYTES) throw imageTooLarge();
    return { bytes: await readFile(real), name: basename(real) };
  }

  async fetchUrl(url: string): Promise<ImageSource> {
    let response: Response;
    try {
      response = await fetch(url, {
        redirect: "follow",
        signal: AbortSignal.timeout(URL_FETCH_TIMEOUT_MS),
      });
    } catch (error) {
      throw new HttpError(
        "bad_request",
        `could not fetch ${url}: ${errorMessage(error)}`,
      );
    }
    if (!response.ok) {
      await response.body?.cancel();
      throw new HttpError(
        "bad_request",
        `could not fetch ${url}: HTTP ${response.status}`,
      );
    }
    const declared = Number(response.headers.get("content-length"));
    if (Number.isFinite(declared) && declared > MAX_ASSET_BYTES) {
      await response.body?.cancel();
      throw imageTooLarge();
    }
    const chunks: Uint8Array[] = [];
    let size = 0;
    if (response.body) {
      try {
        for await (const chunk of response.body) {
          size += chunk.length;
          if (size > MAX_ASSET_BYTES) {
            await response.body.cancel();
            throw imageTooLarge();
          }
          chunks.push(chunk);
        }
      } catch (error) {
        if (error instanceof HttpError) throw error;
        throw new HttpError(
          "bad_request",
          `could not fetch ${url}: ${errorMessage(error)}`,
        );
      }
    }
    const last = new URL(response.url || url).pathname
      .split("/")
      .findLast(Boolean);
    return {
      bytes: Buffer.concat(chunks, size),
      name: last ? safeDecode(last) : "image",
    };
  }

  /** Streams a stored file; `file` must already match ASSET_FILE_PATTERN. */
  async serve(
    file: string,
    res: ServerResponse,
    headOnly: boolean,
  ): Promise<void> {
    const mimeType = MIME_BY_EXTENSION.get(
      file.slice(file.lastIndexOf(".") + 1),
    );
    const target = join(this.dir, file);
    let size: number;
    try {
      size = (await stat(target)).size;
    } catch (error) {
      if (isMissingFile(error))
        throw new HttpError("not_found", `no asset ${file}`);
      throw error;
    }
    if (!mimeType) throw new HttpError("not_found", `no asset ${file}`);
    res.writeHead(200, {
      "content-type": mimeType,
      "content-length": size,
      "cache-control": "private, max-age=31536000, immutable",
      "x-content-type-options": "nosniff",
      "content-security-policy": "default-src 'none'; sandbox",
    });
    if (headOnly) {
      res.end();
      return;
    }
    const stream = createReadStream(target);
    stream.on("error", () => res.destroy());
    stream.pipe(res);
  }
}

function safeDecode(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}
