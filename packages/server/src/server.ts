import { mkdir, writeFile } from "node:fs/promises";
import {
  createServer,
  type IncomingMessage,
  type Server,
  STATUS_CODES,
} from "node:http";
import { basename, join, resolve } from "node:path";
import type { Duplex } from "node:stream";
import type { TLSyncLog } from "@tldraw/sync-core";
import { WebSocketServer } from "ws";
import packageJson from "../../../package.json" with { type: "json" };
import type { ServerInfo } from "@sidecanvas/shared/api";
import {
  ASSETS_DIR,
  BOARD_FILE,
  DEFAULT_PORT,
  ENV,
  HOST,
  MAX_JSON_BODY_BYTES,
  PORT_SCAN_COUNT,
  SERVER_INFO_FILE,
  SIDECANVAS_DIR,
  SYNC_PATH,
} from "@sidecanvas/shared/constants";
import { errorMessage } from "@sidecanvas/shared/text";
import { Activity } from "./activity";
import { AssetStore, realpathNative } from "./assets";
import { Board } from "./board";
import {
  acquireBoardLock,
  type BoardLock,
  LOCK_FILE,
  removeServerInfo,
  removeServerInfoSync,
  writeServerInfo,
} from "./discovery";
import { BoardEditor } from "./edits";
import { MarkQueue } from "./mark-queue";
import { loadRoomSnapshot, SnapshotSaver } from "./persistence";
import { type App, createRequestHandler } from "./routes";
import { ScreenshotBridge } from "./screenshots";
import {
  type Gate,
  hasValidToken,
  isAllowedHost,
  newSecret,
  originVerdict,
} from "./security";
import { defaultWebDir, WebFiles } from "./static";

export type StartServerOptions = {
  /** The board root (the repo). `.sidecanvas/` lives here. */
  root: string;
  /** Listen on exactly this port; fails if taken. Default: SIDECANVAS_PORT, else the scan. */
  port?: number;
  /** The built web UI. Default: the package's `dist/web`. */
  webDir?: string;
  /** Default: SIDECANVAS_TLDRAW_LICENSE_KEY, else none (tldraw's default terms). */
  tldrawLicenseKey?: string | null;
  /** A browser origin to trust besides the server's own. Default: SIDECANVAS_DEV_ORIGIN. */
  devOrigin?: string | null;
  /** Directories besides the root that `add_image({path})` may read. */
  allowedDirs?: readonly string[];
  /** Close cleanly and exit on SIGINT, SIGTERM, SIGHUP and SIGBREAK. Default true. */
  handleSignals?: boolean;
  /** Default: console.warn / console.error (stderr). */
  log?: TLSyncLog;
};

export type RunningServer = {
  url: string;
  port: number;
  token: string;
  /** Ends open waits, closes sockets, saves the board and removes server.json. Idempotent. */
  close(): Promise<void>;
};

/** Ids up to this length cover tldraw's nanoid session ids with plenty of room. */
const MAX_SESSION_ID_LENGTH = 128;
const EXIT_SIGNALS = ["SIGINT", "SIGTERM", "SIGHUP", "SIGBREAK"] as const;
const GITIGNORE_CONTENT = `${SERVER_INFO_FILE}\n${LOCK_FILE}\n*.tmp\ngenerated/\n`;

function envPort(): number | undefined {
  const raw = process.env[ENV.port];
  if (raw === undefined || raw === "") return undefined;
  const port = Number(raw);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`${ENV.port}=${raw} is not a valid port`);
  }
  return port;
}

function emptyToNull(value: string | null | undefined): string | null {
  return value ? value : null;
}

function listen(server: Server, port: number): Promise<number> {
  return new Promise((resolveListen, rejectListen) => {
    const onError = (error: Error) => {
      server.off("listening", onListening);
      rejectListen(error);
    };
    const onListening = () => {
      server.off("error", onError);
      const address = server.address();
      if (address !== null && typeof address === "object")
        resolveListen(address.port);
      else rejectListen(new Error("the server is not listening on a TCP port"));
    };
    server.once("error", onError);
    server.once("listening", onListening);
    server.listen(port, HOST);
  });
}

function isPortUnavailable(error: unknown): boolean {
  return (
    error instanceof Error &&
    "code" in error &&
    (error.code === "EADDRINUSE" || error.code === "EACCES")
  );
}

/**
 * The fixed port when one is given (failing if taken); otherwise DEFAULT_PORT and the next
 * PORT_SCAN_COUNT - 1 ports, then one the OS picks. The chosen port is published in server.json,
 * so clients never assume it.
 */
async function listenOnFreePort(
  server: Server,
  fixed: number | undefined,
): Promise<number> {
  if (fixed !== undefined) return listen(server, fixed);
  for (let offset = 0; offset < PORT_SCAN_COUNT; offset++) {
    try {
      return await listen(server, DEFAULT_PORT + offset);
    } catch (error) {
      if (!isPortUnavailable(error)) throw error;
    }
  }
  return listen(server, 0);
}

function rejectUpgrade(socket: Duplex, status: number, message: string): void {
  const body = `${message}\n`;
  socket.end(
    `HTTP/1.1 ${status} ${STATUS_CODES[status] ?? ""}\r\nConnection: close\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`,
  );
}

async function ensureBoardDir(
  root: string,
): Promise<{ dir: string; assetsDir: string }> {
  const dir = join(root, SIDECANVAS_DIR);
  const assetsDir = join(dir, ASSETS_DIR);
  await mkdir(assetsDir, { recursive: true });
  try {
    await writeFile(join(dir, ".gitignore"), GITIGNORE_CONTENT, { flag: "wx" });
  } catch (error) {
    if (!(error instanceof Error && "code" in error && error.code === "EEXIST"))
      throw error;
  }
  return { dir, assetsDir };
}

/**
 * Starts the board server for `root`: the sync room at /sync, the HTTP API, board images and the
 * web UI, on 127.0.0.1 only. Refuses to start when another live server already owns the board.
 */
export async function startServer(
  options: StartServerOptions,
): Promise<RunningServer> {
  const root = resolve(options.root);
  const paths = await ensureBoardDir(root);
  const lock = await acquireBoardLock(root);
  try {
    return await startLocked(root, paths, lock, options);
  } catch (error) {
    await lock.release();
    throw error;
  }
}

async function startLocked(
  root: string,
  { dir, assetsDir }: { dir: string; assetsDir: string },
  lock: BoardLock,
  options: StartServerOptions,
): Promise<RunningServer> {
  const log: TLSyncLog = options.log ?? {
    warn: console.warn,
    error: console.error,
  };
  const logError = (message: string, error: unknown) =>
    log.error?.(`[sidecanvas] ${message}: ${errorMessage(error)}`);

  const boardFile = join(dir, BOARD_FILE);
  const snapshot = await loadRoomSnapshot(boardFile);
  const readableDirs = await Promise.all(
    [root, ...(options.allowedDirs ?? [])].map((d) =>
      realpathNative(resolve(root, d)),
    ),
  );
  const webDir = options.webDir ?? (await defaultWebDir());
  const fixedPort = options.port ?? envPort();

  const board = new Board({
    snapshot,
    log,
    onStorageChange: () => {
      saver.schedule();
      activity.scheduleRefresh();
    },
  });
  const saver = new SnapshotSaver(
    boardFile,
    () => board.storage.getSnapshot(),
    (error) => logError(`could not save ${boardFile}`, error),
  );
  const activity = new Activity(board);
  const queue = new MarkQueue(board, activity);
  const assets = new AssetStore(assetsDir, readableDirs, root);
  const screenshots = new ScreenshotBridge(board);
  const editor = new BoardEditor(board, assets);
  const gate: Gate = {
    port: 0,
    token: newSecret(),
    sessionSecret: newSecret(),
    devOrigin:
      emptyToNull(
        options.devOrigin === undefined
          ? process.env[ENV.devOrigin]
          : options.devOrigin,
      )
        ?.toLowerCase()
        .replace(/\/+$/, "") ?? null,
  };
  const startedAt = new Date().toISOString();
  const version = packageJson.version;
  const app: App = {
    pid: process.pid,
    fallbackName: basename(root),
    gate,
    root,
    version,
    startedAt,
    tldrawLicenseKey: emptyToNull(
      options.tldrawLicenseKey === undefined
        ? process.env[ENV.licenseKey]
        : options.tldrawLicenseKey,
    ),
    board,
    queue,
    activity,
    editor,
    assets,
    screenshots,
    web: new WebFiles(webDir),
    log: logError,
  };

  const server = createServer(createRequestHandler(app));
  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: MAX_JSON_BODY_BYTES,
  });
  server.on("upgrade", (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    socket.on("error", () => socket.destroy());
    if (!isAllowedHost(req.headers, gate.port)) {
      rejectUpgrade(socket, 403, "Host not allowed");
      return;
    }
    const url = new URL(req.url ?? "/", `http://${HOST}:${gate.port}`);
    if (url.pathname !== SYNC_PATH) {
      rejectUpgrade(socket, 404, "no WebSocket endpoint here");
      return;
    }
    const origin = originVerdict(req.headers, gate);
    if (origin === "foreign") {
      rejectUpgrade(socket, 403, "Origin not allowed");
      return;
    }
    if (origin === "absent" && !hasValidToken(req.headers, gate)) {
      rejectUpgrade(
        socket,
        401,
        "a client without Origin must send the bearer token",
      );
      return;
    }
    const sessionId = url.searchParams.get("sessionId");
    if (!sessionId || sessionId.length > MAX_SESSION_ID_LENGTH) {
      rejectUpgrade(socket, 400, "missing sessionId");
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      board.room.handleSocketConnect({ sessionId, socket: ws });
    });
  });

  const handleSignals = options.handleSignals ?? true;
  const onExit = () => {
    try {
      saver.flushSync();
    } catch (error) {
      logError(`could not save ${boardFile} on exit`, error);
    }
    try {
      removeServerInfoSync(root, gate.token);
      lock.releaseSync();
    } catch (error) {
      logError("could not remove server.json on exit", error);
    }
  };
  const onSignal = () => {
    void close().finally(() => process.exit(0));
  };
  let closing: Promise<void> | null = null;
  const close = (): Promise<void> => {
    closing ??= (async () => {
      process.off("exit", onExit);
      if (handleSignals)
        for (const signal of EXIT_SIGNALS) process.off(signal, onSignal);
      queue.close();
      activity.close();
      screenshots.close();
      for (const client of wss.clients) client.terminate();
      wss.close();
      board.close();
      if (server.listening) {
        await new Promise<void>((resolveClose) => {
          server.close(() => resolveClose());
          server.closeAllConnections();
        });
      }
      await saver.flush();
      await removeServerInfo(root, gate.token);
      await lock.release();
    })();
    return closing;
  };
  process.on("exit", onExit);
  if (handleSignals)
    for (const signal of EXIT_SIGNALS) process.on(signal, onSignal);

  try {
    gate.port = await listenOnFreePort(server, fixedPort);
    const info: ServerInfo = {
      port: gate.port,
      pid: process.pid,
      token: gate.token,
      version,
      root,
      startedAt,
    };
    await writeServerInfo(root, info);
  } catch (error) {
    await close();
    throw error;
  }
  return {
    url: `http://${HOST}:${gate.port}`,
    port: gate.port,
    token: gate.token,
    close,
  };
}
