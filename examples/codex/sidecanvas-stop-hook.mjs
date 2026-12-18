// Codex Stop hook: when the agent finishes a turn, wait for the human's next Send on the
// sidecanvas board and hand the batch back to Codex as a continuation prompt.
// Install: copy to .codex/hooks/ and register it in .codex/hooks.json (see docs/agents.md).
import { readFile } from "node:fs/promises";
import { join } from "node:path";

const WAIT_SECONDS = 570;
const REQUEST_LIMIT_MS = (WAIT_SECONDS + 15) * 1000;

function allowStop() {
  process.stdout.write("{}\n");
}

async function readServerInfo() {
  const root = process.env.SIDECANVAS_ROOT ?? process.cwd();
  const raw = await readFile(join(root, ".sidecanvas", "server.json"), "utf8");
  const info = JSON.parse(raw);
  if (!Number.isInteger(info.port) || typeof info.token !== "string") {
    throw new Error("server.json is missing port or token");
  }
  return { port: info.port, token: info.token };
}

async function waitForBatch({ port, token }) {
  const response = await fetch(
    `http://127.0.0.1:${port}/api/wait?timeout_s=${WAIT_SECONDS}`,
    {
      headers: { authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(REQUEST_LIMIT_MS),
    },
  );
  const body = JSON.parse(await response.text());
  if (!response.ok)
    throw new Error(body.error?.message ?? `HTTP ${response.status}`);
  return body;
}

function describe(result) {
  const { batch } = result.batch;
  const marks = result.batch.marks.length;
  const removed = result.batch.removed.length;
  const parts = [`${marks} new mark${marks === 1 ? "" : "s"}`];
  if (removed > 0)
    parts.push(`${removed} deleted shape${removed === 1 ? "" : "s"}`);
  return [
    `The human pressed Send on the sidecanvas board: batch ${batch} has ${parts.join(" and ")}.`,
    `Call read_marks({batch: ${batch}}). Then for each mark: set_status({focus: <mark id>, text: <short step>}), answer it on the board and resolve it with resolve_marks. Finish with set_status({}), then end your turn.`,
  ].join(" ");
}

try {
  const result = await waitForBatch(await readServerInfo());
  if (result.status === "batch") {
    process.stdout.write(
      `${JSON.stringify({ decision: "block", reason: describe(result) })}\n`,
    );
  } else {
    allowStop();
  }
} catch (error) {
  process.stderr.write(
    `sidecanvas stop hook: ${error instanceof Error ? error.message : error}\n`,
  );
  allowStop();
}
