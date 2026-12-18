import { randomUUID } from "node:crypto";
import type {
  ParsedBody,
  ScreenshotResponse,
  ScreenshotTabRequest,
} from "@sidecanvas/shared/api";
import { SCREENSHOT_TIMEOUT_MS } from "@sidecanvas/shared/constants";
import type { Board } from "./board";
import { HttpError } from "./errors";

type Pending = {
  resolve: (response: ScreenshotResponse) => void;
  reject: (error: HttpError) => void;
};

/** Asks a connected board tab to render a PNG and waits for it to post the result back. */
export class ScreenshotBridge {
  private readonly pending = new Map<string, Pending>();

  constructor(private readonly board: Board) {}

  request(
    body: ParsedBody<"screenshot">,
    signal: AbortSignal,
  ): Promise<ScreenshotResponse> {
    const sessionId = this.board.connectedSessionIds()[0];
    if (!sessionId) {
      return Promise.reject(
        new HttpError(
          "no_tab",
          "No board tab is open, so there is nothing to render a screenshot. Open the board in a browser and try again; the structured board data is still available.",
        ),
      );
    }
    const requestId = randomUUID();
    const message: ScreenshotTabRequest = {
      type: "sidecanvas/screenshot",
      requestId,
      ids: body.ids ?? null,
      bounds: body.bounds ?? null,
      padding: body.padding,
      maxEdge: body.maxEdge,
      background: body.background,
    };
    return new Promise<ScreenshotResponse>((resolve, reject) => {
      const settle = () => {
        clearTimeout(timer);
        this.pending.delete(requestId);
        signal.removeEventListener("abort", onAbort);
      };
      const onAbort = () => {
        settle();
        reject(
          new HttpError("internal", "the screenshot request was cancelled"),
        );
      };
      const timer = setTimeout(() => {
        settle();
        reject(
          new HttpError(
            "tab_timeout",
            `The board tab did not answer within ${SCREENSHOT_TIMEOUT_MS / 1000} s. It may be in the background or still loading.`,
          ),
        );
      }, SCREENSHOT_TIMEOUT_MS);
      this.pending.set(requestId, {
        resolve: (response) => {
          settle();
          resolve(response);
        },
        reject: (error) => {
          settle();
          reject(error);
        },
      });
      signal.addEventListener("abort", onAbort, { once: true });
      this.board.room.sendCustomMessage(sessionId, message);
    });
  }

  /** POST /api/screenshot-result from the tab. */
  complete(body: ParsedBody<"screenshotResult">): void {
    const pending = this.pending.get(body.requestId);
    if (!pending) {
      throw new HttpError(
        "not_found",
        `no pending screenshot request ${body.requestId}`,
      );
    }
    if (body.ok) {
      pending.resolve({
        mimeType: "image/png",
        data: body.data,
        width: body.width,
        height: body.height,
        bounds: body.bounds,
      });
    } else {
      pending.reject(
        new HttpError(
          "internal",
          `The board tab could not render the screenshot: ${body.error}`,
        ),
      );
    }
  }

  close(): void {
    for (const pending of this.pending.values()) {
      pending.reject(
        new HttpError("internal", "the board server is shutting down"),
      );
    }
  }
}
