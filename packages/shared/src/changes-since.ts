import * as z from "zod";
import { ITEM_KINDS } from "./describe";
import { AUTHORS } from "./marks";

/**
 * What the human did to a shape since the agent last looked, beyond new marks. `moved` covers
 * position, rotation and reparenting; `restyled` covers dash, fill, size and font; `edited` covers
 * text and geometry; `resolved` is a human resolving their own mark on the board.
 */
export const SHAPE_CHANGES = [
  "moved",
  "resized",
  "recolored",
  "restyled",
  "edited",
  "resolved",
  "deleted",
] as const;
export type ShapeChange = (typeof SHAPE_CHANGES)[number];

/** GET /api/changes. Without `cursor`: since the agent's last turn, and the turn moves to now. */
export const changesQuerySchema = z.object({
  cursor: z
    .string()
    .regex(/^\d+$/, "expected a non-negative integer")
    .transform(Number)
    .pipe(z.number().int().min(0).max(Number.MAX_SAFE_INTEGER))
    .optional(),
});

export const changeViewSchema = z.object({
  id: z.string(),
  kind: z.enum(ITEM_KINDS),
  /** Who made the shape: an agent shape the human touched, or a sent human mark. */
  author: z.enum(AUTHORS),
  changes: z.array(z.enum(SHAPE_CHANGES)).min(1),
  /** Agent-facing, for example `you moved my card "Plan"` or `you edited your note "B"`. */
  summary: z.string(),
});
export type ChangeView = z.output<typeof changeViewSchema>;

export const changesResponseSchema = z.object({
  /** Pass back as `cursor` to see only what changed after this call. */
  cursor: z.number().int().nonnegative(),
  /** The cursor these changes start after: pass it to list them again. */
  from: z.number().int().nonnegative(),
  /** Oldest first. */
  changes: z.array(changeViewSchema),
  /** The server restarted or dropped old entries since `cursor`, so earlier changes may be missing. */
  truncated: z.boolean().optional(),
});
export type ChangesResponse = z.output<typeof changesResponseSchema>;

/** Kept human changes, oldest dropped first. One entry per shape between two cursors. */
export const MAX_CHANGE_ENTRIES = 1000;
/** Quoted text in a change summary. */
export const CHANGE_TEXT_LENGTH = 40;

export const CHANGES_ROUTES = {
  changes: {
    method: "GET",
    path: "/api/changes",
    auth: "session",
    roles: ["agent"],
    query: changesQuerySchema,
    body: null,
    response: changesResponseSchema,
  },
} as const;
