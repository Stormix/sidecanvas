import {
  DefaultColorStyle,
  DefaultSizeStyle,
  isShapeId,
  type TLDefaultDashStyle,
  type TLDefaultFillStyle,
} from "@tldraw/tlschema";
import * as z from "zod";
import { AGENT_CARD_COLORS, AGENT_CARD_METRICS } from "./agent-card";
import {
  ALLOWED_IMAGE_MIME_TYPES,
  APP_NAME,
  ASSETS_URL_PREFIX,
  BOARD_DEFAULT_LIMIT,
  BOARD_MAX_LIMIT,
  LAYOUT_GAP,
  MAX_DRAW_COORDINATE,
  MAX_DRAW_SHAPES,
  MAX_STROKE_POINTS,
  MAX_ACTIVITY_ACTIONS,
  MAX_IDS_PER_REQUEST,
  MAX_RESOLUTION_LENGTH,
  MAX_STATUS_TEXT_LENGTH,
  MAX_TEXT_LENGTH,
  MAX_THINKING_NOTES,
  MAX_THINKING_TEXT_LENGTH,
  SCREENSHOT_DEFAULT_MAX_EDGE,
  SCREENSHOT_DEFAULT_PADDING,
  SCREENSHOT_MAX_EDGE_LIMIT,
  WAIT_DEFAULT_TIMEOUT_S,
  WAIT_MAX_TIMEOUT_S,
} from "./constants";
import { ASK_ROUTES, ASK_TOOL_BY_ROUTE, askBatchFields } from "./ask";
import {
  CHECKLIST_ROUTES,
  CHECKLIST_TOOL_BY_ROUTE,
  checklistBatchFields,
} from "./checklist";
import { ITEM_KINDS } from "./describe";
import { EMBED_ROUTES, EMBED_TOOL_BY_ROUTE } from "./embed";
import { EXPORT_ROUTES, exportTabRequestSchema } from "./export";
import { DIAGRAM_ROUTES, DIAGRAM_TOOL_BY_ROUTE } from "./diagram";
import { TARGET_RELATIONS } from "./geometry";
import { CHANGES_ROUTES } from "./changes-since";
import { FILE_CARD_ROUTES } from "./file-card";
import { UNDO_REPLY_ROUTES } from "./undo-reply";
import {
  AGENT_STATES,
  AUTHORS,
  agentStatusSchema,
  removedItemSchema,
} from "./marks";

export const BOARD_ROLES = ["owner", "edit", "view", "agent"] as const;
export type BoardRole = (typeof BOARD_ROLES)[number];

// Primitives ---------------------------------------------------------------------------------

/** Page-space point. */
export const pointSchema = z.object({ x: z.number(), y: z.number() });
/** Page-space axis-aligned box. Responses round every field to an integer. */
export const boundsSchema = z.object({
  x: z.number(),
  y: z.number(),
  w: z.number().nonnegative(),
  h: z.number().nonnegative(),
});

/** Every id on the wire is a full tldraw shape id such as `shape:3fJx9`. */
export const shapeIdSchema = z.string().refine((value) => isShapeId(value), {
  message: 'expected a shape id like "shape:abc123"',
});
export const shapeIdListSchema = z
  .array(shapeIdSchema)
  .min(1)
  .max(MAX_IDS_PER_REQUEST);

export const colorSchema = z.enum(DefaultColorStyle.values);
export const cardColorSchema = z.enum(AGENT_CARD_COLORS);

export const itemKindSchema = z.enum(ITEM_KINDS);

/** What every creating or editing route returns per shape, so the agent can chain calls. */
export const itemRefSchema = z.object({
  id: z.string(),
  kind: itemKindSchema,
  bounds: boundsSchema,
});

// Errors -------------------------------------------------------------------------------------

export const ERROR_CODES = [
  "bad_request",
  "unauthorized",
  "forbidden",
  "protected_shape",
  "sync_conflict",
  "not_found",
  "method_not_allowed",
  "payload_too_large",
  "unsupported_media_type",
  "invalid_record",
  "internal",
  "no_tab",
  "tab_timeout",
  "rate_limited",
] as const;
export type ErrorCode = (typeof ERROR_CODES)[number];

/**
 * - bad_request: body/query failed its zod schema; `details.issues` lists `{path, message}`.
 * - unauthorized: missing or wrong bearer token / session cookie.
 * - forbidden: Host/Origin rejected, or `path` outside the allowed directories.
 * - protected_shape: the route would change human-authored shapes without `force`; `details.ids`.
 * - not_found: unknown shape ids (`details.ids`), batch, asset file or screenshot request.
 * - invalid_record: the change produced a record tldraw's schema rejects, or a prop that the
 *   shape kind lacks (e.g. `text` on an image); `details.ids` when known.
 * - no_tab: a screenshot needs a connected board tab and none is open.
 * - tab_timeout: the tab did not answer a screenshot request within SCREENSHOT_TIMEOUT_MS.
 * - rate_limited: a hosted board refused a Send or answer over the per-user limit.
 */
export const ERROR_STATUS = {
  bad_request: 400,
  unauthorized: 401,
  forbidden: 403,
  protected_shape: 403,
  sync_conflict: 409,
  not_found: 404,
  method_not_allowed: 405,
  payload_too_large: 413,
  unsupported_media_type: 415,
  invalid_record: 422,
  internal: 500,
  no_tab: 503,
  tab_timeout: 504,
  rate_limited: 429,
} as const satisfies Record<ErrorCode, number>;

/** Body of every non-2xx response. */
export const apiErrorSchema = z.object({
  error: z.object({
    code: z.enum(ERROR_CODES),
    message: z.string(),
    details: z.unknown().optional(),
  }),
});
export type ApiError = z.infer<typeof apiErrorSchema>;

export function apiError(
  code: ErrorCode,
  message: string,
  details?: unknown,
): ApiError {
  return details === undefined
    ? { error: { code, message } }
    : { error: { code, message, details } };
}

// Discovery and session ----------------------------------------------------------------------

/** `.sidecanvas/server.json`. Written by `serve` once it listens; removed on clean shutdown. */
export const serverInfoSchema = z.object({
  port: z.number().int().min(1).max(65535),
  pid: z.number().int().positive(),
  /** Bearer token for /api/*, 64 hex chars, new on every start. */
  token: z.string().min(32),
  /** The sidecanvas package version. */
  version: z.string(),
  /** Absolute path of the board root (the repo). */
  root: z.string(),
  /** ISO 8601. */
  startedAt: z.string(),
});
export type ServerInfo = z.infer<typeof serverInfoSchema>;

export const healthResponseSchema = z.object({
  ok: z.literal(true),
  app: z.literal(APP_NAME),
  version: z.string(),
  apiVersion: z.number().int(),
  pid: z.number().int(),
  startedAt: z.string(),
});

/** Web bootstrap. Also sets the session cookie, so the tab can call /api/* without the token. */
export const sessionResponseSchema = z.object({
  app: z.literal(APP_NAME),
  version: z.string(),
  apiVersion: z.number().int(),
  board: z.object({ name: z.string() }),
  /** From SIDECANVAS_TLDRAW_LICENSE_KEY / --tldraw-license-key; null means tldraw's default terms. */
  tldrawLicenseKey: z.string().nullable(),
});
export type SessionResponse = z.infer<typeof sessionResponseSchema>;

// Status -------------------------------------------------------------------------------------

export const statusResponseSchema = z.object({
  board: z.object({ name: z.string(), root: z.string() }),
  /** Newest batch number; 0 before the first Send. */
  cursor: z.number().int().nonnegative(),
  /** Newest batch handed out by GET /api/marks or a cursor-less GET /api/wait. */
  delivered: z.number().int().nonnegative(),
  counts: z.object({
    items: z.number().int().nonnegative(),
    human: z.number().int().nonnegative(),
    agent: z.number().int().nonnegative(),
    marks: z.object({
      draft: z.number().int().nonnegative(),
      open: z.number().int().nonnegative(),
      resolved: z.number().int().nonnegative(),
    }),
  }),
  agent: agentStatusSchema,
  /** Board tabs with a live socket (session.isConnected), not lingering sessions. */
  tabs: z.number().int().nonnegative(),
  /** Open GET /api/wait requests. */
  waiters: z.number().int().nonnegative(),
});
export type StatusResponse = z.infer<typeof statusResponseSchema>;

// Marks as the agent reads them --------------------------------------------------------------

export const targetViewSchema = z.object({
  id: z.string(),
  relation: z.enum(TARGET_RELATIONS),
  kind: itemKindSchema,
  author: z.enum(AUTHORS),
  /** e.g. `card "Option B: two columns"` or `geo ellipse`. */
  summary: z.string(),
});
export type TargetView = z.infer<typeof targetViewSchema>;

export const markViewSchema = z.object({
  untrusted: z.boolean().optional(),
  id: z.string(),
  kind: itemKindSchema,
  author: z.literal("human"),
  /** Plain text ('' for strokes and images without alt text). */
  text: z.string(),
  /** Geo outline name for `geo` marks. */
  detail: z.string().optional(),
  /** For draw/highlight marks: how the stroke was classified. */
  stroke: z.enum(["closed", "open"]).optional(),
  bounds: boundsSchema,
  status: z.enum(["open", "resolved"]),
  batch: z.number().int().positive(),
  resolution: z.string().optional(),
  /** The frame (section) the mark sits in, if any. */
  parent: z.object({ id: z.string(), summary: z.string() }).optional(),
  /** What the mark refers to, strongest first; empty when it points at nothing. */
  targets: z.array(targetViewSchema),
});
export type MarkView = z.infer<typeof markViewSchema>;

export const batchViewSchema = z.object({
  untrusted: z.boolean().optional(),
  batch: z.number().int().positive(),
  sentAt: z.string(),
  marks: z.array(markViewSchema),
  /** Shapes the human deleted since the previous Send (their own sent marks or agent output). */
  removed: z.array(removedItemSchema),
  /** Union of the marks' and their targets' bounds: the area worth a screenshot. Null when empty. */
  region: boundsSchema.nullable(),
  ...askBatchFields,
  ...checklistBatchFields,
});
export type BatchView = z.infer<typeof batchViewSchema>;

// Board outline ------------------------------------------------------------------------------

export const boardItemSchema = z.object({
  id: z.string(),
  kind: itemKindSchema,
  author: z.enum(AUTHORS),
  /** Omitted when the shape has no text. */
  text: z.string().optional(),
  detail: z.string().optional(),
  bounds: boundsSchema,
  /** Id of the frame or group this shape sits in. */
  parent: z.string().optional(),
  /** Present on human marks that are not drafts. */
  mark: z
    .object({
      status: z.enum(["open", "resolved"]),
      batch: z.number().int().positive(),
      resolution: z.string().optional(),
    })
    .optional(),
  /** Arrows: the shapes their ends are bound to. */
  from: z.string().optional(),
  to: z.string().optional(),
  /** Agent cards: the shape the card answers. */
  replyTo: z.string().optional(),
  color: z.string().optional(),
});
export type BoardItem = z.infer<typeof boardItemSchema>;

// Agent activity -----------------------------------------------------------------------------

/**
 * Routes the server records as an ActivityAction on success, by MCP tool name, whether the call
 * came from MCP or the CLI. `wait` only when it delivers a batch.
 */
export const ACTIVITY_TOOL_BY_ROUTE = {
  wait: "wait_for_marks",
  marks: "read_marks",
  cards: "add_card",
  images: "add_image",
  connect: "connect",
  updateShapes: "update_shape",
  moveShapes: "move_shapes",
  deleteShapes: "delete_shapes",
  sections: "group_section",
  draw: "draw",
  resolve: "resolve_marks",
  ...DIAGRAM_TOOL_BY_ROUTE,
  ...ASK_TOOL_BY_ROUTE,
  ...CHECKLIST_TOOL_BY_ROUTE,
  ...EMBED_TOOL_BY_ROUTE,
} as const;
export const ACTIVITY_TOOLS = Object.values(ACTIVITY_TOOL_BY_ROUTE);
export type ActivityTool = (typeof ACTIVITY_TOOLS)[number];

/** queued: sent, not touched yet. working: the agent focused it or wrote about it. done: resolved. */
export const QUEUE_STATUSES = ["queued", "working", "done"] as const;
export type QueueStatus = (typeof QUEUE_STATUSES)[number];

export const thinkingNoteSchema = z.object({
  /** ISO 8601. */
  at: z.string(),
  text: z.string(),
});
export type ThinkingNote = z.infer<typeof thinkingNoteSchema>;

/** One agent request the server recorded after it succeeded. */
export const activityActionSchema = z.object({
  /** Unique and increasing for the life of the server process. */
  id: z.string(),
  at: z.string(),
  /** `AgentActivity.batch` when the action ran. */
  batch: z.number().int().positive().nullable(),
  tool: z.enum(ACTIVITY_TOOLS),
  /** One line, e.g. `card "the server saves"` or `2 marks in batch 5`. */
  summary: z.string(),
  /** Shapes the action created, changed, deleted or read; the timeline zooms to them. */
  shapeIds: z.array(z.string()),
  /** Sent marks (open or resolved) the action relates to. */
  markIds: z.array(z.string()),
});
export type ActivityAction = z.infer<typeof activityActionSchema>;

export const queueItemSchema = z.object({
  markId: z.string(),
  batch: z.number().int().positive(),
  status: z.enum(QUEUE_STATUSES),
  /** 1-based pin number: by batch, then the batch's board order. */
  order: z.number().int().positive(),
  /** e.g. `note "make step 3 clearer?"`. */
  summary: z.string(),
});
export type QueueItem = z.infer<typeof queueItemSchema>;

/** Live, in-memory picture of what the agent is doing. Reset when the server restarts. */
export const agentActivitySchema = z.object({
  /** Increases on every change and restarts at 0 with the server. */
  rev: z.number().int().nonnegative(),
  /** Same as `StatusResponse.agent.state`. */
  state: z.enum(AGENT_STATES),
  /** Same as `StatusResponse.agent.text`. */
  step: z.string().nullable(),
  /** The shape the agent's cursor sits at. */
  focus: z.string().nullable(),
  /** Newest batch handed to the agent by GET /api/wait or GET /api/marks; null before any. */
  batch: z.number().int().positive().nullable(),
  /** ISO 8601 start of the current working stretch; null unless `state` is working. */
  startedAt: z.string().nullable(),
  /** Last request made with the bearer token (MCP, CLI, monitor); null since the server started. */
  seenAt: z.string().nullable(),
  /** Oldest first. */
  thinking: z.array(thinkingNoteSchema).max(MAX_THINKING_NOTES),
  /** Oldest first. */
  actions: z.array(activityActionSchema).max(MAX_ACTIVITY_ACTIONS),
  /** Ascending `order`. */
  queue: z.array(queueItemSchema),
});
export type AgentActivity = z.infer<typeof agentActivitySchema>;

// Shared query helpers -----------------------------------------------------------------------

const intParam = (min: number, max: number) =>
  z
    .string()
    .regex(/^\d+$/, "expected a non-negative integer")
    .transform(Number)
    .pipe(z.number().int().min(min).max(max));

/** `x,y,w,h` in page space. */
export const boundsParamSchema = z
  .string()
  .transform((value) => value.split(",").map((part) => Number(part.trim())))
  .pipe(
    z.tuple([
      z.number(),
      z.number(),
      z.number().nonnegative(),
      z.number().nonnegative(),
    ]),
  )
  .transform(([x, y, w, h]) => ({ x, y, w, h }));

/** Comma-separated shape ids. */
export const idsParamSchema = z
  .string()
  .transform((value) =>
    value
      .split(",")
      .map((id) => id.trim())
      .filter((id) => id.length > 0),
  )
  .pipe(shapeIdListSchema);

export function formatBoundsParam(b: z.input<typeof boundsSchema>): string {
  return `${b.x},${b.y},${b.w},${b.h}`;
}

/** Builds `?a=1&b=2`, skipping undefined values; '' when nothing is set. */
export function buildQuery(
  params: Readonly<Record<string, string | number | undefined>>,
): string {
  const pairs = Object.entries(params)
    .filter(
      (entry): entry is [string, string | number] => entry[1] !== undefined,
    )
    .map(
      ([key, value]) =>
        `${encodeURIComponent(key)}=${encodeURIComponent(String(value))}`,
    );
  return pairs.length > 0 ? `?${pairs.join("&")}` : "";
}

// Route payloads -----------------------------------------------------------------------------

export const sendRequestSchema = z.strictObject({
  draftIds: z.array(shapeIdSchema).max(MAX_IDS_PER_REQUEST),
  /** `draftFingerprint` of the tab's drafts, so the server can wait for their edits to sync. */
  draftFingerprint: z.string().min(1).max(16),
});
export const sendResponseSchema = z.object({
  /** The new batch number, or null when there were no drafts and no removals to send. */
  batch: z.number().int().positive().nullable(),
  marks: z.array(z.string()),
  removed: z.number().int().nonnegative(),
  cursor: z.number().int().nonnegative(),
});

export const marksQuerySchema = z.object({
  batch: intParam(1, Number.MAX_SAFE_INTEGER).optional(),
});
export const marksResponseSchema = z.object({
  cursor: z.number().int().nonnegative(),
  batches: z.array(batchViewSchema),
});

export const waitQuerySchema = z.object({
  cursor: intParam(0, Number.MAX_SAFE_INTEGER).optional(),
  timeout_s: intParam(1, Number.MAX_SAFE_INTEGER)
    .transform((value) => Math.min(value, WAIT_MAX_TIMEOUT_S))
    .default(WAIT_DEFAULT_TIMEOUT_S),
});
export const waitResponseSchema = z.discriminatedUnion("status", [
  z.object({
    status: z.literal("batch"),
    /** Pass this back as `cursor` on the next wait. */
    cursor: z.number().int().positive(),
    batch: batchViewSchema,
    /** Further batches already waiting after this one. */
    pending: z.number().int().nonnegative(),
  }),
  z.object({
    status: z.literal("timeout"),
    cursor: z.number().int().nonnegative(),
    hint: z.string(),
  }),
]);

export const boardQuerySchema = z.object({
  bounds: boundsParamSchema.optional(),
  ids: idsParamSchema.optional(),
  /** Opaque pagination token from `nextCursor`. Unrelated to the batch cursor. */
  cursor: z.string().min(1).optional(),
  limit: intParam(1, BOARD_MAX_LIMIT).default(BOARD_DEFAULT_LIMIT),
});
export const boardResponseSchema = z.object({
  /** Top to bottom, then left to right; stable between pages. */
  items: z.array(boardItemSchema),
  /** Items matching the filter across all pages. */
  total: z.number().int().nonnegative(),
  nextCursor: z.string().nullable(),
});

const screenshotOptions = {
  padding: z
    .number()
    .int()
    .min(0)
    .max(1024)
    .default(SCREENSHOT_DEFAULT_PADDING),
  maxEdge: z
    .number()
    .int()
    .min(64)
    .max(SCREENSHOT_MAX_EDGE_LIMIT)
    .default(SCREENSHOT_DEFAULT_MAX_EDGE),
  background: z.boolean().default(true),
};
/** Neither ids nor bounds: the whole current page. */
export const screenshotRequestSchema = z
  .strictObject({
    ids: shapeIdListSchema.optional(),
    bounds: boundsSchema.optional(),
    ...screenshotOptions,
  })
  .refine((r) => r.ids === undefined || r.bounds === undefined, {
    message: "pass ids or bounds, not both",
  });
const pngResultFields = {
  /** Base64 PNG without a data: prefix. */
  data: z.base64(),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  /** The page region the image shows. */
  bounds: boundsSchema,
};
export const screenshotResponseSchema = z.object({
  mimeType: z.literal("image/png"),
  ...pngResultFields,
});

export const cardsRequestSchema = z.strictObject({
  text: z.string().min(1).max(MAX_TEXT_LENGTH),
  /** The mark this card answers: placed beside it, with an arrow from the card to it. */
  replyTo: shapeIdSchema.optional(),
  /** Place beside this shape without an arrow. Ignored when `replyTo` is set. */
  near: shapeIdSchema.optional(),
  /** Explicit top-left in page space; wins over automatic placement. */
  at: pointSchema.optional(),
  color: cardColorSchema.default("blue"),
  width: z
    .number()
    .int()
    .min(160)
    .max(960)
    .default(AGENT_CARD_METRICS.defaultWidth),
  /** Draw the arrow to `replyTo`. */
  arrow: z.boolean().default(true),
});
export const cardsResponseSchema = z.object({
  card: itemRefSchema,
  arrow: itemRefSchema.nullable(),
});

/** Exactly one of path (inside the board root or an allowed dir), url (http/https) or data. */
export const imagesRequestSchema = z
  .strictObject({
    path: z.string().min(1).optional(),
    url: z.url({ protocol: /^https?$/ }).optional(),
    /** Base64 bytes without a data: prefix. */
    data: z.base64().optional(),
    /** File name shown as the asset name; defaults to the source's base name. */
    name: z.string().min(1).max(200).optional(),
    /** Text shape under the image. */
    caption: z.string().min(1).max(MAX_TEXT_LENGTH).optional(),
    replyTo: shapeIdSchema.optional(),
    near: shapeIdSchema.optional(),
    at: pointSchema.optional(),
    /** Display width in page units; height keeps the aspect ratio. Default: natural size capped at 640. */
    width: z.number().int().min(16).max(4096).optional(),
    arrow: z.boolean().default(true),
  })
  .refine(
    (r) =>
      [r.path, r.url, r.data].filter((source) => source !== undefined)
        .length === 1,
    {
      message: "pass exactly one of path, url or data",
    },
  );
export const imagesResponseSchema = z.object({
  image: itemRefSchema,
  asset: z.object({
    id: z.string(),
    src: z.string(),
    mimeType: z.enum(ALLOWED_IMAGE_MIME_TYPES),
    w: z.number().int().positive(),
    h: z.number().int().positive(),
  }),
  caption: itemRefSchema.nullable(),
  arrow: itemRefSchema.nullable(),
});

export const connectRequestSchema = z
  .strictObject({
    from: shapeIdSchema,
    to: shapeIdSchema,
    label: z.string().min(1).max(MAX_STATUS_TEXT_LENGTH).optional(),
    color: colorSchema.default("blue"),
  })
  .refine((r) => r.from !== r.to, { message: "from and to must differ" });
export const connectResponseSchema = z.object({ arrow: itemRefSchema });

export const shapeUpdateSchema = z.strictObject({
  id: shapeIdSchema,
  /** Replaces the text of notes, text, geo, arrows and cards; a frame's title. */
  text: z.string().max(MAX_TEXT_LENGTH).optional(),
  /** Cards accept only the card colors. */
  color: colorSchema.optional(),
  w: z.number().positive().optional(),
  h: z.number().positive().optional(),
});
export const patchShapesRequestSchema = z.strictObject({
  updates: z.array(shapeUpdateSchema).min(1).max(MAX_IDS_PER_REQUEST),
  /** Allow changing human-authored shapes. */
  force: z.boolean().default(false),
});
export const patchShapesResponseSchema = z.object({
  updated: z.array(itemRefSchema),
});

/** `by` shifts every shape; `to` moves the group's top-left corner, keeping relative layout. */
const moveFields = {
  ids: shapeIdListSchema,
  force: z.boolean().default(false),
};
export const moveShapesRequestSchema = z.union(
  [
    z.strictObject({ ...moveFields, by: pointSchema }),
    z.strictObject({ ...moveFields, to: pointSchema }),
  ],
  { error: "pass exactly one of by or to" },
);
export const moveShapesResponseSchema = z.object({
  moved: z.array(itemRefSchema),
});

export const deleteShapesRequestSchema = z.strictObject({
  ids: shapeIdListSchema,
  force: z.boolean().default(false),
});
export const deleteShapesResponseSchema = z.object({
  /** Every shape removed, including children of deleted frames and groups. */
  deleted: z.array(z.string()),
});

export const sectionsRequestSchema = z.strictObject({
  title: z.string().min(1).max(MAX_STATUS_TEXT_LENGTH),
  ids: shapeIdListSchema,
  padding: z.number().int().min(0).max(400).default(LAYOUT_GAP),
});
export const sectionsResponseSchema = z.object({ frame: itemRefSchema });

const drawCoordinate = z
  .number()
  .min(-MAX_DRAW_COORDINATE)
  .max(MAX_DRAW_COORDINATE);
/** Page-space `[x, y]`. */
export const drawPointSchema = z.tuple([drawCoordinate, drawCoordinate]);
const drawExtent = z.number().positive().max(MAX_DRAW_COORDINATE);

/** Every `draw` item takes these. Props a tldraw shape kind lacks (fill on a line or text) are ignored. */
const drawStyleFields = {
  color: colorSchema.default("black"),
  size: z.enum(DefaultSizeStyle.values).default("m"),
  /** `draw` is tldraw's hand-drawn look. */
  dash: z
    .enum(["draw", "solid", "dashed", "dotted"] satisfies TLDefaultDashStyle[])
    .default("draw"),
  /** Fills closed strokes, rectangles and ellipses. */
  fill: z
    .enum(["none", "semi", "solid", "pattern"] satisfies TLDefaultFillStyle[])
    .default("none"),
  opacity: z.number().min(0).max(1).default(1),
};

/**
 * One item of POST /api/draw. `stroke` becomes a tldraw draw shape (2D b64 segment, like a mouse
 * stroke), `line` a line shape, `rect`/`ellipse` geo shapes, `arrow` an unbound arrow and `text`
 * a text shape.
 */
export const drawItemSchema = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("stroke"),
    points: z.array(drawPointSchema).min(2).max(MAX_STROKE_POINTS),
    /** Joins the last point back to the first; only closed strokes take a fill. */
    closed: z.boolean().default(false),
    ...drawStyleFields,
  }),
  z.strictObject({
    type: z.literal("line"),
    from: drawPointSchema,
    to: drawPointSchema,
    ...drawStyleFields,
  }),
  z.strictObject({
    type: z.literal("rect"),
    x: drawCoordinate,
    y: drawCoordinate,
    w: drawExtent,
    h: drawExtent,
    ...drawStyleFields,
  }),
  z.strictObject({
    type: z.literal("ellipse"),
    x: drawCoordinate,
    y: drawCoordinate,
    w: drawExtent,
    h: drawExtent,
    ...drawStyleFields,
  }),
  z.strictObject({
    type: z.literal("arrow"),
    from: drawPointSchema,
    to: drawPointSchema,
    ...drawStyleFields,
  }),
  z.strictObject({
    type: z.literal("text"),
    x: drawCoordinate,
    y: drawCoordinate,
    text: z.string().min(1).max(MAX_TEXT_LENGTH),
    ...drawStyleFields,
  }),
]);
export type DrawItem = z.output<typeof drawItemSchema>;
export const drawRequestSchema = z.strictObject({
  shapes: z.array(drawItemSchema).min(1).max(MAX_DRAW_SHAPES),
  /** Puts the shapes in a frame with this title. */
  group: z.string().min(1).max(MAX_STATUS_TEXT_LENGTH).optional(),
});
export const drawResponseSchema = z.object({
  /** The new shapes, in request order. */
  ids: z.array(z.string()),
  /** Page bounds of all of them. */
  bounds: boundsSchema,
  frame: itemRefSchema.nullable(),
});

export const resolveRequestSchema = z.strictObject({
  ids: shapeIdListSchema,
  resolution: z.string().min(1).max(MAX_RESOLUTION_LENGTH),
});
export const RESOLVE_SKIP_REASONS = [
  "not_found",
  "not_a_mark",
  "draft",
] as const;
export const resolveResponseSchema = z.object({
  /** Now resolved, including ones that already were (their resolution text is replaced). */
  resolved: z.array(z.string()),
  skipped: z.array(
    z.object({ id: z.string(), reason: z.enum(RESOLVE_SKIP_REASONS) }),
  ),
});

/**
 * `listening` is derived from open waits and cannot be set. Omitted fields keep their value. An
 * omitted state becomes working when the body sets a non-null text or focus or adds thinking, and
 * idle when it is only `{text: null}`. Going idle clears focus.
 */
export const agentStatusRequestSchema = z
  .strictObject({
    state: z.enum(AGENT_STATES).exclude(["listening"]).optional(),
    /** The step line; null clears it. */
    text: z.string().max(MAX_STATUS_TEXT_LENGTH).nullable().optional(),
    /** Appended to `AgentActivity.thinking`. */
    thinking: z.string().min(1).max(MAX_THINKING_TEXT_LENGTH).optional(),
    /** Moves the agent's cursor; null hides it. An unknown id is `not_found`. */
    focus: shapeIdSchema.nullable().optional(),
  })
  .refine((r) => Object.values(r).some((value) => value !== undefined), {
    message: "pass at least one of state, text, thinking or focus",
  });
export const agentStatusResponseSchema = z.object({ agent: agentStatusSchema });

export const activityResponseSchema = z.object({
  activity: agentActivitySchema,
});

/** POST /api/assets takes the raw file as the body with its image Content-Type. */
export const assetsQuerySchema = z.object({
  name: z.string().min(1).max(200).optional(),
});
export const assetsResponseSchema = z.object({
  /** Server-relative, e.g. `/assets/9f86d081884c7d65.png`; store it as the asset's `src`. */
  src: z.string(),
  mimeType: z.enum(ALLOWED_IMAGE_MIME_TYPES),
  size: z.number().int().positive(),
});

export const screenshotResultRequestSchema = z.discriminatedUnion("ok", [
  z.strictObject({
    requestId: z.string().min(1),
    ok: z.literal(true),
    ...pngResultFields,
  }),
  z.strictObject({
    requestId: z.string().min(1),
    ok: z.literal(false),
    error: z.string(),
  }),
]);
export const okResponseSchema = z.object({ ok: z.literal(true) });

// Server -> tab custom messages (TLSocketRoom.sendCustomMessage / useSync onCustomMessageReceived)

/**
 * The tab computes the region (ids: union of their page bounds; bounds: as given; neither: the
 * current page's shapes) grown by `padding`, exports every shape on the page cropped to it with
 * `editor.toImage([], { format: 'png', bounds, background, padding: 0, pixelRatio })` where
 * `pixelRatio = min(2, maxEdge / max(region.w, region.h))`, then POSTs /api/screenshot-result.
 */
export const screenshotTabRequestSchema = z.object({
  type: z.literal("sidecanvas/screenshot"),
  requestId: z.string().min(1),
  ids: z.array(z.string()).nullable(),
  bounds: boundsSchema.nullable(),
  padding: z.number().int().nonnegative(),
  maxEdge: z.number().int().positive(),
  background: z.boolean(),
});
/** Sent to every connected tab, ACTIVITY_PUSH_DELAY_MS after the first change it carries. */
export const activityTabMessageSchema = z.object({
  type: z.literal("sidecanvas/activity"),
  activity: agentActivitySchema,
});
export const serverToTabMessageSchema = z.discriminatedUnion("type", [
  screenshotTabRequestSchema,
  exportTabRequestSchema,
  activityTabMessageSchema,
]);
export type ScreenshotTabRequest = z.infer<typeof screenshotTabRequestSchema>;
export type ActivityTabMessage = z.infer<typeof activityTabMessageSchema>;

// Route table --------------------------------------------------------------------------------

export type HttpMethod = "GET" | "POST" | "PATCH" | "DELETE";

export type RouteDef = {
  method: HttpMethod;
  path: string;
  /**
   * none: open (Host/Origin checks still apply). session: Bearer token or the session cookie.
   */
  auth: "none" | "session";
  /** Who may call the route on a hosted board. The local server has a single user. */
  roles: readonly BoardRole[];
  query: z.ZodType<unknown, Record<string, string | undefined>> | null;
  body: z.ZodType | null;
  /** Null for routes that answer with bytes instead of JSON. */
  response: z.ZodType | null;
};

/** Every HTTP route. JSON bodies use `Content-Type: application/json`. */
export const API = {
  health: {
    method: "GET",
    path: "/api/health",
    auth: "none",
    roles: BOARD_ROLES,
    query: null,
    body: null,
    response: healthResponseSchema,
  },
  session: {
    method: "GET",
    path: "/api/session",
    auth: "none",
    roles: BOARD_ROLES,
    query: null,
    body: null,
    response: sessionResponseSchema,
  },
  status: {
    method: "GET",
    path: "/api/status",
    auth: "session",
    roles: BOARD_ROLES,
    query: null,
    body: null,
    response: statusResponseSchema,
  },
  send: {
    method: "POST",
    path: "/api/send",
    auth: "session",
    roles: ["owner", "edit"],
    query: null,
    body: sendRequestSchema,
    response: sendResponseSchema,
  },
  marks: {
    method: "GET",
    path: "/api/marks",
    auth: "session",
    roles: ["agent"],
    query: marksQuerySchema,
    body: null,
    response: marksResponseSchema,
  },
  wait: {
    method: "GET",
    path: "/api/wait",
    auth: "session",
    roles: ["agent"],
    query: waitQuerySchema,
    body: null,
    response: waitResponseSchema,
  },
  board: {
    method: "GET",
    path: "/api/board",
    auth: "session",
    roles: ["agent"],
    query: boardQuerySchema,
    body: null,
    response: boardResponseSchema,
  },
  screenshot: {
    method: "POST",
    path: "/api/screenshot",
    auth: "session",
    roles: ["agent"],
    query: null,
    body: screenshotRequestSchema,
    response: screenshotResponseSchema,
  },
  screenshotResult: {
    method: "POST",
    path: "/api/screenshot-result",
    auth: "session",
    roles: ["owner", "edit", "view"],
    query: null,
    body: screenshotResultRequestSchema,
    response: okResponseSchema,
  },
  cards: {
    method: "POST",
    path: "/api/cards",
    auth: "session",
    roles: ["agent"],
    query: null,
    body: cardsRequestSchema,
    response: cardsResponseSchema,
  },
  images: {
    method: "POST",
    path: "/api/images",
    auth: "session",
    roles: ["agent"],
    query: null,
    body: imagesRequestSchema,
    response: imagesResponseSchema,
  },
  connect: {
    method: "POST",
    path: "/api/connect",
    auth: "session",
    roles: ["agent"],
    query: null,
    body: connectRequestSchema,
    response: connectResponseSchema,
  },
  updateShapes: {
    method: "PATCH",
    path: "/api/shapes",
    auth: "session",
    roles: ["agent"],
    query: null,
    body: patchShapesRequestSchema,
    response: patchShapesResponseSchema,
  },
  moveShapes: {
    method: "POST",
    path: "/api/shapes/move",
    auth: "session",
    roles: ["agent"],
    query: null,
    body: moveShapesRequestSchema,
    response: moveShapesResponseSchema,
  },
  deleteShapes: {
    method: "DELETE",
    path: "/api/shapes",
    auth: "session",
    roles: ["agent"],
    query: null,
    body: deleteShapesRequestSchema,
    response: deleteShapesResponseSchema,
  },
  sections: {
    method: "POST",
    path: "/api/sections",
    auth: "session",
    roles: ["agent"],
    query: null,
    body: sectionsRequestSchema,
    response: sectionsResponseSchema,
  },
  draw: {
    method: "POST",
    path: "/api/draw",
    auth: "session",
    roles: ["agent"],
    query: null,
    body: drawRequestSchema,
    response: drawResponseSchema,
  },
  ...DIAGRAM_ROUTES,
  ...ASK_ROUTES,
  ...CHECKLIST_ROUTES,
  ...CHANGES_ROUTES,
  ...UNDO_REPLY_ROUTES,
  ...FILE_CARD_ROUTES,
  ...EMBED_ROUTES,
  ...EXPORT_ROUTES,
  resolve: {
    method: "POST",
    path: "/api/resolve",
    auth: "session",
    roles: ["agent"],
    query: null,
    body: resolveRequestSchema,
    response: resolveResponseSchema,
  },
  agentStatus: {
    method: "POST",
    path: "/api/agent-status",
    auth: "session",
    roles: ["agent"],
    query: null,
    body: agentStatusRequestSchema,
    response: agentStatusResponseSchema,
  },
  activity: {
    method: "GET",
    path: "/api/activity",
    auth: "session",
    roles: BOARD_ROLES,
    query: null,
    body: null,
    response: activityResponseSchema,
  },
  uploadAsset: {
    method: "POST",
    path: "/api/assets",
    auth: "session",
    roles: ["owner", "edit", "agent"],
    query: assetsQuerySchema,
    body: null,
    response: assetsResponseSchema,
  },
  getAsset: {
    method: "GET",
    path: "/assets/:file",
    auth: "session",
    roles: BOARD_ROLES,
    query: null,
    body: null,
    response: null,
  },
} as const satisfies Record<string, RouteDef>;

export type RouteName = keyof typeof API;

type Api = typeof API;
type SchemaOf<
  K extends RouteName,
  F extends "query" | "body" | "response",
> = Api[K][F];

/** What a client sends (defaults still optional). */
export type ApiBody<K extends RouteName> =
  SchemaOf<K, "body"> extends z.ZodType ? z.input<SchemaOf<K, "body">> : never;
/** What the server works with after parsing (defaults applied). */
export type ParsedBody<K extends RouteName> =
  SchemaOf<K, "body"> extends z.ZodType ? z.output<SchemaOf<K, "body">> : never;
export type ParsedQuery<K extends RouteName> =
  SchemaOf<K, "query"> extends z.ZodType
    ? z.output<SchemaOf<K, "query">>
    : never;
export type ApiResponse<K extends RouteName> =
  SchemaOf<K, "response"> extends z.ZodType
    ? z.output<SchemaOf<K, "response">>
    : never;

export type SendRequest = ApiBody<"send">;
export type SendResponse = ApiResponse<"send">;
export type MarksResponse = ApiResponse<"marks">;
export type WaitResponse = ApiResponse<"wait">;
export type BoardResponse = ApiResponse<"board">;
export type ScreenshotResponse = ApiResponse<"screenshot">;
export type ScreenshotResultRequest = ApiBody<"screenshotResult">;
export type CardsResponse = ApiResponse<"cards">;
export type ImagesResponse = ApiResponse<"images">;
export type ConnectResponse = ApiResponse<"connect">;
export type PatchShapesResponse = ApiResponse<"updateShapes">;
export type MoveShapesResponse = ApiResponse<"moveShapes">;
export type DeleteShapesResponse = ApiResponse<"deleteShapes">;
export type SectionsResponse = ApiResponse<"sections">;
export type DrawResponse = ApiResponse<"draw">;
export type ResolveResponse = ApiResponse<"resolve">;
export type AgentStatusResponse = ApiResponse<"agentStatus">;
export type ActivityResponse = ApiResponse<"activity">;
export type AssetsResponse = ApiResponse<"uploadAsset">;
export type ItemRef = z.infer<typeof itemRefSchema>;
export type WireBounds = z.infer<typeof boundsSchema>;

/** `/assets/<file>` for a stored asset file name. */
export function assetPath(file: string): string {
  return `${ASSETS_URL_PREFIX}${file}`;
}

/** Status text the MCP tool and CLI return on a wait timeout. */
export const WAIT_TIMEOUT_HINT =
  "No new marks yet. Call wait again with the same cursor.";
