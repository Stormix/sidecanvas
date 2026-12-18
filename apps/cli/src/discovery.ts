import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, statSync } from "node:fs";
import { open, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import * as z from "zod";
import { findLiveServer, isProcessAlive } from "@sidecanvas/server/index";
import type { ServerInfo } from "@sidecanvas/shared/api";
import { ENV, SIDECANVAS_DIR } from "@sidecanvas/shared/constants";
import { BoardClient } from "./client";
import { CliError } from "./errors";
import { remoteInfo } from "./remote";

const SPAWN_READY_TIMEOUT_MS = 30_000;
const SPAWN_POLL_MS = 150;
const LOG_TAIL_CHARS = 2000;
/** A spawn lock older than this belongs to a launcher that died; it is taken over. */
const SPAWN_LOCK_STALE_MS = SPAWN_READY_TIMEOUT_MS + 5_000;

/**
 * Set by Claude Code for plugin MCP servers and monitors. Starting the search there (not at the
 * process's working directory) gives the MCP server, the monitor and a background `wait` the same
 * root even when Claude Code was started in a subfolder of the repo.
 */
const CLAUDE_PROJECT_DIR_ENV = "CLAUDE_PROJECT_DIR";

/**
 * The board root: `--root`, else SIDECANVAS_ROOT, else the nearest ancestor of the start directory
 * (CLAUDE_PROJECT_DIR when set, else the working directory) that has a `.sidecanvas` directory,
 * else the nearest one that is a git checkout, else the start directory itself.
 */
export function resolveRoot(explicit: string | undefined): string {
  const given = explicit ?? nonEmpty(process.env[ENV.root]);
  if (given !== undefined) {
    const root = resolve(given);
    if (!isDirectory(root))
      throw new CliError(`board root ${root} is not a directory`);
    return root;
  }
  const projectDir = nonEmpty(process.env[CLAUDE_PROJECT_DIR_ENV]);
  const start =
    projectDir !== undefined && isDirectory(projectDir)
      ? resolve(projectDir)
      : process.cwd();
  return (
    findAncestor(start, SIDECANVAS_DIR) ?? findAncestor(start, ".git") ?? start
  );
}

/**
 * A client for the board server of `root`. When none is live and `spawnIfMissing` is set, starts
 * `sidecanvas serve` as a detached process that outlives this one, then waits for it to listen.
 */
export async function connectBoard(
  root: string,
  options: { spawnIfMissing: boolean },
): Promise<BoardClient> {
  const linked = await remoteInfo(root);
  if (linked) return new BoardClient(linked);
  const live = await findLiveServer(root);
  if (live !== null) return new BoardClient(live);
  if (!options.spawnIfMissing) {
    throw new CliError(
      `no board server is running for ${root}. Start one with \`sidecanvas serve\`.`,
    );
  }
  return new BoardClient(await spawnServer(root));
}

/**
 * The CLI script this process runs: `dist/cli/index.js` when installed, `apps/cli/src/index.ts` under
 * tsx. Spawning `process.execPath` with `process.execArgv` keeps tsx's loader in development.
 */
function cliEntry(): string {
  const entry = process.argv[1];
  if (entry === undefined || entry.length === 0) {
    throw new CliError(
      "cannot locate the sidecanvas CLI script to start the board server",
    );
  }
  return resolve(entry);
}

async function spawnServer(root: string): Promise<ServerInfo> {
  const lock = await acquireSpawnLock(root);
  try {
    if (lock.owned) {
      const live = await findLiveServer(root);
      if (live !== null) return live;
      return await launchAndWait(root, lock.logPath);
    }
    return await waitForServer(root, null, null);
  } finally {
    if (lock.owned) await rm(lock.path, { force: true });
  }
}

/**
 * Runs in a short-lived intermediate `node -e` process. It starts the board server detached, with
 * stderr going to a log file, prints `{"pid"}` (or `{"error"}`) and exits. The server's parent is
 * then a dead process, so a client that kills the MCP server's process tree (Claude Code does on
 * Windows, with `taskkill /T`) cannot reach it.
 */
const LAUNCHER_SCRIPT = `
const { spawn } = require("node:child_process");
const { openSync } = require("node:fs");
const { command, args, cwd, log } = JSON.parse(process.argv[1]);
const child = spawn(command, args, {
  cwd,
  detached: true,
  stdio: ["ignore", "ignore", openSync(log, "w")],
  windowsHide: true,
});
child.once("error", (error) => {
  process.stdout.write(JSON.stringify({ error: error.message }));
  process.exitCode = 1;
});
child.once("spawn", () => {
  process.stdout.write(JSON.stringify({ pid: child.pid }));
  child.unref();
});
`;

const launcherReplySchema = z.union([
  z.object({ pid: z.number().int().positive() }),
  z.object({ error: z.string() }),
]);

function parseLauncherReply(
  output: string,
): z.infer<typeof launcherReplySchema> | null {
  try {
    const parsed = launcherReplySchema.safeParse(JSON.parse(output));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/** Starts `sidecanvas serve` through the launcher; resolves to the server's pid. */
function launchDetached(root: string, logPath: string): Promise<number> {
  const job = {
    command: process.execPath,
    args: [...process.execArgv, cliEntry(), "serve", "--root", root],
    cwd: root,
    log: logPath,
  };
  const launcher = spawn(
    process.execPath,
    ["-e", LAUNCHER_SCRIPT, JSON.stringify(job)],
    {
      cwd: root,
      detached: true,
      stdio: ["ignore", "pipe", "ignore"],
      windowsHide: true,
    },
  );
  return new Promise((resolvePid, rejectPid) => {
    let output = "";
    launcher.stdout.setEncoding("utf8");
    launcher.stdout.on("data", (chunk: string) => {
      output += chunk;
    });
    launcher.once("error", (error) =>
      rejectPid(
        new CliError(`could not start the board server: ${error.message}`),
      ),
    );
    launcher.once("close", (code) => {
      const reply = parseLauncherReply(output);
      if (reply !== null && "pid" in reply) {
        resolvePid(reply.pid);
        return;
      }
      const reason =
        reply === null ? `the launcher exited with code ${code}` : reply.error;
      rejectPid(new CliError(`could not start the board server: ${reason}`));
    });
  });
}

async function launchAndWait(
  root: string,
  logPath: string,
): Promise<ServerInfo> {
  const pid = await launchDetached(root, logPath);
  return waitForServer(root, pid, logPath);
}

/** The end of the server's stderr log, for error messages. */
async function logTail(logPath: string): Promise<string> {
  try {
    const text = (await readFile(logPath, "utf8")).trim();
    return text.length > LOG_TAIL_CHARS
      ? `...${text.slice(-LOG_TAIL_CHARS)}`
      : text;
  } catch {
    return "";
  }
}

async function waitForServer(
  root: string,
  pid: number | null,
  logPath: string | null,
): Promise<ServerInfo> {
  const deadline = Date.now() + SPAWN_READY_TIMEOUT_MS;
  while (Date.now() < deadline) {
    const live = await findLiveServer(root);
    if (live !== null) return live;
    if (pid !== null && !isProcessAlive(pid)) {
      const live = await findLiveServer(root);
      if (live !== null) return live;
      const tail = logPath === null ? "" : await logTail(logPath);
      const reason = tail.length > 0 ? `:\n${tail}` : ".";
      throw new CliError(
        `the board server for ${root} exited while starting${reason}\nRun \`sidecanvas serve --root "${root}"\` to see why.`,
      );
    }
    await delay(SPAWN_POLL_MS);
  }
  throw new CliError(
    `the board server for ${root} did not start within ${SPAWN_READY_TIMEOUT_MS / 1000} s. Run \`sidecanvas serve --root "${root}"\` to see why.`,
  );
}

type SpawnLock = { path: string; logPath: string; owned: boolean };

/**
 * One launcher per root at a time: an MCP server and a `watch` monitor often start together, and
 * without this both would spawn a board server. The lock lives in the temp dir, not the repo.
 */
async function acquireSpawnLock(root: string): Promise<SpawnLock> {
  const base = join(
    tmpdir(),
    `sidecanvas-spawn-${createHash("sha256").update(root.toLowerCase()).digest("hex").slice(0, 16)}`,
  );
  const path = `${base}.lock`;
  const logPath = `${base}.log`;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const handle = await open(path, "wx");
      await handle.writeFile(String(process.pid));
      await handle.close();
      return { path, logPath, owned: true };
    } catch (error) {
      if (!isAlreadyExists(error)) throw error;
      const age = await lockAge(path);
      if (age !== null && age < SPAWN_LOCK_STALE_MS)
        return { path, logPath, owned: false };
      await rm(path, { force: true });
    }
  }
  return { path, logPath, owned: false };
}

async function lockAge(path: string): Promise<number | null> {
  try {
    return Date.now() - (await stat(path)).mtimeMs;
  } catch {
    return null;
  }
}

function isAlreadyExists(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "EEXIST";
}

function findAncestor(start: string, marker: string): string | null {
  let dir = start;
  for (;;) {
    if (existsSync(join(dir, marker))) return dir;
    const parent = dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

function nonEmpty(value: string | undefined): string | undefined {
  return value === undefined || value.trim().length === 0 ? undefined : value;
}

export function delay(ms: number): Promise<void> {
  return new Promise((resolveDelay) => setTimeout(resolveDelay, ms));
}
