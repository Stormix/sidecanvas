import { DurableObject } from "cloudflare:workers";
import {
  DurableObjectSqliteSyncWrapper,
  type SessionStateSnapshot,
  SQLiteSyncStorage,
  TLSyncErrorCloseEventCode,
  TLSyncErrorCloseEventReason,
  type WebSocketMinimal,
} from "@tldraw/sync-core";
import type { TLRecord } from "@tldraw/tlschema";
import manifest from "../../../package.json";
import { Activity } from "@sidecanvas/server/activity";
import { Board } from "@sidecanvas/server/board";
import {
  type BoardApp,
  handlers,
  JSON_ROUTES,
} from "@sidecanvas/server/board-api";
import { BoardEditor } from "@sidecanvas/server/edits";
import { HttpError } from "@sidecanvas/server/errors";
import { parseWith } from "@sidecanvas/server/http";
import { MarkQueue } from "@sidecanvas/server/mark-queue";
import { ScreenshotBridge } from "@sidecanvas/server/screenshots";
import { API, type RouteDef } from "@sidecanvas/shared/api";
import {
  ASSETS_URL_PREFIX,
  MAX_ASSET_BYTES,
  MAX_JSON_BODY_BYTES,
  SYNC_PATH,
  WAIT_DEFAULT_TIMEOUT_S,
} from "@sidecanvas/shared/constants";
import { type Access, Grants } from "./access";
import { Images } from "./assets";
import { userSession } from "./auth";
import { body, bytes, deny, failure, json, missing, signIn } from "./http";
import type { Bindings } from "./worker";

const MAX_SEND_BODY_BYTES = 64 * 1024;
const SEND_LIMIT = 30;
const SEND_WINDOW_MS = 60_000;
const REVOKED_CLOSE_CODE = 4003;
/** WebSocket "service restart": the session snapshot is gone, so the tab must reconnect. */
const RECONNECT_CLOSE_CODE = 1012;

type Info = { id: string; owner: string; name: string };
type Connection = Access & {
  sessionId: string;
  cursor: number;
  expiresAt: number | null;
};
type App = BoardApp & { assets: Images };
const metadata = (ws: WebSocket): Connection => ws.deserializeAttachment();

// Hibernating sockets receive events through the object. Do not attach JS listeners.
function transport(ws: WebSocket, expiresAt: number | null): WebSocketMinimal {
  return {
    get readyState() {
      return ws.readyState;
    },
    send: (data) => {
      // Delivery of an alarm can lag behind the JWT deadline.
      if (expiresAt && Date.now() < expiresAt) ws.send(data);
    },
    close: (code, reason) => {
      if (ws.readyState === WebSocket.OPEN) ws.close(code, reason);
    },
  };
}

export class BoardRoom extends DurableObject<Bindings> {
  private info: Info | undefined;
  private app: App | undefined;
  private readonly grants: Grants;
  private readonly sessions = new Map<string, WebSocket>();
  private readonly pending = new Map<string, Set<() => void>>();
  private readonly sends = new Map<string, number[]>();

  constructor(ctx: DurableObjectState, env: Bindings) {
    super(ctx, env);
    const sql = ctx.storage.sql;
    sql.exec(
      "CREATE TABLE IF NOT EXISTS info(id TEXT PRIMARY KEY,owner TEXT NOT NULL,name TEXT NOT NULL)",
    );
    sql.exec(
      "CREATE TABLE IF NOT EXISTS sessions(id TEXT PRIMARY KEY, snapshot TEXT NOT NULL)",
    );
    this.grants = new Grants(sql);
    this.info = sql.exec<Info>("SELECT * FROM info").toArray()[0];
    ctx.setWebSocketAutoResponse(
      new WebSocketRequestResponsePair(
        JSON.stringify({ type: "ping" }),
        JSON.stringify({ type: "pong" }),
      ),
    );
    if (this.info && ctx.getWebSockets().length) this.open(this.info);
  }

  initialize(id: string, owner: string, name: string) {
    if (this.info) deny();
    this.ctx.storage.sql.exec(
      "INSERT INTO info VALUES(?,?,?)",
      id,
      owner,
      name,
    );
    this.info = { id, owner, name };
  }

  private open(info: Info): App {
    if (this.app) return this.app;
    const sql = new DurableObjectSqliteSyncWrapper(this.ctx.storage, {
      tablePrefix: "canvas_",
    });
    const storage = new SQLiteSyncStorage<TLRecord>({ sql });
    const board = new Board({
      snapshot: null,
      storage,
      log: console,
      onStorageChange: () => this.app?.activity.scheduleRefresh(),
      hosted: {
        isOwner: (id) => {
          const ws = this.sessions.get(id);
          return !!ws && metadata(ws).role === "owner";
        },
        onSessionSnapshot: (id, snapshot) => {
          if (this.sessions.has(id))
            this.ctx.storage.sql.exec(
              "INSERT OR REPLACE INTO sessions VALUES(?,?)",
              id,
              JSON.stringify(snapshot),
            );
        },
      },
    });
    const activity = new Activity(board, Date.now());
    const queue = new MarkQueue(board, activity);
    const assets = new Images(this.env.ASSETS_BUCKET, info.id);
    this.app = {
      board,
      activity,
      queue,
      assets,
      editor: new BoardEditor(board, assets),
      screenshots: new ScreenshotBridge(board),
      version: manifest.version,
      startedAt: new Date().toISOString(),
      pid: 0,
      root: `/b/${info.id}`,
      fallbackName: info.name,
      tldrawLicenseKey: this.env.TLDRAW_LICENSE_KEY || null,
    };
    for (const ws of this.ctx.getWebSockets("sync")) {
      const { sessionId, expiresAt } = metadata(ws);
      // The alarm survives hibernation. Never restore an expired session.
      if (!expiresAt || expiresAt <= Date.now()) {
        this.dropSnapshot(sessionId);
        if (ws.readyState === WebSocket.OPEN)
          ws.close(
            TLSyncErrorCloseEventCode,
            TLSyncErrorCloseEventReason.NOT_AUTHENTICATED,
          );
        continue;
      }
      const row = this.ctx.storage.sql
        .exec<{ snapshot: string }>(
          "SELECT snapshot FROM sessions WHERE id=?",
          sessionId,
        )
        .toArray()[0];
      if (!row) {
        ws.close(RECONNECT_CLOSE_CODE, "Please reconnect");
        continue;
      }
      this.sessions.set(sessionId, ws);
      const snapshot: SessionStateSnapshot = JSON.parse(row.snapshot);
      board.room.handleSocketResume({
        sessionId,
        socket: transport(ws, expiresAt),
        snapshot,
      });
    }
    queue.setWatchers(this.watchers().length);
    return this.app;
  }

  override async fetch(request: Request): Promise<Response> {
    try {
      return await this.route(request);
    } catch (error) {
      return failure(error);
    }
  }

  private async route(request: Request): Promise<Response> {
    const info = this.info;
    if (!info) missing();
    const url = new URL(request.url);
    const path = url.pathname.slice(`/b/${info.id}`.length);
    const method = request.method;
    const auth = request.headers.get("authorization");
    const session = auth === null ? await userSession(request, this.env) : null;
    const user = session?.id ?? null;
    if (path === "/api/join" && method === "POST") {
      if (!user) signIn();
      return this.grants.join(request, user);
    }
    const access = this.grants.authorize(user, info.owner, auth);
    const { role, grant } = access;
    if (path === "/api/access" && method === "GET" && role !== "agent")
      return json({ role });
    if (path.startsWith("/api/grants")) {
      if (role !== "owner") deny();
      return this.grants.manage(path, request, (id) => this.revoke(id));
    }
    const app = this.open(info);
    if (role === "agent") app.activity.seen();
    if (path === "/agent" || path === SYNC_PATH) {
      if ((path === "/agent") !== (role === "agent")) deny();
      if (
        request.headers.get("upgrade")?.toLowerCase() !== "websocket" ||
        method !== "GET"
      )
        throw new HttpError("bad_request", "Expected a WebSocket upgrade.");
      return this.upgrade(app, access, url, session?.expiresAt ?? null);
    }
    const allows = (route: Pick<RouteDef, "roles">) =>
      route.roles.includes(role);
    if (
      path.startsWith(ASSETS_URL_PREFIX) &&
      (method === "GET" || method === "HEAD")
    ) {
      if (!allows(API.getAsset)) deny();
      return app.assets.serve(
        path.slice(ASSETS_URL_PREFIX.length),
        method === "HEAD",
      );
    }
    if (role === "agent" && method === "GET" && path === "/api/export")
      return json(app.board.storage.getSnapshot());
    if (method === "GET" && path === API.wait.path && grant && allows(API.wait))
      return this.wait(app, request, url, grant);
    const route = JSON_ROUTES.find(
      (r) => r.path === path && r.method === method,
    );
    if (!route) missing();
    if (!allows(route)) deny();
    const name = route.name;
    const opensBatch = name === "send" || name === "askAnswer";
    if (opensBatch && user && !this.allowSend(user))
      throw new HttpError(
        "rate_limited",
        "Too many sends. Try again in a minute.",
      );
    const checkAccess = () => this.grants.check(grant);
    const value = await handlers[name](app, {
      url,
      signal: request.signal,
      untrusted:
        role === "edit" ||
        (name === "send" && app.board.docMeta.pendingRemoved.length > 0),
      checkAccess,
      json: async () => {
        const data = await body(
          request,
          name === "send" ? MAX_SEND_BODY_BYTES : MAX_JSON_BODY_BYTES,
        );
        checkAccess();
        return data;
      },
      bytes: async () => {
        const data = await bytes(request, MAX_ASSET_BYTES);
        checkAccess();
        return data;
      },
    });
    if (opensBatch) for (const ws of this.watchers()) this.notify(ws, app);
    checkAccess();
    return json(value);
  }

  private allowSend(user: string) {
    const cutoff = Date.now() - SEND_WINDOW_MS;
    for (const [id, times] of this.sends)
      if ((times.at(-1) ?? 0) <= cutoff) this.sends.delete(id);
    const recent = (this.sends.get(user) ?? []).filter((t) => t > cutoff);
    if (recent.length >= SEND_LIMIT) return false;
    this.sends.set(user, [...recent, Date.now()]);
    return true;
  }

  private wait(app: App, request: Request, url: URL, grant: string) {
    const query = parseWith(
      API.wait.query,
      Object.fromEntries(url.searchParams),
    );
    query.timeout_s = Math.min(query.timeout_s, WAIT_DEFAULT_TIMEOUT_S);
    return new Promise<Response>((resolve) => {
      const pending = this.pending.get(grant) ?? new Set();
      this.pending.set(grant, pending);
      const cleanup = () => {
        pending.delete(stop);
        if (!pending.size) this.pending.delete(grant);
        request.signal.removeEventListener("abort", stop);
      };
      const stop = () => {
        cancel();
        cleanup();
        resolve(failure(new HttpError("unauthorized", "Board access ended.")));
      };
      pending.add(stop);
      request.signal.addEventListener("abort", stop, { once: true });
      const cancel = app.queue.wait(query, (response) => {
        cleanup();
        resolve(json(response));
      });
    });
  }

  private async upgrade(
    app: App,
    access: Access,
    url: URL,
    expiresAt: number | null,
  ) {
    const agent = access.role === "agent";
    if (!agent && (!expiresAt || expiresAt <= Date.now())) signIn();
    const cursor = agent
      ? parseWith(API.wait.query, Object.fromEntries(url.searchParams)).cursor
      : undefined;
    const { 0: client, 1: ws } = new WebSocketPair();
    const sessionId = crypto.randomUUID();
    const state: Connection = {
      ...access,
      sessionId,
      expiresAt,
      cursor: Math.min(
        cursor ?? app.board.docMeta.cursor,
        app.board.docMeta.cursor,
      ),
    };
    this.ctx.acceptWebSocket(ws, [agent ? "agent" : "sync"]);
    ws.serializeAttachment(state);
    if (agent) {
      app.queue.setWatchers(this.watchers().length);
      this.notify(ws, app);
    } else {
      this.sessions.set(sessionId, ws);
      app.board.room.handleSocketConnect({
        sessionId,
        socket: transport(ws, expiresAt),
        isReadonly: access.role === "view",
      });
      await this.scheduleExpiry();
    }
    return new Response(null, { status: 101, webSocket: client });
  }

  // A room has one durable alarm, shared by every browser. Agent sockets
  // are intentionally absent from sessions and remain valid until revoked.
  private async scheduleExpiry() {
    const scheduled = await this.ctx.storage.getAlarm();
    let next: number | null = null;
    for (const ws of this.sessions.values()) {
      const { expiresAt } = metadata(ws);
      if (expiresAt && (next === null || expiresAt < next)) next = expiresAt;
    }
    if (next === scheduled) return;
    if (next === null) await this.ctx.storage.deleteAlarm();
    else await this.ctx.storage.setAlarm(next);
  }

  override async alarm() {
    const now = Date.now();
    for (const ws of this.sessions.values()) {
      const { expiresAt } = metadata(ws);
      if (!expiresAt || expiresAt <= now)
        this.disconnect(ws, TLSyncErrorCloseEventReason.NOT_AUTHENTICATED);
    }
    await this.scheduleExpiry();
  }

  private watchers() {
    return this.ctx
      .getWebSockets("agent")
      .filter((ws) => ws.readyState === WebSocket.OPEN);
  }

  private notify(ws: WebSocket, app: App) {
    const state = metadata(ws);
    while (state.cursor < app.board.docMeta.cursor) {
      const message = app.queue.nextForWatch(state.cursor);
      if (!message) break;
      ws.send(JSON.stringify(message));
      state.cursor = message.cursor;
      ws.serializeAttachment(state);
    }
  }

  private revoke(id: string) {
    for (const stop of this.pending.get(id) ?? []) stop();
    for (const ws of this.ctx.getWebSockets()) {
      if (metadata(ws).grant !== id) continue;
      if (metadata(ws).role === "agent") {
        if (ws.readyState === WebSocket.OPEN)
          ws.close(REVOKED_CLOSE_CODE, "Access revoked");
      } else {
        this.disconnect(ws, TLSyncErrorCloseEventReason.FORBIDDEN);
      }
    }
    this.ctx.waitUntil(this.scheduleExpiry());
    this.app?.queue.setWatchers(this.watchers().length);
  }

  override webSocketMessage(ws: WebSocket, message: string | ArrayBuffer) {
    const state = metadata(ws);
    if (state.role === "agent") {
      if (message === "ping") ws.send("pong");
      return;
    }
    if (this.sessions.get(state.sessionId) !== ws) return;
    if (!state.expiresAt || state.expiresAt <= Date.now()) {
      this.disconnect(ws, TLSyncErrorCloseEventReason.NOT_AUTHENTICATED);
      this.ctx.waitUntil(this.scheduleExpiry());
      return;
    }
    this.app?.board.room.handleSocketMessage(state.sessionId, message);
  }

  private dropSnapshot(sessionId: string) {
    this.ctx.storage.sql.exec("DELETE FROM sessions WHERE id=?", sessionId);
  }

  private disconnect(ws: WebSocket, reason?: TLSyncErrorCloseEventReason) {
    const { sessionId, role } = metadata(ws);
    if (role === "agent") {
      this.app?.queue.setWatchers(
        this.watchers().filter((w) => w !== ws).length,
      );
      return;
    }
    if (this.sessions.get(sessionId) !== ws) return;
    this.sessions.delete(sessionId);
    this.dropSnapshot(sessionId);
    if (reason && ws.readyState === WebSocket.OPEN)
      ws.close(TLSyncErrorCloseEventCode, reason);
    this.app?.board.room.handleSocketClose(sessionId);
    if (!reason) this.ctx.waitUntil(this.scheduleExpiry());
  }

  override webSocketClose(ws: WebSocket) {
    this.disconnect(ws);
  }
  override webSocketError(ws: WebSocket) {
    this.disconnect(ws);
  }
}
