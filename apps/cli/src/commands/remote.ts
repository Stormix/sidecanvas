import { createHash } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { parseArgs } from "node:util";
import * as z from "zod";
import { acquireBoardLock } from "@sidecanvas/server/discovery";
import { sniffImage } from "@sidecanvas/server/image-info";
import {
  roomSnapshotSchema,
  writeFileAtomic,
} from "@sidecanvas/server/persistence";
import {
  ASSET_FILE_PATTERN,
  AUTH_SCHEME,
  ASSETS_DIR,
  ASSETS_URL_PREFIX,
  BOARD_FILE,
  IMAGE_EXTENSIONS,
  MAX_ASSET_BYTES,
  SIDECANVAS_DIR,
} from "@sidecanvas/shared/constants";
import { API } from "@sidecanvas/shared/api";
import { plural } from "@sidecanvas/shared/text";
import { type Command, optionsHelp, parseOptions, ROOT_OPTION } from "../args";
import { BoardClient } from "../client";
import { resolveRoot } from "../discovery";
import { CliError } from "../errors";
import {
  parseBoardURL,
  type RemoteInfo,
  remoteInfo,
  saveLink,
  unlinkBoard,
} from "../remote";

/** Raw terminal input with no output stream keeps pasted credentials out of scrollback. */
async function readToken() {
  const interactive = Boolean(process.stdin.isTTY);
  if (interactive)
    process.stderr.write("Paste the agent token (hidden), then press Enter: ");
  const input = createInterface({
    input: process.stdin,
    terminal: interactive,
  });
  input.once("SIGINT", () => input.close());
  try {
    for await (const line of input) return line;
    return "";
  } finally {
    input.close();
    if (interactive) process.stderr.write("\n");
  }
}

export const linkCommand: Command = {
  summary: "Connect this checkout to a hosted board.",
  usage: `Usage: sidecanvas link <board-url> [--token <token>] [--root <dir>]

Copy the board URL and create a token in board settings. Paste the token when
prompted or pipe it on stdin. The link is saved only after the board verifies it.

${optionsHelp([["--token <token>", "Agent token. Prefer stdin to keep it out of shell history."]])}`,
  async run(argv) {
    const { values, positionals } = parseArgs({
      args: argv,
      options: { ...ROOT_OPTION, token: { type: "string" } },
      allowPositionals: true,
    });
    if (positionals.length !== 1 || !positionals[0])
      throw new CliError("Usage: sidecanvas link <board-url> [--root <dir>]");
    const root = resolveRoot(values.root);
    const board = parseBoardURL(positionals[0]);
    const token = (values.token ?? (await readToken())).trim();
    if (!/^[\x21-\x7e]+$/.test(token))
      throw new CliError("An agent token is required.");
    const info = { root, ...board, token };
    await new BoardClient(info).request(API.status);
    await saveLink(info);
    process.stdout.write(`Linked ${root} to ${board.url}\n`);
    return 0;
  },
};

export const unlinkCommand: Command = {
  summary: "Disconnect this checkout and forget its agent token.",
  usage: `Usage: sidecanvas unlink [--root <dir>]

Use board settings to revoke the token on the server. Your local export is kept.

${optionsHelp([])}`,
  async run(argv) {
    const root = resolveRoot(parseOptions("unlink", argv, ROOT_OPTION).root);
    await unlinkBoard(root);
    process.stdout.write(`Using the local board for ${root}.\n`);
    return 0;
  },
};

async function download(info: RemoteInfo, path: string, limit: number) {
  const response = await fetch(info.url + path, {
    headers: { authorization: `${AUTH_SCHEME} ${info.token}` },
    redirect: "error",
    signal: AbortSignal.timeout(120_000),
  });
  if (!response.ok || !response.body) {
    await response.body?.cancel();
    throw new CliError(`Could not download ${path} (HTTP ${response.status}).`);
  }
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.length;
    if (size > limit) throw new CliError(`Download too large: ${path}.`);
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, size);
}

const imageAsset = z.object({
  typeName: z.literal("asset"),
  props: z.object({ src: z.string().startsWith(ASSETS_URL_PREFIX) }),
});

async function exportBoard(info: RemoteInfo) {
  const raw = await download(info, "/api/export", 128 * 1024 * 1024);
  const snapshot = roomSnapshotSchema.safeParse(
    JSON.parse(raw.toString("utf8")),
  );
  if (!snapshot.success)
    throw new CliError("The server returned an invalid board snapshot.");
  const dir = join(info.root, SIDECANVAS_DIR);
  const assets = join(dir, ASSETS_DIR);
  const files = new Set<string>();
  for (const { state } of snapshot.data.documents) {
    const asset = imageAsset.safeParse(state);
    if (!asset.success) continue;
    const file = asset.data.props.src.slice(ASSETS_URL_PREFIX.length);
    if (!ASSET_FILE_PATTERN.test(file))
      throw new CliError("Invalid asset path in the board snapshot.");
    files.add(file);
  }
  await mkdir(assets, { recursive: true });
  for (const file of files) {
    const bytes = await download(
      info,
      ASSETS_URL_PREFIX + file,
      MAX_ASSET_BYTES,
    );
    const image = sniffImage(bytes);
    const hash = createHash("sha256")
      .update(bytes)
      .digest("hex")
      .slice(0, file.indexOf("."));
    if (!image || file !== `${hash}.${IMAGE_EXTENSIONS[image.mimeType]}`) {
      throw new CliError(`Invalid image data for ${file}.`);
    }
    await writeFileAtomic(join(assets, file), bytes);
  }
  // Take the same lock as serve only for the final swap, never over a network call.
  const lock = await acquireBoardLock(info.root);
  try {
    await writeFileAtomic(
      join(dir, BOARD_FILE),
      `${JSON.stringify(snapshot.data, null, 2)}\n`,
    );
  } finally {
    await lock.release();
  }
  return files.size;
}

export const pullCommand: Command = {
  summary: "Export the linked board and its images to .sidecanvas/.",
  usage: `Usage: sidecanvas pull [--root <dir>]

Downloads referenced assets and replaces .sidecanvas/board.json with a snapshot.
Stop any local server for this checkout first. The hosted link stays active.

${optionsHelp([])}`,
  async run(argv) {
    const root = resolveRoot(parseOptions("pull", argv, ROOT_OPTION).root);
    const info = await remoteInfo(root);
    if (!info) throw new CliError("Run `sidecanvas link <board-url>` first.");
    const count = await exportBoard(info);
    process.stdout.write(
      `Saved ${join(root, SIDECANVAS_DIR, BOARD_FILE)} with ${plural(count, "asset")}.\n`,
    );
    return 0;
  },
};
