import * as z from "zod";
import { ITEM_KINDS } from "./describe";

/**
 * POST /api/undo-reply. `batch` is the batch the agent was answering (`AgentActivity.batch` when
 * it acted); omitted, the newest round that created shapes or resolved marks.
 */
export const undoReplyRequestSchema = z.strictObject({
  batch: z.number().int().positive().optional(),
});

const undoneItemSchema = z.object({
  id: z.string(),
  kind: z.enum(ITEM_KINDS),
  summary: z.string(),
});

export const undoReplyResponseSchema = z.object({
  /** The round that was undone; null when the activity log holds no reply round. */
  batch: z.number().int().positive().nullable(),
  /** Agent shapes deleted now, including arrows bound to them. Empty when already undone. */
  removed: z.array(undoneItemSchema),
  /** Marks the agent had resolved in that round, back to open. */
  reopened: z.array(undoneItemSchema),
  /** Human shapes that sat in a removed frame, moved back onto its parent. */
  released: z.array(z.string()),
  /** Rounds the activity log still holds (it keeps the current and previous batch). */
  rounds: z.array(z.number().int().positive().nullable()),
});
export type UndoReplyResponse = z.output<typeof undoReplyResponseSchema>;

export const UNDO_REPLY_ROUTES = {
  undoReply: {
    method: "POST",
    path: "/api/undo-reply",
    auth: "session",
    roles: ["agent"],
    query: null,
    body: undoReplyRequestSchema,
    response: undoReplyResponseSchema,
  },
} as const;
