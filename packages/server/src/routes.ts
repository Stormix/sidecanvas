import type { IncomingMessage, ServerResponse } from "node:http";
import { API, type HttpMethod } from "@sidecanvas/shared/api";
import {
  API_PREFIX,
  ASSET_FILE_PATTERN,
  ASSETS_URL_PREFIX,
  HOST,
  MAX_ASSET_BYTES,
  MAX_JSON_BODY_BYTES,
  SYNC_PATH,
  WAIT_HEARTBEAT_MS,
} from "@sidecanvas/shared/constants";
import { errorMessage } from "@sidecanvas/shared/text";
import type { AssetStore } from "./assets";
import { type BoardApp, handlers, JSON_ROUTES } from "./board-api";
import { isRepoFilesPath, serveRepoFiles } from "./embed-files";
import { HttpError } from "./errors";
import {
  parseWith,
  readBody,
  readJsonBody,
  sendError,
  sendJson,
  startJsonStream,
} from "./http";
import {
  type Gate,
  hasValidToken,
  isAllowedHost,
  isAuthorized,
  isCrossSiteFetch,
  originVerdict,
  sessionCookieHeader,
} from "./security";
import type { WebFiles } from "./static";

export type App = BoardApp & {
  gate: Gate;
  assets: AssetStore;
  web: WebFiles;
  log: (message: string, error: unknown) => void;
};

type Request = { req: IncomingMessage; res: ServerResponse; url: URL };

class MethodNotAllowed extends HttpError {
  constructor(readonly allow: readonly HttpMethod[]) {
    super("method_not_allowed", `use ${allow.join(" or ")}`);
  }
}

function query(request: Request): Record<string, string> {
  return Object.fromEntries(request.url.searchParams);
}

function setSessionCookie(app: App, res: ServerResponse): void {
  res.setHeader(
    "set-cookie",
    sessionCookieHeader(app.gate.port, app.gate.sessionSecret),
  );
}

function requireAccess(
  app: App,
  req: IncomingMessage,
  auth: "none" | "session",
): void {
  if (isCrossSiteFetch(req.headers)) {
    throw new HttpError("forbidden", "cross-site requests are not accepted");
  }
  if (hasValidToken(req.headers, app.gate)) app.activity.seen();
  if (auth === "none") return;
  if (!isAuthorized(req.headers, app.gate)) {
    throw new HttpError(
      "unauthorized",
      "missing or invalid token: send Authorization: Bearer <token from .sidecanvas/server.json>",
    );
  }
}

async function handleApi(app: App, request: Request): Promise<void> {
  const { req, res, url } = request;
  const method = req.method ?? "GET";
  if (url.pathname === API.wait.path) {
    if (method !== API.wait.method)
      throw new MethodNotAllowed([API.wait.method]);
    requireAccess(app, req, API.wait.auth);
    const params = parseWith(API.wait.query, query(request));
    startJsonStream(res);
    const heartbeat = setInterval(() => {
      if (!res.destroyed) res.write(" ");
    }, WAIT_HEARTBEAT_MS);
    const cancel = app.queue.wait(params, (value) => {
      clearInterval(heartbeat);
      res.end(JSON.stringify(value));
    });
    res.on("close", () => {
      clearInterval(heartbeat);
      cancel();
    });
    return;
  }
  const candidates = JSON_ROUTES.filter((route) => route.path === url.pathname);
  if (candidates.length === 0)
    throw new HttpError("not_found", `no route ${url.pathname}`);
  const route = candidates.find((r) => r.method === method);
  if (!route) throw new MethodNotAllowed(candidates.map((r) => r.method));
  requireAccess(app, req, route.auth);
  if (route.name === "session") setSessionCookie(app, res);
  const abort = new AbortController();
  res.on("close", () => abort.abort());
  sendJson(
    res,
    200,
    await handlers[route.name](app, {
      url,
      signal: abort.signal,
      json: () => readJsonBody(req, MAX_JSON_BODY_BYTES),
      bytes: () => readBody(req, MAX_ASSET_BYTES),
    }),
  );
}

async function handleAsset(app: App, request: Request): Promise<void> {
  const { req, res, url } = request;
  const method = req.method ?? "GET";
  if (method !== "GET" && method !== "HEAD")
    throw new MethodNotAllowed([API.getAsset.method]);
  requireAccess(app, req, API.getAsset.auth);
  const file = url.pathname.slice(ASSETS_URL_PREFIX.length);
  if (!ASSET_FILE_PATTERN.test(file))
    throw new HttpError("not_found", `no asset ${file}`);
  await app.assets.serve(file, res, method === "HEAD");
}

async function handleStatic(app: App, request: Request): Promise<void> {
  const { req, res, url } = request;
  const method = req.method ?? "GET";
  if (method !== "GET" && method !== "HEAD")
    throw new MethodNotAllowed(["GET"]);
  const served = await app.web.serve(url.pathname, res, method === "HEAD", () =>
    setSessionCookie(app, res),
  );
  if (!served) throw new HttpError("not_found", `no file ${url.pathname}`);
}

/** Host and Origin checks for every request, then API, assets, or the web UI. */
export function createRequestHandler(
  app: App,
): (req: IncomingMessage, res: ServerResponse) => void {
  return (req, res) => {
    // Embedded repo pages run sandboxed and send `Origin: null`; embed-files does its own checks.
    if (isRepoFilesPath(req.url)) return void serveRepoFiles(app, req, res);
    const run = async () => {
      if (!isAllowedHost(req.headers, app.gate.port)) {
        throw new HttpError(
          "forbidden",
          `Host must be ${HOST}:${app.gate.port} or localhost:${app.gate.port}`,
        );
      }
      if (originVerdict(req.headers, app.gate) === "foreign") {
        throw new HttpError(
          "forbidden",
          "requests from other origins are not accepted",
        );
      }
      const url = new URL(req.url ?? "/", `http://${HOST}:${app.gate.port}`);
      const request: Request = { req, res, url };
      if (
        url.pathname === API_PREFIX ||
        url.pathname.startsWith(`${API_PREFIX}/`)
      ) {
        await handleApi(app, request);
      } else if (url.pathname.startsWith(ASSETS_URL_PREFIX)) {
        await handleAsset(app, request);
      } else if (url.pathname === SYNC_PATH) {
        throw new HttpError(
          "bad_request",
          `${SYNC_PATH} is a WebSocket endpoint`,
        );
      } else {
        await handleStatic(app, request);
      }
    };
    run().catch((error: unknown) => {
      if (error instanceof MethodNotAllowed) {
        sendError(res, error, { allow: error.allow.join(", ") });
      } else if (error instanceof HttpError) {
        sendError(
          res,
          error,
          error.code === "unauthorized"
            ? { "www-authenticate": "Bearer" }
            : undefined,
        );
      } else {
        app.log(`${req.method} ${req.url} failed`, error);
        sendError(res, new HttpError("internal", errorMessage(error)));
      }
    });
  };
}
