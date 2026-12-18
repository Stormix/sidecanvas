import type { TLShape } from "@tldraw/tlschema";
import { API, type ApiResponse, type ParsedBody } from "@sidecanvas/shared/api";
import { APP_NAME } from "@sidecanvas/shared/constants";
import { getShapeText } from "@sidecanvas/shared/describe";
import { readEmbedMeta, repoPathOf } from "@sidecanvas/shared/embed";
import { readFileCard } from "@sidecanvas/shared/file-card";
import {
  EXPORT_MAX_EDGE,
  EXPORT_TIMEOUT_MS,
  type ExportTabRequest,
  type ParsedExportRequest,
  slugify,
} from "@sidecanvas/shared/export";
import {
  type Bounds,
  boundsCenter,
  expandBounds,
  unionBounds,
} from "@sidecanvas/shared/geometry";
import type { Board } from "./board";
import type { BoardApp, RouteHandler } from "./board-api";
import type { BoardIndex } from "./board-index";
import { HttpError, notFoundIds } from "./errors";
import { parseWith } from "./http";
import { requireShape } from "./placement";
import { roundBounds } from "./views";

type ParsedResult = ParsedBody<"exportResult">;
type Rendered = { data: string; width: number; height: number; bounds: Bounds };
type Pending = {
  resolve: (value: Rendered) => void;
  reject: (error: HttpError) => void;
};

/** Like ScreenshotBridge, for `sidecanvas/export` (PNG or SVG) answered on /api/export-result. */
class ExportBridge {
  private readonly pending = new Map<string, Pending>();

  constructor(private readonly board: Board) {}

  request(
    message: Omit<ExportTabRequest, "type" | "requestId">,
    signal: AbortSignal,
  ): Promise<Rendered> {
    const sessionId = this.board.connectedSessionIds()[0];
    if (!sessionId) {
      return Promise.reject(
        new HttpError(
          "no_tab",
          "No board tab is open, so nothing can render the export. Open the board in a browser, or export format md, which needs no tab.",
        ),
      );
    }
    const requestId = crypto.randomUUID();
    const full: ExportTabRequest = {
      type: "sidecanvas/export",
      requestId,
      ...message,
    };
    return new Promise<Rendered>((resolve, reject) => {
      const settle = () => {
        clearTimeout(timer);
        this.pending.delete(requestId);
        signal.removeEventListener("abort", onAbort);
      };
      const onAbort = () => {
        settle();
        reject(new HttpError("internal", "the export request was cancelled"));
      };
      const timer = setTimeout(() => {
        settle();
        reject(
          new HttpError(
            "tab_timeout",
            `The board tab did not answer within ${EXPORT_TIMEOUT_MS / 1000} s. It may be in the background or still loading.`,
          ),
        );
      }, EXPORT_TIMEOUT_MS);
      this.pending.set(requestId, {
        resolve: (value) => {
          settle();
          resolve(value);
        },
        reject: (error) => {
          settle();
          reject(error);
        },
      });
      signal.addEventListener("abort", onAbort, { once: true });
      this.board.room.sendCustomMessage(sessionId, full);
    });
  }

  complete(body: ParsedResult): void {
    const pending = this.pending.get(body.requestId);
    if (!pending)
      throw new HttpError(
        "not_found",
        `no pending export request ${body.requestId}`,
      );
    if (body.ok) {
      pending.resolve({
        data: body.data,
        width: body.width,
        height: body.height,
        bounds: body.bounds,
      });
    } else {
      pending.reject(
        new HttpError(
          "internal",
          `The board tab could not export: ${body.error}`,
        ),
      );
    }
  }
}

const bridges = new WeakMap<Board, ExportBridge>();
function bridgeFor(board: Board): ExportBridge {
  let bridge = bridges.get(board);
  if (!bridge) {
    bridge = new ExportBridge(board);
    bridges.set(board, bridge);
  }
  return bridge;
}

// Region --------------------------------------------------------------------------------------

type Region = {
  /** Shapes to render (null: everything on the page, cropped to `bounds`). */
  ids: string[] | null;
  bounds: Bounds | null;
  /** Shapes whose text goes into the markdown outline. */
  shapes: TLShape[];
  title: string;
};

function boardName(app: BoardApp, index: BoardIndex): string {
  return index.document?.name || app.fallbackName || APP_NAME;
}

/** A shape's name for a file slug: an embed's title rather than its URL. */
function titleText(shape: TLShape): string {
  if (shape.type === "embed")
    return readEmbedMeta(shape.meta).title ?? shape.props.url;
  return getShapeText(shape);
}

function withDescendants(index: BoardIndex, roots: TLShape[]): TLShape[] {
  const seen = new Map<string, TLShape>();
  for (const root of roots) {
    seen.set(root.id, root);
    for (const child of index.descendants(root.id)) seen.set(child.id, child);
  }
  return [...seen.values()];
}

function inside(outer: Bounds, b: Bounds): boolean {
  const c = boundsCenter(b);
  return (
    c.x >= outer.x &&
    c.x <= outer.x + outer.w &&
    c.y >= outer.y &&
    c.y <= outer.y + outer.h
  );
}

function resolveRegion(app: BoardApp, body: ParsedExportRequest): Region {
  const index = app.board.index();
  if (body.frame !== undefined) {
    const frame = requireShape(index, body.frame);
    if (frame.type !== "frame" && frame.type !== "group")
      throw new HttpError(
        "bad_request",
        `${body.frame} is a ${frame.type}; frame takes a frame or group id (use ids for other shapes)`,
      );
    return {
      ids: [frame.id],
      bounds: null,
      shapes: withDescendants(index, [frame]),
      title: getShapeText(frame) || boardName(app, index),
    };
  }
  if (body.ids !== undefined) {
    const missing = body.ids.filter((id) => !index.shapeById(id));
    if (missing.length > 0) throw notFoundIds(missing);
    const roots = body.ids.flatMap((id) => index.shapeById(id) ?? []);
    const first = roots[0];
    return {
      ids: roots.map((s) => s.id),
      bounds: null,
      shapes: withDescendants(index, roots),
      title:
        (roots.length === 1 && first ? titleText(first) : "") ||
        boardName(app, index),
    };
  }
  const page = index.shapesOnPage(index.firstPageId());
  const area = body.bounds ?? null;
  return {
    ids: null,
    bounds: area,
    shapes: area ? page.filter((s) => inside(area, index.pageBounds(s))) : page,
    title: boardName(app, index),
  };
}

// Markdown outline -----------------------------------------------------------------------------

/** Rows top to bottom (a shape joins a row when its top is above the middle of the row's first shape), then left to right. */
function readingOrder(
  index: BoardIndex,
  shapes: readonly TLShape[],
): TLShape[] {
  const items = shapes
    .map((shape) => ({ shape, b: index.pageBounds(shape) }))
    .sort((a, b) => a.b.y - b.b.y || a.b.x - b.b.x);
  const rows: (typeof items)[] = [];
  for (const item of items) {
    const row = rows.at(-1);
    const lead = row?.[0];
    if (row && lead && item.b.y < lead.b.y + lead.b.h / 2) row.push(item);
    else rows.push([item]);
  }
  return rows.flatMap((row) =>
    row.sort((a, b) => a.b.x - b.b.x).map((item) => item.shape),
  );
}

function blockFor(shape: TLShape, depth: number): string | null {
  const text = getShapeText(shape).trim();
  switch (shape.type) {
    case "frame":
      return text ? `${"#".repeat(Math.min(depth + 2, 6))} ${text}` : null;
    case "agent-card": {
      const file = readFileCard(shape.meta);
      if (!file) return text || null;
      const fence = file.code.includes("```") ? "~~~" : "```";
      return [
        `**${file.path}:${file.start}-${file.end}**`,
        file.note,
        `${fence}${file.lang}\n${file.code.replace(/\n$/, "")}\n${fence}`,
      ]
        .filter(Boolean)
        .join("\n\n");
    }
    case "text":
      return text || null;
    case "note":
      return text
        ? text
            .split("\n")
            .map((line) => `> ${line}`.trimEnd())
            .join("\n")
        : null;
    case "geo":
      return text ? `- ${text.replace(/\s*\n\s*/g, " ")}` : null;
    case "embed": {
      if (!text) return null;
      const title = readEmbedMeta(shape.meta).title ?? text;
      // Repo files link from the repo root, which GitHub and most viewers resolve.
      const repo = repoPathOf(text);
      const href = repo === null ? text : `/${repo}`;
      return `[${title.replace(/[[\]]/g, "")}](${href})`;
    }
    default:
      return null;
  }
}

function buildOutline(index: BoardIndex, region: Region) {
  const included = new Set<string>(region.shapes.map((s) => s.id));
  const childrenOf = new Map<string, TLShape[]>();
  const roots: TLShape[] = [];
  for (const shape of region.shapes) {
    if (included.has(shape.parentId)) {
      const list = childrenOf.get(shape.parentId) ?? [];
      list.push(shape);
      childrenOf.set(shape.parentId, list);
    } else {
      roots.push(shape);
    }
  }
  const blocks: string[] = [`# ${region.title}`];
  let items = 0;
  const walk = (shapes: readonly TLShape[], depth: number) => {
    for (const shape of readingOrder(index, shapes)) {
      // The exported frame's own title is already the heading.
      const isTitleFrame =
        depth === 0 &&
        region.ids?.length === 1 &&
        region.ids[0] === shape.id &&
        shape.type === "frame";
      const block = isTitleFrame ? null : blockFor(shape, depth);
      if (block) {
        blocks.push(block);
        items++;
      }
      const children = childrenOf.get(shape.id);
      if (children)
        walk(
          children,
          shape.type === "frame" && !isTitleFrame ? depth + 1 : depth,
        );
    }
  };
  walk(roots, 0);
  // Consecutive list items (geo labels) stay one list.
  const text = blocks
    .map((block, i) =>
      i > 0 && block.startsWith("- ") && blocks[i - 1]?.startsWith("- ")
        ? `\n${block}`
        : `\n\n${block}`,
    )
    .join("")
    .slice(2);
  return { text: `${text}\n`, items };
}

function decodeBase64Text(data: string): string {
  const binary = atob(data);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

async function exportRegion(
  app: BoardApp,
  body: ParsedExportRequest,
  signal: AbortSignal,
): Promise<ApiResponse<"exportRegion">> {
  const region = resolveRegion(app, body);
  const slug = slugify(region.title);
  const index = app.board.index();
  if (body.format === "md") {
    const shapeBounds = unionBounds(
      region.shapes.map((s) => index.pageBounds(s)),
    );
    const area = region.bounds ?? shapeBounds ?? { x: 0, y: 0, w: 0, h: 0 };
    return {
      format: "md",
      ...buildOutline(index, region),
      slug,
      bounds: roundBounds(
        region.bounds ? area : expandBounds(area, body.padding),
      ),
    };
  }
  const rendered = await bridgeFor(app.board).request(
    {
      format: body.format,
      ids: region.ids,
      bounds: region.bounds,
      padding: body.padding,
      maxEdge: EXPORT_MAX_EDGE,
      background: body.background,
    },
    signal,
  );
  const common = {
    width: rendered.width,
    height: rendered.height,
    slug,
    bounds: roundBounds(rendered.bounds),
  };
  return body.format === "png"
    ? { format: "png", data: rendered.data, ...common }
    : { format: "svg", text: decodeBase64Text(rendered.data), ...common };
}

/** Spread into `handlers` in board-api.ts. */
export const exportHandlers = {
  exportRegion: async (app, request) =>
    exportRegion(
      app,
      parseWith(API.exportRegion.body, await request.json()),
      request.signal,
    ),
  exportResult: async (app, request) => {
    bridgeFor(app.board).complete(
      parseWith(API.exportResult.body, await request.json()),
    );
    return { ok: true as const };
  },
} satisfies {
  exportRegion: RouteHandler<"exportRegion">;
  exportResult: RouteHandler<"exportResult">;
};
