import { createHash } from "node:crypto";
import { mkdir, readFile, realpath, rm } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, isAbsolute, join } from "node:path";
import * as z from "zod";
import { writeFileAtomic } from "@sidecanvas/server/persistence";
import { SIDECANVAS_DIR } from "@sidecanvas/shared/constants";
import { CliError } from "./errors";

const linkSchema = z.strictObject({ url: z.string(), boardId: z.uuid() });
type Link = z.infer<typeof linkSchema>;
export type RemoteInfo = Link & { root: string; token: string };

export function parseBoardURL(input: string): Link {
  const url = URL.parse(input);
  const boardId = url?.pathname.match(/^\/b\/([^/]+)\/?$/)?.[1];
  const local =
    url?.origin === "http://localhost:8787" ||
    url?.origin === "http://127.0.0.1:8787";
  if (
    !url ||
    (!local && url.protocol !== "https:") ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    !boardId ||
    !z.uuid().safeParse(boardId).success
  ) {
    throw new CliError(
      "Use the HTTPS board URL ending in /b/<board-id>, without a share key or query.",
    );
  }
  return { boardId, url: `${url.origin}/b/${boardId}` };
}

function linkPath(root: string) {
  return join(root, SIDECANVAS_DIR, "remote.json");
}

// Scope secrets to both the exact board URL and this checkout. A link committed by
// another user must never grant their checkout access to credentials from ours.
async function tokenPath(root: string, url: string) {
  const config =
    process.platform === "win32"
      ? process.env.APPDATA
      : process.env.XDG_CONFIG_HOME;
  const base =
    config && isAbsolute(config) ? config : join(homedir(), ".config");
  const key = createHash("sha256")
    .update(await realpath(root))
    .update("\0")
    .update(url)
    .digest("hex");
  return join(base, "sidecanvas", "agents", `${key}.token`);
}

async function readOptional(path: string) {
  try {
    return await readFile(path, "utf8");
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT")
      return null;
    throw error;
  }
}

async function readLink(root: string): Promise<Link | null> {
  const raw = await readOptional(linkPath(root));
  if (raw === null) return null;
  try {
    const link = linkSchema.parse(JSON.parse(raw));
    const parsed = parseBoardURL(link.url);
    if (link.boardId === parsed.boardId) return parsed;
  } catch {
    // Avoid echoing invalid data, which might contain a pasted secret.
  }
  throw new CliError(
    "Invalid .sidecanvas/remote.json. Run `sidecanvas link <board-url>` to repair it.",
  );
}

export async function remoteInfo(root: string): Promise<RemoteInfo | null> {
  const link = await readLink(root);
  if (!link) return null;
  const token = (await readOptional(await tokenPath(root, link.url)))?.trim();
  if (!token)
    throw new CliError(
      `No agent token for this checkout. Run \`sidecanvas link ${link.url}\`.`,
    );
  return { ...link, root, token };
}

export async function saveLink({ root, token, url, boardId }: RemoteInfo) {
  const old = await readLink(root).catch((error: unknown) => {
    if (error instanceof CliError) return null; // Repair a malformed link.
    throw error;
  });
  const file = await tokenPath(root, url);
  await mkdir(dirname(file), { recursive: true, mode: 0o700 });
  await mkdir(join(root, SIDECANVAS_DIR), { recursive: true });
  await writeFileAtomic(file, token, 0o600);
  await writeFileAtomic(
    linkPath(root),
    `${JSON.stringify({ url, boardId }, null, 2)}\n`,
  );
  if (old && old.url !== url)
    await rm(await tokenPath(root, old.url), { force: true });
}

export async function unlinkBoard(root: string) {
  const link = await readLink(root);
  if (!link) return;
  await rm(await tokenPath(root, link.url), { force: true });
  await rm(linkPath(root), { force: true });
}
