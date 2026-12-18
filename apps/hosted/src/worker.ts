import { DurableObject } from "cloudflare:workers";
import * as z from "zod";
import { parseWith } from "@sidecanvas/server/http";
import { type AuthEnv, authRoute, devAuth, userId } from "./auth";
import { body, deny, failure, json, missing, signIn } from "./http";

export { BoardRoom } from "./room";

export type Bindings = Cloudflare.Env &
  AuthEnv & { TLDRAW_LICENSE_KEY?: string };

// Each account lists only boards it owns. The room itself is authoritative for access.
export class BoardDirectory extends DurableObject<Bindings> {
  constructor(ctx: DurableObjectState, env: Bindings) {
    super(ctx, env);
    ctx.storage.sql.exec(
      "CREATE TABLE IF NOT EXISTS boards (id TEXT PRIMARY KEY, name TEXT NOT NULL)",
    );
  }
  list() {
    return this.ctx.storage.sql
      .exec<{ id: string; name: string }>(
        "SELECT id,name FROM boards ORDER BY rowid DESC",
      )
      .toArray();
  }
  add(id: string, name: string) {
    this.ctx.storage.sql.exec(
      "INSERT INTO boards(id,name) VALUES(?,?)",
      id,
      name,
    );
  }
}

const boardPath = /^\/b\/([a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})(\/.*)?$/;
const boardName = z.object({ name: z.string().trim().min(1).max(100) });

async function page(url: URL, env: Bindings) {
  const entry = await env.WEB.fetch(new URL("/", url));
  if (!entry.ok) return entry;
  const html = (await entry.text()).replace(
    "<head>",
    '<head><base href="/"><meta name="sidecanvas-hosted" content="1">',
  );
  return new Response(html, {
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
      "referrer-policy": "no-referrer",
      "x-content-type-options": "nosniff",
      "content-security-policy":
        "frame-ancestors 'none'; base-uri 'self'; object-src 'none'",
    },
  });
}

async function route(request: Request, env: Bindings): Promise<Response> {
  const url = new URL(request.url);
  const path = url.pathname;
  if (url.origin !== env.APP_ORIGIN && !devAuth(request, env)) deny();
  const origin = request.headers.get("Origin");
  if (origin !== null && origin !== url.origin) deny();
  if (path.startsWith("/auth/") || path.startsWith("/shoo/"))
    return authRoute(request, env);
  const board = boardPath.exec(path);
  if (
    request.method === "GET" &&
    (path === "/" ||
      path === "/me" ||
      (board && (!board[2] || board[2] === "/")))
  )
    return page(url, env);
  if (path.startsWith("/_app/") && ["GET", "HEAD"].includes(request.method))
    return env.WEB.fetch(request);
  const bearer = request.headers.has("authorization");
  const write =
    !["GET", "HEAD"].includes(request.method) || request.headers.has("upgrade");
  if (
    (write && !bearer && !origin) ||
    request.headers.get("sec-fetch-site") === "cross-site"
  )
    deny();
  if (board?.[1] && board[2])
    return env.BOARDS.getByName(board[1]).fetch(request);
  const id = await userId(request, env);
  if (path === "/api/me" && request.method === "GET") {
    const boards = id ? await env.DIRECTORIES.getByName(id).list() : [];
    return json({
      id,
      boards,
      canCreate: id !== null,
      devAuth: devAuth(request, env),
    });
  }
  if (path === "/api/boards" && request.method === "POST") {
    if (!id) signIn();
    if (!origin) deny();
    const { name } = parseWith(boardName, await body(request));
    const boardId = crypto.randomUUID();
    await env.BOARDS.getByName(boardId).initialize(boardId, id, name);
    await env.DIRECTORIES.getByName(id).add(boardId, name);
    return json({ id: boardId }, 201);
  }
  return missing();
}

export default {
  async fetch(request, env) {
    try {
      return await route(request, env);
    } catch (error) {
      return failure(error);
    }
  },
} satisfies ExportedHandler<Bindings>;
