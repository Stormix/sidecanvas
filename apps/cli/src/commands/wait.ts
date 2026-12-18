import type { WaitResponse } from "@sidecanvas/shared/api";
import { WAIT_MAX_TIMEOUT_S } from "@sidecanvas/shared/constants";
import {
  type Command,
  formatDuration,
  optionsHelp,
  parseDuration,
  parseInteger,
  parseOptions,
  ROOT_OPTION,
} from "../args";
import { BoardConnection } from "../connection";
import { delay, resolveRoot } from "../discovery";
import { BoardUnreachableError } from "../errors";
import { formatBatch } from "../format";

/** Exit code when --max passes without a Send. */
const EXIT_WAIT_TIMEOUT = 3;

const MAX_CONSECUTIVE_FAILURES = 5;
const RETRY_BASE_MS = 1_000;

const OPTIONS = {
  ...ROOT_OPTION,
  cursor: { type: "string" },
  max: { type: "string" },
} as const;

export const waitCommand: Command = {
  summary: "Block until the human presses Send, print that batch, exit.",
  usage: `Usage: sidecanvas wait [--cursor <n>] [--max <duration>] [--root <dir>]

Blocks until the next Send on the board, prints a summary of the batch and what to do next, and
exits 0. Run it in the background (Claude Code: run_in_background) and run it again after each
batch. Uses the linked board if present or starts a local board if needed.

${optionsHelp([
  [
    "--cursor <n>",
    "Wait for the first batch after batch n. Default: resume after the last batch delivered to the agent (by wait, wait_for_marks or read_marks).",
  ],
  [
    "--max <duration>",
    `Give up after this long (90s, 10m, 1h) and exit ${EXIT_WAIT_TIMEOUT}. Default: wait forever.`,
  ],
])}

Exit codes: 0 a batch arrived, ${EXIT_WAIT_TIMEOUT} --max passed with no Send, 1 error.`,
  async run(argv) {
    const values = parseOptions("wait", argv, OPTIONS);
    const explicitCursor =
      values.cursor === undefined
        ? undefined
        : parseInteger(values.cursor, "--cursor", 0, Number.MAX_SAFE_INTEGER);
    const maxMs =
      values.max === undefined ? null : parseDuration(values.max, "--max");
    const connection = new BoardConnection(resolveRoot(values.root), true);
    const deadline =
      maxMs === null ? Number.POSITIVE_INFINITY : Date.now() + maxMs;

    let cursor = explicitCursor;
    let failures = 0;
    for (;;) {
      const remainingMs = deadline - Date.now();
      if (maxMs !== null && remainingMs <= 0) {
        process.stdout.write(
          `sidecanvas: no Send within ${formatDuration(maxMs)}. Run \`${rearmCommand(cursor)}\` again to keep listening.\n`,
        );
        return EXIT_WAIT_TIMEOUT;
      }
      const timeoutS = Math.max(
        1,
        Math.min(WAIT_MAX_TIMEOUT_S, Math.ceil(remainingMs / 1000)),
      );
      let response: WaitResponse;
      try {
        response = await connection.run((client) =>
          client.wait({ cursor, timeoutS }),
        );
        failures = 0;
      } catch (error) {
        if (
          !(error instanceof BoardUnreachableError) ||
          ++failures > MAX_CONSECUTIVE_FAILURES
        ) {
          throw error;
        }
        process.stderr.write(`sidecanvas: ${error.message}; retrying\n`);
        connection.reset();
        await delay(
          Math.min(
            RETRY_BASE_MS * 2 ** (failures - 1),
            Math.max(0, remainingMs),
          ),
        );
        continue;
      }
      if (response.status === "timeout") {
        if (cursor !== undefined) cursor = response.cursor;
        continue;
      }
      const next = explicitCursor === undefined ? undefined : response.cursor;
      const lines = [
        formatBatch(response.batch),
        "",
        `Next: read the marks with the sidecanvas MCP tool read_marks({"batch": ${response.batch.batch}}) (it adds a screenshot), reply on the board (add_card with reply_to, add_image, connect), resolve_marks every mark you handled, then run \`${rearmCommand(next)}\` again to keep listening.`,
      ];
      if (response.pending > 0) {
        lines.push(
          `${response.pending} more batch(es) are already waiting; the next wait returns at once.`,
        );
      }
      process.stdout.write(`${lines.join("\n")}\n`);
      return 0;
    }
  },
};

function rearmCommand(cursor: number | undefined): string {
  return cursor === undefined
    ? "sidecanvas wait"
    : `sidecanvas wait --cursor ${cursor}`;
}
