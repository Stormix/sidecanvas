import type { BoardClient } from "./client";
import { connectBoard } from "./discovery";
import { BoardUnreachableError } from "./errors";

/**
 * A lazily discovered board server that is rediscovered (and restarted if needed) when it stops
 * accepting connections, for long-lived processes such as the MCP server.
 */
export class BoardConnection {
  private pending: Promise<BoardClient> | null = null;

  constructor(
    readonly root: string,
    private readonly spawnIfMissing: boolean,
  ) {}

  client(): Promise<BoardClient> {
    if (this.pending === null) {
      const attempt = connectBoard(this.root, {
        spawnIfMissing: this.spawnIfMissing,
      });
      this.pending = attempt;
      attempt.catch(() => this.forget(attempt));
    }
    return this.pending;
  }

  /**
   * Runs `fn` against the board. A refused connection means the server is gone and the request
   * never ran, so it is retried once against a rediscovered server.
   */
  async run<T>(fn: (client: BoardClient) => Promise<T>): Promise<T> {
    const attempt = this.client();
    const client = await attempt;
    try {
      return await fn(client);
    } catch (error) {
      if (
        client.remote ||
        !(error instanceof BoardUnreachableError && error.reason === "refused")
      )
        throw error;
      this.forget(attempt);
      return fn(await this.client());
    }
  }

  /** Forgets the cached server so the next call discovers it again. */
  reset(): void {
    this.pending = null;
  }

  private forget(attempt: Promise<BoardClient>): void {
    if (this.pending === attempt) this.pending = null;
  }
}
