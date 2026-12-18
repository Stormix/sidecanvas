import type * as z from "zod";
import {
  type ApiError,
  apiError,
  ERROR_STATUS,
  type ErrorCode,
} from "@sidecanvas/shared/api";
import { MAX_ASSET_BYTES } from "@sidecanvas/shared/constants";

/** A failure that maps to one `{error}` response. Thrown anywhere below a route handler. */
export class HttpError extends Error {
  override readonly name = "HttpError";
  constructor(
    readonly code: ErrorCode,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
  }

  get status(): number {
    return ERROR_STATUS[this.code];
  }

  toBody(): ApiError {
    return apiError(this.code, this.message, this.details);
  }
}

export function badRequestFromZod(error: z.ZodError): HttpError {
  const issues = error.issues.map((issue) => ({
    path: issue.path.map(String).join("."),
    message: issue.message,
  }));
  const first = issues[0];
  const summary = first
    ? `${first.path || "request"}: ${first.message}`
    : "invalid request";
  return new HttpError("bad_request", summary, { issues });
}

export function notFoundIds(ids: readonly string[]): HttpError {
  return new HttpError("not_found", `unknown shape ids: ${ids.join(", ")}`, {
    ids,
  });
}

export function imageTooLarge(): HttpError {
  return new HttpError(
    "payload_too_large",
    `images are limited to ${MAX_ASSET_BYTES} bytes`,
  );
}
