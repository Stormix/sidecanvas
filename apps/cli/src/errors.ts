import type { ErrorCode } from "@sidecanvas/shared/api";
import { errorMessage as sharedErrorMessage } from "@sidecanvas/shared/text";

/** A failure the user can act on. The CLI prints the message alone and exits 1. */
export class CliError extends Error {
  override readonly name = "CliError";
}

/** The board server answered with an `{error}` body. */
export class BoardApiError extends Error {
  override readonly name = "BoardApiError";
  constructor(
    readonly code: ErrorCode,
    message: string,
    readonly status: number,
    readonly details: unknown,
  ) {
    super(message);
  }
}

/**
 * No usable answer from the board server.
 * - refused: the connection was never accepted, so the request did not run.
 * - broken: the connection dropped mid-request (for example the server restarted).
 * - timeout: the server accepted the request but did not answer in time.
 */
export class BoardUnreachableError extends Error {
  override readonly name = "BoardUnreachableError";
  constructor(
    message: string,
    readonly reason: "refused" | "broken" | "timeout",
  ) {
    super(message);
  }
}

export function errorMessage(error: unknown): string {
  return error instanceof BoardApiError
    ? `${error.code}: ${error.message}`
    : sharedErrorMessage(error);
}
