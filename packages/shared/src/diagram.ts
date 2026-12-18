import {
  DefaultColorStyle,
  isShapeId,
  type TLDefaultColorStyle,
} from "@tldraw/tlschema";
import * as z from "zod";
import {
  LAYOUT_GAP,
  MAX_IDS_PER_REQUEST,
  MAX_STATUS_TEXT_LENGTH,
} from "./constants";
import { ITEM_KINDS } from "./describe";
import { PLACEMENT_SIDES } from "./layout";

// Schemas for POST /api/diagram, /api/arrange and /api/find-space. They live outside api.ts, which
// spreads them into its tables, so this file must not import api.ts (that would be an import cycle).

export const MAX_DIAGRAM_NODES = 100;
export const MAX_DIAGRAM_EDGES = 200;
export const MAX_DIAGRAM_NODE_TEXT = 2000;
const MAX_COORDINATE = 100_000;

export const DIAGRAM_NODE_SHAPES = [
  "card",
  "rect",
  "ellipse",
  "diamond",
] as const;
export type DiagramNodeShape = (typeof DIAGRAM_NODE_SHAPES)[number];
export const DIAGRAM_LAYOUTS = [
  "flow-right",
  "flow-down",
  "tree",
  "mindmap",
  "grid",
] as const;
export const ARRANGE_KINDS = ["row", "column", "grid", "tree"] as const;
/** Cross-axis alignment: top/left, middle, bottom/right. */
export const ARRANGE_ALIGNS = ["start", "center", "end"] as const;
export type ArrangeAlign = (typeof ARRANGE_ALIGNS)[number];

const shapeId = z.string().refine((value) => isShapeId(value), {
  message: 'expected a shape id like "shape:abc123"',
});
const color = z.enum([...DefaultColorStyle.values] as [
  TLDefaultColorStyle,
  ...TLDefaultColorStyle[],
]);
const coordinate = z.number().min(-MAX_COORDINATE).max(MAX_COORDINATE);
const point = z.object({ x: coordinate, y: coordinate });
const bounds = z.object({
  x: z.number(),
  y: z.number(),
  w: z.number().nonnegative(),
  h: z.number().nonnegative(),
});
const itemRef = z.object({
  id: z.string(),
  kind: z.enum(ITEM_KINDS),
  bounds,
});

export const diagramNodeSchema = z.strictObject({
  /** The caller's own id, used by edges. */
  id: z.string().min(1).max(100),
  text: z.string().min(1).max(MAX_DIAGRAM_NODE_TEXT),
  /** Cards accept only blue, violet, green and grey; other colors fall back to blue. Default blue. */
  color: color.optional(),
  /** `card` is an agent card; the others are hand-drawn geo shapes. */
  shape: z.enum(DIAGRAM_NODE_SHAPES).default("rect"),
});
export const diagramEdgeSchema = z.strictObject({
  from: z.string().min(1).max(100),
  to: z.string().min(1).max(100),
  label: z.string().min(1).max(MAX_STATUS_TEXT_LENGTH).optional(),
});
export const diagramRequestSchema = z.strictObject({
  nodes: z.array(diagramNodeSchema).min(1).max(MAX_DIAGRAM_NODES),
  edges: z.array(diagramEdgeSchema).max(MAX_DIAGRAM_EDGES).default([]),
  layout: z.enum(DIAGRAM_LAYOUTS).default("flow-right"),
  /** Top-left of the whole diagram; moved beside that spot if it would overlap something. */
  at: point.optional(),
  /** Place beside this shape. Ignored with `at`. */
  near: shapeId.optional(),
  /** Puts the diagram in a frame with this title. */
  title: z.string().min(1).max(MAX_STATUS_TEXT_LENGTH).optional(),
});
export const diagramResponseSchema = z.object({
  /** Caller node id to the new shape id. */
  nodes: z.record(z.string(), z.string()),
  /** Arrow ids, in edge order. */
  arrows: z.array(z.string()),
  frame: itemRef.nullable(),
  /** Page bounds of the whole diagram, frame included. */
  bounds,
});

export const arrangeRequestSchema = z.strictObject({
  /** In arrangement order (left to right, top to bottom; tree roots first). */
  ids: z.array(shapeId).min(1).max(MAX_IDS_PER_REQUEST),
  as: z.enum(ARRANGE_KINDS),
  gap: z.number().min(0).max(2000).default(LAYOUT_GAP),
  align: z.enum(ARRANGE_ALIGNS).default("center"),
  /** Grid only. Default: about square. */
  columns: z.number().int().min(1).max(100).optional(),
  /** Allow moving human-authored shapes. */
  force: z.boolean().default(false),
});
export const arrangeResponseSchema = z.object({
  moved: z.array(itemRef),
  bounds,
});

export const findSpaceRequestSchema = z.strictObject({
  near: shapeId.optional(),
  w: z.number().positive().max(MAX_COORDINATE),
  h: z.number().positive().max(MAX_COORDINATE),
  /** Side of `near` (or of all content) to try first. */
  side: z.enum(PLACEMENT_SIDES).optional(),
  gap: z.number().min(0).max(2000).default(LAYOUT_GAP),
});
/** A free page-space rect of the requested size. */
export const findSpaceResponseSchema = bounds;

/** Spread into api.ts `API`. */
export const DIAGRAM_ROUTES = {
  diagram: {
    method: "POST",
    path: "/api/diagram",
    auth: "session",
    roles: ["agent"],
    query: null,
    body: diagramRequestSchema,
    response: diagramResponseSchema,
  },
  arrange: {
    method: "POST",
    path: "/api/arrange",
    auth: "session",
    roles: ["agent"],
    query: null,
    body: arrangeRequestSchema,
    response: arrangeResponseSchema,
  },
  findSpace: {
    method: "POST",
    path: "/api/find-space",
    auth: "session",
    roles: ["agent"],
    query: null,
    body: findSpaceRequestSchema,
    response: findSpaceResponseSchema,
  },
} as const;

/** Spread into api.ts `ACTIVITY_TOOL_BY_ROUTE`. find_space is read-only and records nothing. */
export const DIAGRAM_TOOL_BY_ROUTE = {
  diagram: "diagram",
  arrange: "arrange",
} as const;
