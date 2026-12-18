import { isAbsolute, resolve } from "node:path";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { RequestHandlerExtra } from "@modelcontextprotocol/sdk/shared/protocol.js";
import type {
  CallToolResult,
  ServerNotification,
  ServerRequest,
} from "@modelcontextprotocol/sdk/types.js";
import * as z from "zod";
import type { BoardClient } from "../client";
import type { BoardConnection } from "../connection";
import { BoardApiError, BoardUnreachableError, errorMessage } from "../errors";
import { registerInteractiveTools } from "./checklist";
import { registerDiagramTools } from "./diagram";
import { registerEmbedTools } from "./embed";
import { registerExportTool } from "./export";
import { registerGenerateImageTool } from "./generate-image";
import { alsoChangedLine, registerTurnTools } from "./turn-tools";
import {
  additive,
  describeError,
  failure,
  guard,
  json,
  readOnly,
  shapeId,
} from "./common";
import { AGENT_CARD_METRICS } from "@sidecanvas/shared/agent-card";
import {
  API,
  type BatchView,
  type BoardItem,
  boundsSchema,
  cardColorSchema,
  colorSchema,
  drawItemSchema,
  type MarksResponse,
  formatBoundsParam,
  moveShapesRequestSchema,
  pointSchema,
  type ScreenshotResponse,
  shapeIdListSchema,
  shapeIdSchema,
  type WireBounds,
} from "@sidecanvas/shared/api";
import {
  BOARD_MAX_LIMIT,
  LAYOUT_GAP,
  MAX_DRAW_SHAPES,
  MAX_RESOLUTION_LENGTH,
  MAX_STATUS_TEXT_LENGTH,
  MAX_TEXT_LENGTH,
  MAX_THINKING_TEXT_LENGTH,
  SCREENSHOT_DEFAULT_MAX_EDGE,
  SCREENSHOT_DEFAULT_PADDING,
  SCREENSHOT_MAX_EDGE_LIMIT,
  WAIT_DEFAULT_TIMEOUT_S,
  WAIT_HEARTBEAT_MS,
  WAIT_MAX_TIMEOUT_S,
} from "@sidecanvas/shared/constants";
import { truncateText } from "@sidecanvas/shared/describe";
import { unionBounds } from "@sidecanvas/shared/geometry";

type Extra = RequestHandlerExtra<ServerRequest, ServerNotification>;

/** Claude Code writes tool text above 50,000 characters to a file instead of showing it. */
const MAX_TOOL_TEXT_CHARS = 45_000;
const BOARD_TOOL_DEFAULT_LIMIT = 80;
const BOARD_ITEM_TEXT_LENGTH = 400;

const AFTER_BATCH =
  "For each mark: set_status({focus: <mark id>, text: <short step>}), reply on the board (add_card with reply_to, draw, add_image, connect) and resolve_marks it. Then set_status({}) and call wait_for_marks again.";

const forceFlag = z
  .boolean()
  .optional()
  .describe(
    "Also change human-authored shapes. Only when the human asked you to. Default false.",
  );

function pngContent(
  shot: ScreenshotResponse,
): CallToolResult["content"][number] {
  return { type: "image", data: shot.data, mimeType: shot.mimeType };
}

/** Sends MCP progress while a long-poll is open, when the client asked for progress. */
function startProgress(extra: Extra, totalS: number): () => void {
  const { _meta: metadata } = extra;
  const progressToken = metadata?.progressToken;
  if (progressToken === undefined) return () => undefined;
  const started = Date.now();
  const timer = setInterval(() => {
    extra
      .sendNotification({
        method: "notifications/progress",
        params: {
          progressToken,
          progress: Math.round((Date.now() - started) / 1000),
          total: totalS,
          message: "Waiting for the human to press Send on the board",
        },
      })
      .catch((error: unknown) => {
        process.stderr.write(
          `sidecanvas mcp: progress notification failed: ${errorMessage(error)}\n`,
        );
      });
  }, WAIT_HEARTBEAT_MS);
  return () => clearInterval(timer);
}

/** Keeps as many whole batches as fit the output budget; the rest are named for a follow-up call. */
function fitBatches(batches: readonly BatchView[]) {
  const shown: BatchView[] = [];
  const omitted: number[] = [];
  let size = 0;
  for (const batch of batches) {
    const batchSize = JSON.stringify(batch).length;
    if (shown.length > 0 && size + batchSize > MAX_TOOL_TEXT_CHARS) {
      omitted.push(batch.batch);
      continue;
    }
    shown.push(batch);
    size += batchSize;
  }
  return { shown, omitted };
}

function compactItem(item: BoardItem): BoardItem {
  return item.text === undefined
    ? item
    : { ...item, text: truncateText(item.text, BOARD_ITEM_TEXT_LENGTH) };
}

async function screenshotOrNote(
  client: BoardClient,
  bounds: WireBounds,
  signal: AbortSignal,
): Promise<{ shot: ScreenshotResponse } | { note: string }> {
  try {
    return { shot: await client.screenshot({ bounds }, signal) };
  } catch (error) {
    if (error instanceof BoardApiError) return { note: describeError(error) };
    throw error;
  }
}

type MarkReadResult = MarksResponse & {
  next: string;
  omitted?: { batches: number[]; hint: string };
  screenshot?: { bounds: WireBounds } | { unavailable: string };
};

async function readMarks(
  connection: BoardConnection,
  args: { batch?: number; screenshot?: boolean },
  signal: AbortSignal,
): Promise<CallToolResult> {
  return connection.run(async (client) => {
    const response = await client.request(API.marks, {
      query: { batch: args.batch },
      signal,
    });
    if (response.batches.length === 0) {
      return json({
        cursor: response.cursor,
        batches: [],
        hint: "No open marks. Call wait_for_marks to wait for the next Send.",
      });
    }
    const { shown, omitted } = fitBatches(response.batches);
    const result: MarkReadResult = {
      cursor: response.cursor,
      batches: shown,
      next: AFTER_BATCH,
    };
    if (omitted.length > 0) {
      result.omitted = {
        batches: omitted,
        hint: "Too much to show at once; call read_marks({batch}) for each of these.",
      };
    }
    const region = unionBounds(
      shown
        .map((batch) => batch.region)
        .filter((r): r is WireBounds => r !== null),
    );
    let shot: ScreenshotResponse | null = null;
    if (args.screenshot !== false && region !== null) {
      const outcome = await screenshotOrNote(client, region, signal);
      if ("shot" in outcome) {
        shot = outcome.shot;
        result.screenshot = { bounds: shot.bounds };
      } else {
        result.screenshot = { unavailable: outcome.note };
      }
    }
    const text = { type: "text", text: JSON.stringify(result) } as const;
    return { content: shot === null ? [text] : [text, pngContent(shot)] };
  });
}

async function waitForMarks(
  connection: BoardConnection,
  args: { cursor?: number; timeout_s?: number },
  extra: Extra,
): Promise<CallToolResult> {
  const timeoutS = Math.min(
    Math.max(args.timeout_s ?? WAIT_DEFAULT_TIMEOUT_S, 1),
    WAIT_MAX_TIMEOUT_S,
  );
  const stopProgress = startProgress(extra, timeoutS);
  const wait = async (client: BoardClient) => {
    const response = await client.wait(
      { cursor: args.cursor, timeoutS },
      extra.signal,
    );
    const also =
      response.status === "batch"
        ? await alsoChangedLine(client, response.batch, extra.signal)
        : undefined;
    return { response, also };
  };
  try {
    let result: Awaited<ReturnType<typeof wait>>;
    try {
      result = await connection.run(wait);
    } catch (error) {
      // The server restarted mid-poll: nothing was delivered, so poll the new one.
      const restarted =
        error instanceof BoardUnreachableError && error.reason === "broken";
      if (!restarted || extra.signal.aborted) throw error;
      connection.reset();
      result = await connection.run(wait);
    }
    const { response, also } = result;
    if (response.status === "timeout") {
      return json({
        status: "timeout",
        cursor: response.cursor,
        hint:
          args.cursor === undefined
            ? "No new marks yet. Call wait_for_marks again."
            : `No new marks yet. Call wait_for_marks again with {"cursor": ${response.cursor}}.`,
      });
    }
    return json({
      status: "batch",
      cursor: response.cursor,
      pending: response.pending,
      batch: response.batch,
      also_changed: also,
      next: `${AFTER_BATCH} Call read_marks({"batch": ${response.batch.batch}}) first if you want a screenshot of the area.${
        response.pending > 0
          ? ` ${response.pending} more batch(es) are already waiting: wait_for_marks returns them at once.`
          : ""
      }`,
    });
  } finally {
    stopProgress();
  }
}

export function registerTools(
  server: McpServer,
  connection: BoardConnection,
): void {
  server.registerTool(
    "wait_for_marks",
    {
      title: "Wait for the human to press Send",
      description:
        'Blocks until the human presses Send on the board, then returns that batch of marks (notes, pen circles, cross-outs, arrows, images) with their text, bounds and targets. Returns {"status":"timeout"} after timeout_s with nothing new: just call it again. Call it with no cursor: it resumes after the last batch you received. Call it again after you have replied to and resolved each batch.',
      inputSchema: {
        cursor: z
          .number()
          .int()
          .nonnegative()
          .optional()
          .describe(
            "Return the first batch after this batch number instead of resuming after the last delivered one. Usually omit.",
          ),
        timeout_s: z
          .number()
          .int()
          .positive()
          .optional()
          .describe(
            `Seconds to wait before returning a timeout. Default ${WAIT_DEFAULT_TIMEOUT_S}, maximum ${WAIT_DEFAULT_TIMEOUT_S} on linked boards or ${WAIT_MAX_TIMEOUT_S} locally. Keep it under your client's tool timeout.`,
          ),
      },
      annotations: readOnly,
    },
    (args, extra) => guard(() => waitForMarks(connection, args, extra)),
  );

  server.registerTool(
    "read_marks",
    {
      title: "Read open marks",
      description:
        "Returns every batch that still has open marks (or one batch with `batch`), each mark with its text, kind, bounds, frame, and targets: what it circles, crosses out, points at, overlaps or sits near, strongest first. Adds one PNG of the marked area when a board tab is open. Work through the marks one at a time: set_status with focus on the mark and a short step, reply, then resolve_marks.",
      inputSchema: {
        batch: z
          .number()
          .int()
          .positive()
          .optional()
          .describe(
            "One batch number, with its marks in any status. Omit for all open marks.",
          ),
        screenshot: z
          .boolean()
          .optional()
          .describe("Include a PNG of the marked area. Default true."),
      },
      annotations: readOnly,
    },
    (args, extra) => guard(() => readMarks(connection, args, extra.signal)),
  );

  server.registerTool(
    "get_board",
    {
      title: "Outline the board",
      description: `A compact outline of shapes on the board, top to bottom then left to right: id, kind, author (human or agent), text, bounds, frame, mark status, arrow ends (from/to) and the mark a card answers (replyTo). Long texts are shortened. Paginated: pass nextCursor back as cursor. Filter with bounds (a page-space box) and/or ids.`,
      inputSchema: {
        bounds: boundsSchema
          .optional()
          .describe(
            "Only shapes intersecting this page-space box {x, y, w, h}.",
          ),
        ids: shapeIdListSchema.optional().describe("Only these shapes."),
        cursor: z
          .string()
          .min(1)
          .optional()
          .describe("nextCursor from the previous page. Not the batch cursor."),
        limit: z
          .number()
          .int()
          .min(1)
          .max(BOARD_MAX_LIMIT)
          .optional()
          .describe(`Items per page. Default ${BOARD_TOOL_DEFAULT_LIMIT}.`),
      },
      annotations: readOnly,
    },
    (args, extra) =>
      guard(() =>
        connection.run(async (client) => {
          let limit = args.limit ?? BOARD_TOOL_DEFAULT_LIMIT;
          for (;;) {
            const page = await client.request(API.board, {
              query: {
                bounds:
                  args.bounds === undefined
                    ? undefined
                    : formatBoundsParam(args.bounds),
                ids: args.ids?.join(","),
                cursor: args.cursor,
                limit,
              },
              signal: extra.signal,
            });
            const text = JSON.stringify({
              total: page.total,
              nextCursor: page.nextCursor,
              items: page.items.map(compactItem),
            });
            if (text.length <= MAX_TOOL_TEXT_CHARS || limit === 1) {
              return { content: [{ type: "text", text }] };
            }
            limit = Math.max(1, Math.floor(limit / 2));
          }
        }),
      ),
  );

  server.registerTool(
    "screenshot",
    {
      title: "Screenshot the board",
      description:
        "A PNG of part of the board, rendered by the open board tab: the union of `ids`, or a page-space `bounds` box, or (with neither) the whole page. Fails with no_tab when no board tab is open.",
      inputSchema: {
        ids: shapeIdListSchema.optional().describe("Frame these shapes."),
        bounds: boundsSchema
          .optional()
          .describe("Frame this page-space box {x, y, w, h}."),
        padding: z
          .number()
          .int()
          .min(0)
          .max(1024)
          .optional()
          .describe(
            `Page units around the region. Default ${SCREENSHOT_DEFAULT_PADDING}.`,
          ),
        max_edge: z
          .number()
          .int()
          .min(64)
          .max(SCREENSHOT_MAX_EDGE_LIMIT)
          .optional()
          .describe(
            `Longest image edge in pixels. Default ${SCREENSHOT_DEFAULT_MAX_EDGE}; bigger images cost more tokens.`,
          ),
      },
      annotations: readOnly,
    },
    (args, extra) =>
      guard(async () => {
        if (args.ids !== undefined && args.bounds !== undefined) {
          return failure("Pass ids or bounds, not both.");
        }
        const shot = await connection.run((client) =>
          client.screenshot(
            {
              ids: args.ids,
              bounds: args.bounds,
              padding: args.padding,
              maxEdge: args.max_edge,
            },
            extra.signal,
          ),
        );
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify({
                bounds: shot.bounds,
                width: shot.width,
                height: shot.height,
              }),
            },
            pngContent(shot),
          ],
        };
      }),
  );

  server.registerTool(
    "add_card",
    {
      title: "Add a reply card",
      description:
        'Adds a ✦ agent card. With reply_to (a mark id) it is placed beside that mark without overlapping anything, with an arrow to it: the normal way to answer a mark. Your cursor moves to the mark. Text supports **bold**, `code`, "- " bullets and blank-line paragraphs; keep it short. Returns the card and arrow ids and bounds.',
      inputSchema: {
        text: z
          .string()
          .min(1)
          .max(MAX_TEXT_LENGTH)
          .describe("What the card says."),
        reply_to: shapeId("The mark this card answers.").optional(),
        near: shapeId(
          "Place beside this shape, without an arrow. Ignored with reply_to.",
        ).optional(),
        at: pointSchema
          .optional()
          .describe("Explicit top-left {x, y} in page space."),
        color: cardColorSchema.optional().describe("Default blue."),
        width: z
          .number()
          .int()
          .min(160)
          .max(960)
          .optional()
          .describe(`Card width. Default ${AGENT_CARD_METRICS.defaultWidth}.`),
        arrow: z
          .boolean()
          .optional()
          .describe("Draw the arrow to reply_to. Default true."),
      },
      annotations: additive,
    },
    (args, extra) =>
      guard(async () =>
        json(
          await connection.run((client) =>
            client.request(API.cards, {
              body: {
                text: args.text,
                replyTo: args.reply_to,
                near: args.near,
                at: args.at,
                color: args.color,
                width: args.width,
                arrow: args.arrow,
              },
              signal: extra.signal,
            }),
          ),
        ),
      ),
  );

  server.registerTool(
    "add_image",
    {
      title: "Add an image",
      description:
        "Puts an image on the board from a file (path, absolute or relative to the board root, inside the repo) or an http(s) url: renders, diagrams, screenshots, generated images. Optional caption below it; reply_to places it beside a mark with an arrow. PNG, JPEG, GIF or WebP up to 25 MB.",
      inputSchema: {
        path: z
          .string()
          .min(1)
          .optional()
          .describe("Image file inside the board root."),
        url: z.string().min(1).optional().describe("http(s) URL of an image."),
        caption: z
          .string()
          .min(1)
          .max(MAX_TEXT_LENGTH)
          .optional()
          .describe("Text under the image."),
        reply_to: shapeId("The mark this image answers.").optional(),
        near: shapeId(
          "Place beside this shape, without an arrow. Ignored with reply_to.",
        ).optional(),
        at: pointSchema
          .optional()
          .describe("Explicit top-left {x, y} in page space."),
        width: z
          .number()
          .int()
          .min(16)
          .max(4096)
          .optional()
          .describe(
            "Display width; height keeps the aspect ratio. Default: natural size up to 640.",
          ),
        name: z
          .string()
          .min(1)
          .max(200)
          .optional()
          .describe("Asset name. Default: the file name."),
        arrow: z
          .boolean()
          .optional()
          .describe("Draw the arrow to reply_to. Default true."),
      },
      annotations: additive,
    },
    (args, extra) =>
      guard(async () => {
        if ((args.path === undefined) === (args.url === undefined)) {
          return failure("Pass exactly one of path or url.");
        }
        return json(
          await connection.run((client) => {
            const path =
              args.path === undefined || isAbsolute(args.path)
                ? args.path
                : resolve(client.info.root, args.path);
            return client.images(
              {
                path,
                url: args.url,
                caption: args.caption,
                replyTo: args.reply_to,
                near: args.near,
                at: args.at,
                width: args.width,
                name: args.name,
                arrow: args.arrow,
              },
              extra.signal,
            );
          }),
        );
      }),
  );

  server.registerTool(
    "connect",
    {
      title: "Connect two shapes",
      description:
        "Draws an arrow bound to both shapes (it follows them when they move), with an optional label.",
      inputSchema: {
        from: shapeId("Arrow tail."),
        to: shapeId("Arrow head."),
        label: z.string().min(1).max(MAX_STATUS_TEXT_LENGTH).optional(),
        color: colorSchema.optional().describe("Default blue."),
      },
      annotations: additive,
    },
    (args, extra) =>
      guard(async () => {
        if (args.from === args.to) return failure("from and to must differ.");
        return json(
          await connection.run((client) =>
            client.request(API.connect, { body: args, signal: extra.signal }),
          ),
        );
      }),
  );

  server.registerTool(
    "update_shape",
    {
      title: "Edit a shape",
      description:
        "Changes the text (notes, text, geo, arrows, cards; a frame title), color or size of one shape. Only your own shapes unless force is set.",
      inputSchema: {
        id: shapeId("The shape to change."),
        text: z.string().max(MAX_TEXT_LENGTH).optional(),
        color: colorSchema
          .optional()
          .describe("Cards accept blue, violet, green or grey."),
        w: z.number().positive().optional(),
        h: z.number().positive().optional(),
        force: forceFlag,
      },
      annotations: { ...additive, idempotentHint: true },
    },
    (args, extra) =>
      guard(async () => {
        const { force, ...update } = args;
        if (
          update.text === undefined &&
          update.color === undefined &&
          update.w === undefined &&
          update.h === undefined
        ) {
          return failure("Nothing to change: pass text, color, w or h.");
        }
        return json(
          await connection.run((client) =>
            client.request(API.updateShapes, {
              body: { updates: [update], force },
              signal: extra.signal,
            }),
          ),
        );
      }),
  );

  server.registerTool(
    "move_shapes",
    {
      title: "Move shapes",
      description:
        "Moves shapes by an offset (`by`) or puts their group top-left at a point (`to`), keeping their relative layout. Only your own shapes unless force is set.",
      inputSchema: {
        ids: shapeIdListSchema.describe("Shapes to move."),
        by: pointSchema.optional().describe("Offset {x, y} in page units."),
        to: pointSchema
          .optional()
          .describe("New top-left {x, y} of the group."),
        force: forceFlag,
      },
      annotations: { ...additive, idempotentHint: false },
    },
    (args, extra) =>
      guard(async () => {
        if ((args.by === undefined) === (args.to === undefined)) {
          return failure("Pass exactly one of by or to.");
        }
        return json(
          await connection.run((client) =>
            client.request(API.moveShapes, {
              body: moveShapesRequestSchema.parse(args),
              signal: extra.signal,
            }),
          ),
        );
      }),
  );

  server.registerTool(
    "delete_shapes",
    {
      title: "Delete shapes",
      description:
        "Deletes shapes (and the children of deleted frames). Only your own shapes unless force is set; nothing is deleted if any id is protected or unknown.",
      inputSchema: {
        ids: shapeIdListSchema.describe("Shapes to delete."),
        force: forceFlag,
      },
      annotations: { ...additive, destructiveHint: true },
    },
    (args, extra) =>
      guard(async () =>
        json(
          await connection.run((client) =>
            client.request(API.deleteShapes, {
              body: args,
              signal: extra.signal,
            }),
          ),
        ),
      ),
  );

  server.registerTool(
    "group_section",
    {
      title: "Frame a section",
      description:
        'Draws a titled frame around related shapes (yours or the human\'s) and moves them into it, like a "spreads" or "options" section.',
      inputSchema: {
        title: z.string().min(1).max(MAX_STATUS_TEXT_LENGTH),
        ids: shapeIdListSchema.describe("Shapes to put in the section."),
        padding: z
          .number()
          .int()
          .min(0)
          .max(400)
          .optional()
          .describe(`Space around the shapes. Default ${LAYOUT_GAP}.`),
      },
      annotations: additive,
    },
    (args, extra) =>
      guard(async () =>
        json(
          await connection.run((client) =>
            client.request(API.sections, { body: args, signal: extra.signal }),
          ),
        ),
      ),
  );

  server.registerTool(
    "draw",
    {
      title: "Draw on the board",
      description: `Draws real, editable tldraw shapes in one call: the way to sketch, finish the human's drawing, or make a diagram. Prefer it over rendering an image, because the human can select, move and restyle every stroke. Up to ${MAX_DRAW_SHAPES} items, page-space coordinates (look at get_board or screenshot first to place them). Items:
- {type: "stroke", points: [[x,y],...], closed?}: a freehand pen stroke through the points (long segments stay straight); closed joins the end to the start and can take a fill.
- {type: "line", from: [x,y], to: [x,y]}
- {type: "rect" | "ellipse", x, y, w, h}
- {type: "arrow", from: [x,y], to: [x,y]}: a free arrow, not attached to shapes (use connect for that).
- {type: "text", x, y, text}
Every item also takes color (tldraw colors, default black), size (s, m, l, xl: stroke width or font size; default m), dash (draw = hand-drawn, solid, dashed, dotted; default draw), fill (none, semi, solid, pattern; default none) and opacity (0-1). group: "<title>" puts them all in a titled frame. Returns the new ids in order, their bounds and the frame.`,
      inputSchema: {
        shapes: z
          .array(drawItemSchema)
          .min(1)
          .max(MAX_DRAW_SHAPES)
          .describe("The shapes to draw, bottom to top."),
        group: z
          .string()
          .min(1)
          .max(MAX_STATUS_TEXT_LENGTH)
          .optional()
          .describe("Title of a frame to put the shapes in."),
      },
      annotations: additive,
    },
    (args, extra) =>
      guard(async () =>
        json(
          await connection.run((client) =>
            client.request(API.draw, { body: args, signal: extra.signal }),
          ),
        ),
      ),
  );

  server.registerTool(
    "resolve_marks",
    {
      title: "Resolve marks",
      description:
        "Marks the human's marks as handled: a ✓ badge with your one-line resolution on hover. Resolve each mark as soon as you have answered it, so its queue pin turns ✓ while the human watches. Resolving again replaces the note.",
      inputSchema: {
        ids: shapeIdListSchema.describe(
          "Mark ids from read_marks or wait_for_marks.",
        ),
        resolution: z
          .string()
          .min(1)
          .max(MAX_RESOLUTION_LENGTH)
          .describe(
            'One line: what you did, e.g. "Made the header 2x larger".',
          ),
      },
      annotations: { ...additive, idempotentHint: true },
    },
    (args, extra) =>
      guard(async () => {
        const result = await connection.run((client) =>
          client.request(API.resolve, { body: args, signal: extra.signal }),
        );
        const drafts = result.skipped.filter((skip) => skip.reason === "draft");
        return json(
          drafts.length === 0
            ? result
            : {
                ...result,
                hint: "Marks skipped as draft were edited by the human after Send; they come back in the next batch.",
              },
        );
      }),
  );

  server.registerTool(
    "set_status",
    {
      title: "Narrate what you are doing",
      description:
        "Shows the human what you are doing, live on the board: `focus` moves your cursor to a shape (usually the mark you are about to answer), `text` is the step in your speech bubble and the header, and `thinking` adds a one-line reasoning note under it. Call it with focus and a short step before you work on each mark, add thinking as you reason, and call it with no arguments when the batch is done to clear the step and go idle. Your cursor also follows your board writes on its own.",
      inputSchema: {
        text: z
          .string()
          .max(MAX_STATUS_TEXT_LENGTH)
          .nullable()
          .optional()
          .describe(
            'The current step, a few words such as "drafting 3 layouts". Null or empty clears it. Omit to keep it.',
          ),
        thinking: z
          .string()
          .min(1)
          .max(MAX_THINKING_TEXT_LENGTH)
          .optional()
          .describe(
            'One short line of reasoning to show under the step, e.g. "the note asks for fewer steps, so merging 2 and 3".',
          ),
        focus: shapeIdSchema
          .nullable()
          .optional()
          .describe(
            'Move your cursor to this shape, usually the mark you are working on. A shape id such as "shape:abc123". Null hides the cursor; omit to keep it where it is.',
          ),
      },
      annotations: { ...additive, idempotentHint: false },
    },
    (args, extra) =>
      guard(async () => {
        const text =
          args.text === undefined ? undefined : args.text?.trim() || null;
        const empty =
          text === undefined &&
          args.thinking === undefined &&
          args.focus === undefined;
        return json(
          await connection.run((client) =>
            client.request(API.agentStatus, {
              body: empty
                ? { text: null }
                : { text, thinking: args.thinking, focus: args.focus },
              signal: extra.signal,
            }),
          ),
        );
      }),
  );

  server.registerTool(
    "reply",
    {
      title: "Answer marks in one call",
      description:
        "The fast path for a batch: for each entry, moves your cursor to the mark, adds a reply card beside it with an arrow, and resolves it; then goes idle. One call instead of set_status + add_card + resolve_marks per mark. Use the individual tools only for images, diagrams or edits.",
      inputSchema: {
        replies: z
          .array(
            z.object({
              mark: shapeIdSchema.describe("The mark id to answer."),
              text: z
                .string()
                .min(1)
                .max(MAX_TEXT_LENGTH)
                .describe("The reply card's text."),
              resolution: z
                .string()
                .min(1)
                .max(MAX_RESOLUTION_LENGTH)
                .optional()
                .describe("One-line resolution. Default: Answered."),
            }),
          )
          .min(1)
          .max(20),
      },
      annotations: additive,
    },
    (args, extra) =>
      guard(async () =>
        json(
          await connection.run(async (client) => {
            const cards = [];
            for (const reply of args.replies) {
              await client.request(API.agentStatus, {
                body: { focus: reply.mark, text: "Replying" },
                signal: extra.signal,
              });
              cards.push(
                await client.request(API.cards, {
                  body: { text: reply.text, replyTo: reply.mark },
                  signal: extra.signal,
                }),
              );
              await client.request(API.resolve, {
                body: {
                  ids: [reply.mark],
                  resolution: reply.resolution ?? "Answered.",
                },
                signal: extra.signal,
              });
            }
            await client.request(API.agentStatus, {
              body: { text: null },
              signal: extra.signal,
            });
            return { cards };
          }),
        ),
      ),
  );
  registerTurnTools(server, connection);
  registerDiagramTools(server, connection);
  registerInteractiveTools(server, connection);
  registerEmbedTools(server, connection);
  registerExportTool(server, connection);
  registerGenerateImageTool(server, connection);
}
