import * as z from "zod";
import { AssetStore, realpathNative } from "@sidecanvas/server/assets";
import { sniffImage } from "@sidecanvas/server/image-info";
import {
  API,
  type ApiBody,
  apiErrorSchema,
  buildQuery,
  type HttpMethod,
  type ServerInfo,
} from "@sidecanvas/shared/api";
import {
  AUTH_SCHEME,
  HOST,
  MAX_ASSET_BYTES,
  SCREENSHOT_TIMEOUT_MS,
  WAIT_DEFAULT_TIMEOUT_S,
} from "@sidecanvas/shared/constants";
import {
  BoardApiError,
  BoardUnreachableError,
  CliError,
  errorMessage,
} from "./errors";
import type { RemoteInfo } from "./remote";

type JsonRoute<S extends z.ZodType = z.ZodType> = {
  method: HttpMethod;
  path: string;
  query: z.ZodType | null;
  body: z.ZodType | null;
  response: S;
};
type SendOptions = {
  query?: Readonly<Record<string, string | number | undefined>>;
  body?: unknown;
  signal?: AbortSignal;
  timeoutMs?: number;
};
type RequestOptions<R extends JsonRoute> = {
  query?: R["query"] extends z.ZodType
    ? Partial<Record<keyof z.input<R["query"]>, string | number>>
    : never;
  signal?: AbortSignal;
  timeoutMs?: number;
} & (R["body"] extends z.ZodType
  ? { body: z.input<R["body"]> }
  : { body?: never });

const DEFAULT_TIMEOUT_MS = 30_000;
/** Remote image downloads and large uploads happen on the server inside the request. */
const IMAGE_TIMEOUT_MS = 120_000;
const SCREENSHOT_CLIENT_TIMEOUT_MS = SCREENSHOT_TIMEOUT_MS + 10_000;
/** Extra time a long-poll may run past its own timeout_s before the client gives up on it. */
const WAIT_SLACK_MS = 30_000;

export function boardUrl(port: number): string {
  return `http://${HOST}:${port}`;
}

/** Typed HTTP client for one running board server. Every response is validated against api.ts. */
export class BoardClient {
  readonly url: string;

  constructor(readonly info: ServerInfo | RemoteInfo) {
    this.url = "url" in info ? info.url : boardUrl(info.port);
  }

  get remote() {
    return "url" in this.info;
  }

  get browserUrl() {
    return this.remote ? this.url : `${this.url}/`;
  }

  request<R extends JsonRoute>(
    route: R,
    ...[options]: R["body"] extends z.ZodType
      ? [RequestOptions<R>]
      : [RequestOptions<R>?]
  ): Promise<z.output<R["response"]>> {
    return sendRequest<R["response"]>(
      this.url,
      this.info.token,
      route,
      options ?? {},
    );
  }

  /** Long-poll. Without `cursor` the server resumes from `delivered` and moves it. */
  wait(params: { cursor?: number; timeoutS: number }, signal?: AbortSignal) {
    const timeoutS = this.remote
      ? Math.min(params.timeoutS, WAIT_DEFAULT_TIMEOUT_S)
      : params.timeoutS;
    return this.request(API.wait, {
      query: { cursor: params.cursor, timeout_s: timeoutS },
      signal,
      timeoutMs: timeoutS * 1000 + WAIT_SLACK_MS,
    });
  }

  screenshot(body: ApiBody<"screenshot">, signal?: AbortSignal) {
    return this.request(API.screenshot, {
      body,
      signal,
      timeoutMs: SCREENSHOT_CLIENT_TIMEOUT_MS,
    });
  }

  async images(body: ApiBody<"images">, signal?: AbortSignal) {
    if (this.remote && (body.path || body.url)) {
      const { path, url, ...rest } = body;
      const root = this.info.root;
      const assets = new AssetStore(root, [await realpathNative(root)], root);
      const source = path
        ? await assets.readPath(path)
        : await assets.fetchUrl(z.url({ protocol: /^https?$/ }).parse(url));
      if (source.bytes.length > MAX_ASSET_BYTES || !sniffImage(source.bytes)) {
        throw new CliError(
          "Expected a PNG, JPEG, GIF or WebP image up to 25 MB.",
        );
      }
      body = {
        ...rest,
        name: rest.name ?? source.name.slice(0, 200),
        data: source.bytes.toString("base64"),
      };
    }
    return this.request(API.images, {
      body,
      signal,
      timeoutMs: IMAGE_TIMEOUT_MS,
    });
  }
}

async function sendRequest<S extends z.ZodType>(
  baseUrl: string,
  token: string,
  route: JsonRoute<S>,
  { timeoutMs = DEFAULT_TIMEOUT_MS, ...options }: SendOptions,
): Promise<z.output<S>> {
  const headers = new Headers({
    accept: "application/json",
    authorization: `${AUTH_SCHEME} ${token}`,
  });
  if (options.body !== undefined)
    headers.set("content-type", "application/json");
  const timeout = AbortSignal.timeout(timeoutMs);
  const signal = options.signal
    ? AbortSignal.any([options.signal, timeout])
    : timeout;
  const url = `${baseUrl}${route.path}${buildQuery(options.query ?? {})}`;

  let response: Response;
  let text: string;
  try {
    response = await fetch(url, {
      method: route.method,
      redirect: "error",
      headers,
      body:
        options.body === undefined ? undefined : JSON.stringify(options.body),
      signal,
    });
    // Long-polls send whitespace heartbeats before the JSON, so read text and parse it ourselves.
    text = await response.text();
  } catch (error) {
    if (options.signal?.aborted) throw options.signal.reason;
    if (timeout.aborted) {
      throw new BoardUnreachableError(
        `${route.method} ${route.path} got no answer within ${Math.round(timeoutMs / 1000)} s`,
        "timeout",
      );
    }
    throw new BoardUnreachableError(
      `cannot reach the board server at ${baseUrl}: ${describeFetchError(error)}`,
      isConnectionRefused(error) ? "refused" : "broken",
    );
  }

  const json = parseJson(text);
  if (!response.ok) {
    const parsed = apiErrorSchema.safeParse(json);
    if (parsed.success) {
      const { code, message, details } = parsed.data.error;
      throw new BoardApiError(code, message, response.status, details);
    }
    throw new BoardApiError(
      "internal",
      `${route.method} ${route.path} failed with HTTP ${response.status}`,
      response.status,
      undefined,
    );
  }
  const parsed = z.safeParse(route.response, json);
  if (!parsed.success) {
    throw new BoardApiError(
      "internal",
      `${route.method} ${route.path} returned an unexpected body (is the board server a different sidecanvas version?)`,
      response.status,
      parsed.error.issues.map((issue) => ({
        path: issue.path.join("."),
        message: issue.message,
      })),
    );
  }
  return parsed.data;
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function errorCode(error: unknown): string | undefined {
  if (!(error instanceof Error)) return undefined;
  const cause: unknown = error.cause;
  if (typeof cause === "object" && cause !== null && "code" in cause) {
    const { code } = cause;
    if (typeof code === "string") return code;
  }
  return undefined;
}

function isConnectionRefused(error: unknown): boolean {
  return errorCode(error) === "ECONNREFUSED";
}

function describeFetchError(error: unknown): string {
  const code = errorCode(error);
  if (code !== undefined) return code;
  return errorMessage(error);
}
