import { Buffer } from "node:buffer";
import { HttpError } from "@sidecanvas/server/errors";

export function json(data: unknown, status = 200) {
  return Response.json(data, {
    status,
    headers: {
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
    },
  });
}

export function failure(error: unknown) {
  if (error instanceof HttpError) return json(error.toBody(), error.status);
  console.error({
    event: "request_failed",
    error: error instanceof Error ? error.message : "Unknown error",
  });
  return json(
    new HttpError(
      "internal",
      "The board could not process this request.",
    ).toBody(),
    500,
  );
}

export function deny(): never {
  throw new HttpError(
    "forbidden",
    "This account or token does not have access.",
  );
}
export function missing(): never {
  throw new HttpError("not_found", "Board or route not found.");
}
export function signIn(): never {
  throw new HttpError("unauthorized", "Sign in or supply a valid board token.");
}

export async function bytes(request: Request, limit: number) {
  const tooLarge = () =>
    new HttpError("payload_too_large", `Request exceeds ${limit} bytes.`);
  if (Number(request.headers.get("content-length")) > limit) throw tooLarge();
  const reader = request.body?.getReader();
  if (!reader) return Buffer.alloc(0);
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel();
      throw tooLarge();
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks, size);
}

export async function body(request: Request, limit = 4096): Promise<unknown> {
  if (!/^application\/json\b/i.test(request.headers.get("content-type") ?? ""))
    throw new HttpError("unsupported_media_type", "Expected application/json.");
  const input = await bytes(request, limit);
  try {
    return JSON.parse(input.toString("utf8"));
  } catch {
    throw new HttpError("bad_request", "Invalid JSON.");
  }
}
