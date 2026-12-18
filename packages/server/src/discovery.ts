import { readFileSync, rmSync } from "node:fs";
import { readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  healthResponseSchema,
  type ServerInfo,
  serverInfoSchema,
} from "@sidecanvas/shared/api";
import {
  API_PREFIX,
  AUTH_HEADER,
  AUTH_SCHEME,
  HOST,
  SERVER_INFO_FILE,
  SERVER_INFO_FILE_MODE,
  SIDECANVAS_DIR,
} from "@sidecanvas/shared/constants";
import { writeFileAtomic } from "./persistence";

const PROBE_TIMEOUT_MS = 1500;

export function serverInfoPath(root: string): string {
  return join(root, SIDECANVAS_DIR, SERVER_INFO_FILE);
}

export async function writeServerInfo(
  root: string,
  info: ServerInfo,
): Promise<void> {
  await writeFileAtomic(
    serverInfoPath(root),
    `${JSON.stringify(info, null, 2)}\n`,
    SERVER_INFO_FILE_MODE,
  );
}

/** The parsed discovery file, or null when it is missing or malformed. Does not check liveness. */
export async function readServerInfo(root: string): Promise<ServerInfo | null> {
  try {
    return parseServerInfo(await readFile(serverInfoPath(root), "utf8"));
  } catch {
    return null;
  }
}

function parseServerInfo(text: string): ServerInfo | null {
  try {
    const parsed = serverInfoSchema.safeParse(JSON.parse(text));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

function ownsFile(root: string, token: string): boolean {
  try {
    return (
      parseServerInfo(readFileSync(serverInfoPath(root), "utf8"))?.token ===
      token
    );
  } catch {
    return false;
  }
}

/** Removes the discovery file only if it is still this server's (a newer server may own it). */
export async function removeServerInfo(
  root: string,
  token: string,
): Promise<void> {
  if (ownsFile(root, token)) await rm(serverInfoPath(root), { force: true });
}

export function removeServerInfoSync(root: string, token: string): void {
  if (ownsFile(root, token)) rmSync(serverInfoPath(root), { force: true });
}

export function isProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error instanceof Error && "code" in error && error.code === "EPERM";
  }
}

async function probe(
  url: string,
  headers: Record<string, string>,
): Promise<Response | null> {
  try {
    return await fetch(url, {
      headers,
      signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
    });
  } catch {
    return null;
  }
}

/**
 * True when the server described by `info` is running and answering as itself: its pid is alive,
 * /api/health reports the same pid, and the token is accepted.
 */
export async function isServerInfoLive(info: ServerInfo): Promise<boolean> {
  if (!isProcessAlive(info.pid)) return false;
  const base = `http://${HOST}:${info.port}${API_PREFIX}`;
  const health = await probe(`${base}/health`, {});
  if (!health?.ok) return false;
  const parsed = healthResponseSchema.safeParse(
    await health.json().catch(() => null),
  );
  if (!parsed.success || parsed.data.pid !== info.pid) return false;
  const status = await probe(`${base}/status`, {
    [AUTH_HEADER]: `${AUTH_SCHEME} ${info.token}`,
  });
  if (!status) return false;
  await status.body?.cancel();
  return status.ok;
}

/** The running server for `root`, or null when there is none or the discovery file is stale. */
export async function findLiveServer(root: string): Promise<ServerInfo | null> {
  const info = await readServerInfo(root);
  return info && (await isServerInfoLive(info)) ? info : null;
}

/** Held by a starting or running server, so two servers never own (and overwrite) one board. */
export const LOCK_FILE = "server.lock";
/** How long a newcomer waits for a lock holder that is still starting to come up. */
const LOCK_HOLDER_GRACE_MS = 3000;
const LOCK_POLL_MS = 100;

export type BoardLock = {
  release(): Promise<void>;
  /** For `process.on('exit')`. */
  releaseSync(): void;
};

function lockPath(root: string): string {
  return join(root, SIDECANVAS_DIR, LOCK_FILE);
}

function readLockPid(root: string): number | null {
  try {
    const pid = Number(readFileSync(lockPath(root), "utf8").trim());
    return Number.isInteger(pid) && pid > 0 ? pid : null;
  } catch {
    return null;
  }
}

function alreadyRunning(root: string, info: ServerInfo): Error {
  return new Error(
    `a board server for ${root} is already running at http://${HOST}:${info.port} (pid ${info.pid})`,
  );
}

async function createLockFile(file: string): Promise<boolean> {
  try {
    await writeFile(file, String(process.pid), { flag: "wx" });
    return true;
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "EEXIST")
      return false;
    throw error;
  }
}

function ownedLock(root: string, file: string): BoardLock {
  const owned = () => readLockPid(root) === process.pid;
  return {
    release: async () => {
      if (owned()) await rm(file, { force: true });
    },
    releaseSync: () => {
      if (owned()) rmSync(file, { force: true });
    },
  };
}

/**
 * Takes `.sidecanvas/server.lock` and guarantees no live server owns the board. A lock left by a
 * dead process, or by one that did not come up within LOCK_HOLDER_GRACE_MS, is taken over.
 */
export async function acquireBoardLock(root: string): Promise<BoardLock> {
  const file = lockPath(root);
  for (let attempt = 0; attempt < 2; attempt++) {
    if (await createLockFile(file)) {
      const lock = ownedLock(root, file);
      const live = await findLiveServer(root);
      if (!live) return lock;
      await lock.release();
      throw alreadyRunning(root, live);
    }
    const holder = readLockPid(root);
    if (holder !== null && isProcessAlive(holder)) {
      const deadline = Date.now() + LOCK_HOLDER_GRACE_MS;
      for (;;) {
        const live = await findLiveServer(root);
        if (live) throw alreadyRunning(root, live);
        if (Date.now() >= deadline || !isProcessAlive(holder)) break;
        await new Promise((resolve) => setTimeout(resolve, LOCK_POLL_MS));
      }
    }
    await rm(file, { force: true });
  }
  throw new Error(
    `could not take ${file}; another server may be starting. Try again.`,
  );
}
