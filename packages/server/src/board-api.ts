import {
  API,
  type ApiResponse,
  type RouteDef,
  type RouteName,
} from "@sidecanvas/shared/api";
import { API_VERSION, APP_NAME } from "@sidecanvas/shared/constants";
import { countMarks, readShapeMeta } from "@sidecanvas/shared/marks";
import { plural } from "@sidecanvas/shared/text";
import { type Activity, shapesSummary } from "./activity";
import { askHandlers } from "./ask";
import type { AssetStore } from "./assets";
import type { Board } from "./board";
import type { BoardIndex } from "./board-index";
import { listBoard } from "./board-outline";
import { trackChanges } from "./changes-since";
import { checklistHandlers } from "./checklist";
import { diagramHandlers } from "./diagram-routes";
import type { BoardEditor } from "./edits";
import { embedHandlers } from "./embed";
import { notFoundIds } from "./errors";
import { exportHandlers } from "./export";
import { addFileCard } from "./file-card";
import { parseWith } from "./http";
import type { MarkQueue } from "./mark-queue";
import type { ScreenshotBridge } from "./screenshots";
import { undoReply } from "./undo-reply";

import { describeShape } from "./views";

export type BoardApp = {
  fallbackName: string;
  pid: number;
  root: string;
  version: string;
  startedAt: string;
  tldrawLicenseKey: string | null;
  board: Board;
  queue: MarkQueue;
  activity: Activity;
  editor: BoardEditor;
  assets: Pick<AssetStore, "store">;
  screenshots: ScreenshotBridge;
};

export type BoardRequest = {
  url: URL;
  json: () => Promise<unknown>;
  bytes: () => Promise<Buffer<ArrayBuffer>>;
  signal: AbortSignal;
  untrusted?: boolean;
  checkAccess?: () => void;
};

type JsonRoute = Exclude<RouteName, "wait" | "getAsset">;
export type RouteHandler<K extends JsonRoute> = (
  app: BoardApp,
  request: BoardRequest,
) => Promise<ApiResponse<K>> | ApiResponse<K>;
type Handlers = { [K in JsonRoute]: RouteHandler<K> };

function query(request: BoardRequest): Record<string, string> {
  return Object.fromEntries(request.url.searchParams);
}

function summaryOf(index: BoardIndex, id: string): string | null {
  const shape = index.shapeById(id);
  return shape ? describeShape(index, shape) : null;
}

function boardName(app: BoardApp): string {
  return app.board.index().document?.name || app.fallbackName || APP_NAME;
}

export const handlers: Handlers = {
  health: (app) => ({
    ok: true,
    app: APP_NAME,
    version: app.version,
    apiVersion: API_VERSION,
    pid: app.pid,
    startedAt: app.startedAt,
  }),
  session: (app) => {
    return {
      app: APP_NAME,
      version: app.version,
      apiVersion: API_VERSION,
      board: { name: boardName(app) },
      tldrawLicenseKey: app.tldrawLicenseKey,
    };
  },
  status: (app) => {
    const index = app.board.index();
    const meta = app.board.docMeta;
    let human = 0;
    let agent = 0;
    const humanMetas: unknown[] = [];
    for (const shape of index.shapes.values()) {
      if (readShapeMeta(shape.meta).author === "agent") {
        agent++;
      } else {
        human++;
        humanMetas.push(shape.meta);
      }
    }
    return {
      board: { name: boardName(app), root: app.root },
      cursor: meta.cursor,
      delivered: meta.delivered,
      counts: {
        items: index.shapes.size,
        human,
        agent,
        marks: countMarks(humanMetas),
      },
      agent: app.queue.agentStatus(),
      tabs: app.board.connectedSessionIds().length,
      waiters: app.queue.waiterCount,
    };
  },
  send: async (app, request) =>
    app.queue.send(
      parseWith(API.send.body, await request.json()),
      request.untrusted,
      request.checkAccess,
    ),
  marks: (app, request) =>
    app.queue.marks(parseWith(API.marks.query, query(request))),
  board: (app, request) =>
    listBoard(app.board.index(), parseWith(API.board.query, query(request))),
  screenshot: async (app, request) => {
    const body = parseWith(API.screenshot.body, await request.json());
    if (body.ids) {
      const index = app.board.index();
      const missing = body.ids.filter((id) => !index.shapeById(id));
      if (missing.length > 0) throw notFoundIds(missing);
    }
    return app.screenshots.request(body, request.signal);
  },
  screenshotResult: async (app, request) => {
    app.screenshots.complete(
      parseWith(API.screenshotResult.body, await request.json()),
    );
    return { ok: true };
  },
  cards: async (app, request) => {
    const body = parseWith(API.cards.body, await request.json());
    return app.activity.track(
      "add_card",
      () => app.editor.addCard(body),
      (result, _before, after) => ({
        summary: summaryOf(after, result.card.id) ?? "card",
        shapeIds: [result.card.id, result.arrow?.id],
        marks: [body.replyTo, body.near],
      }),
    );
  },
  images: async (app, request) => {
    const body = parseWith(API.images.body, await request.json());
    return app.activity.track(
      "add_image",
      () => app.editor.addImage(body),
      (result, _before, after) => ({
        summary: summaryOf(after, result.image.id) ?? "image",
        shapeIds: [result.image.id, result.caption?.id, result.arrow?.id],
        marks: [body.replyTo, body.near],
      }),
    );
  },
  connect: async (app, request) => {
    const body = parseWith(API.connect.body, await request.json());
    return app.activity.track(
      "connect",
      () => app.editor.connect(body),
      (result, before) => ({
        summary: `arrow ${summaryOf(before, body.from) ?? body.from} → ${summaryOf(before, body.to) ?? body.to}`,
        shapeIds: [result.arrow.id],
        marks: [body.from, body.to],
      }),
    );
  },
  updateShapes: async (app, request) => {
    const body = parseWith(API.updateShapes.body, await request.json());
    return app.activity.track(
      "update_shape",
      () => app.editor.updateShapes(body),
      (result, _before, after) => {
        const ids = result.updated.map((ref) => ref.id);
        return {
          summary: shapesSummary("edited", ids, after),
          shapeIds: ids,
          marks: ids,
        };
      },
    );
  },
  moveShapes: async (app, request) => {
    const body = parseWith(API.moveShapes.body, await request.json());
    return app.activity.track(
      "move_shapes",
      () => app.editor.moveShapes(body),
      (result, _before, after) => {
        const ids = result.moved.map((ref) => ref.id);
        return {
          summary: shapesSummary("moved", ids, after),
          shapeIds: ids,
          marks: ids,
        };
      },
    );
  },
  deleteShapes: async (app, request) => {
    const body = parseWith(API.deleteShapes.body, await request.json());
    return app.activity.track(
      "delete_shapes",
      () => app.editor.deleteShapes(body),
      (result, before) => ({
        summary: shapesSummary("deleted", result.deleted, before),
        shapeIds: result.deleted,
        marks: result.deleted,
      }),
    );
  },
  sections: async (app, request) => {
    const body = parseWith(API.sections.body, await request.json());
    return app.activity.track(
      "group_section",
      () => app.editor.addSection(body),
      (result, _before, after) => ({
        summary: `${summaryOf(after, result.frame.id) ?? "frame"} around ${plural(body.ids.length, "shape")}`,
        shapeIds: [result.frame.id, ...body.ids],
        marks: body.ids,
      }),
    );
  },
  draw: async (app, request) => {
    const body = parseWith(API.draw.body, await request.json());
    return app.activity.track(
      "draw",
      () => app.editor.draw(body),
      (result, _before, after) => ({
        summary: result.frame
          ? `drew ${plural(result.ids.length, "shape")} in ${summaryOf(after, result.frame.id) ?? "a frame"}`
          : `drew ${plural(result.ids.length, "shape")}`,
        shapeIds: [result.frame?.id, ...result.ids],
        marks: [],
      }),
    );
  },
  resolve: async (app, request) => {
    const body = parseWith(API.resolve.body, await request.json());
    return app.activity.track(
      "resolve_marks",
      () => app.queue.resolve(body),
      (result, _before, after) => ({
        summary: shapesSummary("resolved", result.resolved, after, "mark"),
        shapeIds: result.resolved,
        marks: result.resolved,
      }),
    );
  },
  agentStatus: async (app, request) =>
    app.queue.setAgentStatus(
      parseWith(API.agentStatus.body, await request.json()),
    ),
  activity: (app) => ({ activity: app.activity.snapshot() }),
  uploadAsset: async (app, request) => {
    parseWith(API.uploadAsset.query, query(request));
    const stored = await app.assets.store(await request.bytes());
    return { src: stored.src, mimeType: stored.mimeType, size: stored.size };
  },
  ...diagramHandlers,
  ...askHandlers,
  ...checklistHandlers,
  changes: (app, request) =>
    trackChanges(app.board).since(
      parseWith(API.changes.query, query(request)).cursor,
    ),
  undoReply: async (app, request) =>
    undoReply(app, parseWith(API.undoReply.body, await request.json())),
  fileCard: async (app, request) =>
    addFileCard(app, parseWith(API.fileCard.body, await request.json())),
  ...embedHandlers,
  ...exportHandlers,
};

export const JSON_ROUTES = (Object.keys(handlers) as JsonRoute[]).map(
  (
    name,
  ): Pick<RouteDef, "method" | "path" | "auth" | "roles"> & {
    name: JsonRoute;
  } => ({
    name,
    method: API[name].method,
    path: API[name].path,
    auth: API[name].auth,
    roles: API[name].roles,
  }),
);
