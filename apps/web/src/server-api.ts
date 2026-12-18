import type * as z from "zod";
import {
  API,
  type AssetsResponse,
  apiErrorSchema,
  buildQuery,
  type HttpMethod,
  type SessionResponse,
} from "@sidecanvas/shared/api";
import { boardBase } from "./hosted";

type Route<S extends z.ZodType> = {
  method: HttpMethod;
  path: string;
  response: S;
  /** Session routes fetch the session again and retry once after a 401: the server restarted. */
  auth?: "none" | "session";
  /** Site routes sit at the origin root instead of under the board's base path. */
  site?: boolean;
};

type RequestOptions = {
  query?: string;
  json?: unknown;
  file?: Blob;
  signal?: AbortSignal;
};

let pendingSession: Promise<SessionResponse> | null = null;

/**
 * GET /api/session. Also (re)sets the session cookie that authorizes every other call, so it runs
 * before the first sync connection and again whenever the server answers 401 (it was restarted).
 * Concurrent callers share one request.
 */
export function fetchSession(): Promise<SessionResponse> {
  pendingSession ??= request(API.session).finally(() => {
    pendingSession = null;
  });
  return pendingSession;
}

export function uploadAsset(
  file: File,
  signal?: AbortSignal,
): Promise<AssetsResponse> {
  const name = file.name.slice(0, 200);
  return request(API.uploadAsset, {
    query: buildQuery({ name: name.length > 0 ? name : undefined }),
    file,
    signal,
  });
}

/** Calls `route` and returns its response checked against the route's schema. */
export async function request<S extends z.ZodType>(
  route: Route<S>,
  options: RequestOptions = {},
): Promise<z.output<S>> {
  let response = await send(route, options);
  if (response.status === 401 && route.auth === "session") {
    await fetchSession();
    response = await send(route, options);
  }

  const payload = await response.json().catch((error) => {
    if (error instanceof SyntaxError) return null;
    throw error;
  });
  if (!response.ok) {
    const error = apiErrorSchema.safeParse(payload);
    throw new Error(
      error.success
        ? error.data.error.message
        : `${route.method} ${route.path} failed (${response.status})`,
    );
  }

  const parsed = route.response.safeParse(payload);
  if (!parsed.success) {
    throw new Error(`Unexpected response from ${route.path}`);
  }
  return parsed.data;
}

function send(
  route: Route<z.ZodType>,
  options: RequestOptions,
): Promise<Response> {
  const headers = new Headers({ Accept: "application/json" });
  let body: BodyInit | undefined;
  if (options.json !== undefined) {
    headers.set("Content-Type", "application/json");
    body = JSON.stringify(options.json);
  } else if (options.file) {
    headers.set("Content-Type", options.file.type);
    body = options.file;
  }
  const base = route.site ? "" : boardBase;
  return fetch(`${base}${route.path}${options.query ?? ""}`, {
    method: route.method,
    headers,
    body,
    credentials: "same-origin",
    signal: options.signal,
  });
}
