import type { IncomingMessage, ServerResponse } from "node:http";
import type * as z from "zod";
import { badRequestFromZod, HttpError } from "./errors";

const JSON_HEADERS = {
  "content-type": "application/json; charset=utf-8",
  "cache-control": "no-store",
  "x-content-type-options": "nosniff",
} as const;

export function sendJson(
  res: ServerResponse,
  status: number,
  body: unknown,
): void {
  const text = JSON.stringify(body);
  res.writeHead(status, {
    ...JSON_HEADERS,
    "content-length": Buffer.byteLength(text),
  });
  res.end(text);
}

export function sendError(
  res: ServerResponse,
  error: HttpError,
  headers?: Record<string, string>,
): void {
  if (res.headersSent) {
    res.destroy();
    return;
  }
  if (headers) {
    for (const [name, value] of Object.entries(headers))
      res.setHeader(name, value);
  }
  sendJson(res, error.status, error.toBody());
}

/** Starts a streamed JSON response: status and headers go out now, the body later. */
export function startJsonStream(res: ServerResponse): void {
  res.writeHead(200, JSON_HEADERS);
  res.flushHeaders();
}

/** Reads the whole request body, failing with payload_too_large past `limit` bytes. */
export async function readBody(
  req: IncomingMessage,
  limit: number,
): Promise<Buffer<ArrayBuffer>> {
  const declared = Number(req.headers["content-length"]);
  if (Number.isFinite(declared) && declared > limit) {
    req.resume();
    throw tooLarge(limit);
  }
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
    size += buffer.length;
    if (size > limit) {
      req.resume();
      throw tooLarge(limit);
    }
    chunks.push(buffer);
  }
  return Buffer.concat(chunks, size);
}

function tooLarge(limit: number): HttpError {
  return new HttpError(
    "payload_too_large",
    `request body exceeds ${limit} bytes`,
  );
}

export async function readJsonBody(
  req: IncomingMessage,
  limit: number,
): Promise<unknown> {
  const type = req.headers["content-type"] ?? "";
  if (!/^application\/json\b/i.test(type)) {
    req.resume();
    throw new HttpError(
      "unsupported_media_type",
      "expected Content-Type: application/json",
    );
  }
  const body = await readBody(req, limit);
  try {
    return JSON.parse(body.toString("utf8"));
  } catch {
    throw new HttpError("bad_request", "request body is not valid JSON");
  }
}

export function parseWith<S extends z.ZodType>(
  schema: S,
  value: unknown,
): z.output<S> {
  const result = schema.safeParse(value);
  if (!result.success) throw badRequestFromZod(result.error);
  return result.data;
}
