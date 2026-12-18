import { WebSocket } from "ws";
import {
  API,
  type BatchView,
  waitResponseSchema,
} from "@sidecanvas/shared/api";
import {
  AUTH_SCHEME,
  WAIT_HEARTBEAT_MS,
  WAIT_MAX_TIMEOUT_S,
} from "@sidecanvas/shared/constants";
import { type Command, optionsHelp, parseOptions, ROOT_OPTION } from "../args";
import type { BoardClient } from "../client";
import { connectBoard, delay, resolveRoot } from "../discovery";
import { BoardUnreachableError, CliError, errorMessage } from "../errors";
import { formatWatchLine } from "../format";
import type { RemoteInfo } from "../remote";

const RECONNECT_MIN_MS = 1_000;
const RECONNECT_MAX_MS = 10_000;

export const watchCommand: Command = {
  summary:
    "Print one line per Send, forever (for Claude Code plugin monitors).",
  usage: `Usage: sidecanvas watch [--root <dir>]

Prints one line to stdout for every batch the human sends, starting from now, and keeps running.
Built for Claude Code plugin monitors, which turn each line into a notification. Uses the linked
board's WebSocket or starts a local board if needed. Reconnects after interruptions and sends
status messages to stderr.

Unlike \`sidecanvas wait\`, watch does not mark batches as delivered, so read_marks still returns
them.

${optionsHelp([])}`,
  async run(argv) {
    const values = parseOptions("watch", argv, ROOT_OPTION);
    const root = resolveRoot(values.root);
    let client = await connectBoard(root, { spawnIfMissing: true });
    let cursor = (await client.request(API.status)).cursor;
    process.stderr.write(
      `sidecanvas watch: listening to ${client.browserUrl} after batch ${cursor}\n`,
    );
    if ("url" in client.info) return watchRemote(client.info, cursor);

    for (;;) {
      try {
        const response = await client.wait({
          cursor,
          timeoutS: WAIT_MAX_TIMEOUT_S,
        });
        cursor = response.cursor;
        if (response.status === "batch")
          process.stdout.write(`${formatWatchLine(response.batch)}\n`);
      } catch (error) {
        if (!(error instanceof BoardUnreachableError)) throw error;
        process.stderr.write(
          `sidecanvas watch: ${error.message}; reconnecting\n`,
        );
        client = await reconnect(root);
        process.stderr.write(
          `sidecanvas watch: reconnected to ${client.url}/\n`,
        );
      }
    }
  },
};

async function watchRemote(info: RemoteInfo, cursor: number): Promise<never> {
  let pause = RECONNECT_MIN_MS;
  for (;;) {
    const started = Date.now();
    await subscribe(info, cursor, (batch) => {
      if (batch.batch <= cursor) return;
      process.stdout.write(`${formatWatchLine(batch)}\n`);
      cursor = batch.batch;
      pause = RECONNECT_MIN_MS;
    });
    if (Date.now() - started > WAIT_HEARTBEAT_MS) pause = RECONNECT_MIN_MS;
    process.stderr.write(
      `sidecanvas watch: disconnected, resuming after batch ${cursor} in ${pause / 1000}s\n`,
    );
    await delay(pause);
    pause = Math.min(pause * 2, RECONNECT_MAX_MS);
  }
}

/** Network interruptions resume from the last printed batch. Auth and protocol errors are terminal. */
function subscribe(
  info: RemoteInfo,
  cursor: number,
  onBatch: (batch: BatchView) => void,
) {
  const url = new URL(`${info.url}/agent?cursor=${cursor}`);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  return new Promise<void>((resolve, reject) => {
    const options = {
      headers: { authorization: `${AUTH_SCHEME} ${info.token}` },
      handshakeTimeout: 15_000,
      closeTimeout: 2000,
    };
    const socket = new WebSocket(url, options);
    let awaitingPong = false;
    const heartbeat = setInterval(() => {
      if (awaitingPong) return socket.terminate();
      if (socket.readyState !== WebSocket.OPEN) return;
      awaitingPong = true;
      // Share tldraw's wire format so Cloudflare can answer both while asleep.
      socket.send('{"type":"ping"}');
    }, WAIT_HEARTBEAT_MS);
    socket.on("message", (data) => {
      const message = data.toString();
      if (message === '{"type":"pong"}' || message === "pong") {
        awaitingPong = false;
        return;
      }
      try {
        const response = waitResponseSchema.parse(JSON.parse(message));
        if (response.status === "batch") onBatch(response.batch);
      } catch {
        reject(new CliError("Unexpected notification from the hosted board."));
        socket.terminate();
      }
    });
    socket.on("unexpected-response", (_, response) => {
      response.resume();
      const code = response.statusCode;
      if (code && code < 500 && code !== 429)
        reject(
          new CliError(
            `Board refused the watch connection (HTTP ${code}). Check your link and token.`,
          ),
        );
      socket.terminate();
    });
    socket.on("error", () => socket.terminate());
    socket.on("close", (code) => {
      clearInterval(heartbeat);
      if ([1008, 4001, 4003, 4401, 4403].includes(code)) {
        reject(new CliError("Board access denied. Check your link and token."));
      } else resolve();
    });
  });
}

/** Waits for a board server to come back. Never starts one: the human may have stopped it on purpose. */
async function reconnect(root: string): Promise<BoardClient> {
  let pause = RECONNECT_MIN_MS;
  for (;;) {
    await delay(pause);
    try {
      return await connectBoard(root, { spawnIfMissing: false });
    } catch (error) {
      if (!(error instanceof CliError)) {
        process.stderr.write(`sidecanvas watch: ${errorMessage(error)}\n`);
      }
    }
    pause = Math.min(pause * 2, RECONNECT_MAX_MS);
  }
}
