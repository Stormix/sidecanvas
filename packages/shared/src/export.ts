import { isShapeId } from "@tldraw/tlschema";
import * as z from "zod";
import {
  MAX_IDS_PER_REQUEST,
  SCREENSHOT_DEFAULT_PADDING,
  SCREENSHOT_MAX_EDGE_LIMIT,
} from "./constants";

// Kept free of imports from ./api, which imports this module for its route table.

export const EXPORT_FORMATS = ["png", "svg", "md"] as const;
export type ExportFormat = (typeof EXPORT_FORMATS)[number];
/** Where `export` writes by default, relative to the board root (or the linked checkout). */
export const EXPORT_DEFAULT_DIR = "docs/board";
/** Longest PNG edge; the tab renders at up to 2 pixels per page unit below it. */
export const EXPORT_MAX_EDGE = SCREENSHOT_MAX_EDGE_LIMIT;
export const EXPORT_MAX_SLUG_LENGTH = 60;
/** The tab may take longer than a screenshot: SVG export inlines fonts and images. */
export const EXPORT_TIMEOUT_MS = 30_000;

const shapeId = z.string().refine((value) => isShapeId(value), {
  message: 'expected a shape id like "shape:abc123"',
});
const bounds = z.object({
  x: z.number(),
  y: z.number(),
  w: z.number().nonnegative(),
  h: z.number().nonnegative(),
});

/**
 * POST /api/export-region. Pass at most one of `ids` (those shapes and what they contain),
 * `bounds` (everything on the first page inside the region) or `frame` (a frame and its contents);
 * none exports the whole first page. png and svg are rendered by a connected tab; md is an outline
 * of the cards and text in reading order, built on the server.
 */
export const exportRequestSchema = z
  .strictObject({
    ids: z.array(shapeId).min(1).max(MAX_IDS_PER_REQUEST).optional(),
    bounds: bounds.optional(),
    frame: shapeId.optional(),
    format: z.enum(EXPORT_FORMATS),
    padding: z
      .number()
      .int()
      .min(0)
      .max(400)
      .default(SCREENSHOT_DEFAULT_PADDING),
    background: z.boolean().default(true),
  })
  .refine(
    (r) =>
      [r.ids, r.bounds, r.frame].filter((value) => value !== undefined)
        .length <= 1,
    { message: "pass at most one of ids, bounds or frame" },
  );

const exportCommon = {
  /** Suggested file name stem, from the frame title, the first shape's text or the board name. */
  slug: z.string().min(1),
  /** The page region the export covers. */
  bounds,
};
export const exportResponseSchema = z.discriminatedUnion("format", [
  z.object({
    format: z.literal("png"),
    /** Base64, no data: prefix. */
    data: z.base64(),
    width: z.number().int().positive(),
    height: z.number().int().positive(),
    ...exportCommon,
  }),
  z.object({
    format: z.literal("svg"),
    text: z.string(),
    width: z.number().int().positive(),
    height: z.number().int().positive(),
    ...exportCommon,
  }),
  z.object({
    format: z.literal("md"),
    text: z.string(),
    /** Shapes that contributed a line to the outline. */
    items: z.number().int().nonnegative(),
    ...exportCommon,
  }),
]);
export type ParsedExportRequest = z.output<typeof exportRequestSchema>;
export type ExportResponse = z.output<typeof exportResponseSchema>;

/**
 * Server -> tab custom message. The tab exports `ids` (or, when null, every shape on the page)
 * cropped to the union of their bounds (or `bounds`) grown by `padding`, as PNG with
 * `pixelRatio = min(2, maxEdge / longest edge)` or as an SVG string, and answers through
 * POST /api/export-result with the same `requestId` (`data` is base64 of the PNG or the SVG).
 */
export const exportTabRequestSchema = z.object({
  type: z.literal("sidecanvas/export"),
  requestId: z.string().min(1),
  format: z.enum(["png", "svg"]),
  ids: z.array(z.string()).nullable(),
  bounds: bounds.nullable(),
  padding: z.number().int().nonnegative(),
  maxEdge: z.number().int().positive(),
  background: z.boolean(),
});
export type ExportTabRequest = z.infer<typeof exportTabRequestSchema>;

/** POST /api/export-result, the tab's answer to `sidecanvas/export`. */
export const exportResultRequestSchema = z.discriminatedUnion("ok", [
  z.strictObject({
    requestId: z.string().min(1),
    ok: z.literal(true),
    /** Base64 of the PNG bytes or of the UTF-8 SVG text. */
    data: z.base64(),
    width: z.number().int().positive(),
    height: z.number().int().positive(),
    bounds,
  }),
  z.strictObject({
    requestId: z.string().min(1),
    ok: z.literal(false),
    error: z.string(),
  }),
]);
export type ExportResultRequest = z.input<typeof exportResultRequestSchema>;

/** `My Frame: v2!` -> `my-frame-v2`. Empty input gives `board`. */
export function slugify(text: string): string {
  const slug = text
    .normalize("NFKD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, EXPORT_MAX_SLUG_LENGTH)
    .replace(/-+$/g, "");
  return slug || "board";
}

/** Spread into api.ts `API`. Not an activity: exports read the board and leave the cursor alone. */
export const EXPORT_ROUTES = {
  exportRegion: {
    method: "POST",
    path: "/api/export-region",
    auth: "session",
    roles: ["agent"],
    query: null,
    body: exportRequestSchema,
    response: exportResponseSchema,
  },
  exportResult: {
    method: "POST",
    path: "/api/export-result",
    auth: "session",
    roles: ["owner", "edit", "view"],
    query: null,
    body: exportResultRequestSchema,
    response: z.object({ ok: z.literal(true) }),
  },
} as const;
