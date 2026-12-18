import type { TLShape } from "@tldraw/tlschema";
import { getHashForString, isEqual, type JsonObject } from "@tldraw/utils";
import * as z from "zod";
import { MAX_BATCH_HISTORY } from "./constants";

export const AUTHORS = ["human", "agent"] as const;
export type Author = (typeof AUTHORS)[number];

export const MARK_STATUSES = ["draft", "open", "resolved"] as const;
export type MarkStatus = (typeof MARK_STATUSES)[number];

export type MarkMeta = {
  status: MarkStatus;
  /** The batch the mark was sent in. Absent while draft. */
  batch?: number;
  /** Who resolved it: 'agent' via POST /api/resolve, 'human' when resolved on the board. */
  resolvedBy?: string;
  resolution?: string;
};

export type ShapeMeta = {
  author: Author;
  mark?: MarkMeta;
};

/** Shape types that become marks when a human creates them. Moving or deleting shapes is never a mark. */
export const MARK_KINDS = [
  "note",
  "text",
  "draw",
  "highlight",
  "arrow",
  "geo",
  "image",
] as const;
export type MarkKind = (typeof MARK_KINDS)[number];

export function isMarkKind(type: string): type is MarkKind {
  return (MARK_KINDS as readonly string[]).includes(type);
}

export const markMetaSchema = z.object({
  status: z.enum(MARK_STATUSES),
  batch: z.number().int().positive().optional(),
  resolvedBy: z.string().optional(),
  resolution: z.string().optional(),
}) satisfies z.ZodType<MarkMeta>;

/**
 * Reads sidecanvas meta from any shape's `meta`. Shapes without a valid author (made before
 * sidecanvas, or by another tool) count as human. An invalid `mark` is ignored.
 */
export function readShapeMeta(meta: unknown): ShapeMeta {
  const record = isPlainObject(meta) ? meta : {};
  const author = z.enum(AUTHORS).safeParse(record.author);
  const mark = markMetaSchema.safeParse(record.mark);
  const result: ShapeMeta = { author: author.success ? author.data : "human" };
  if (mark.success) result.mark = mark.data;
  return result;
}

export function readMark(meta: unknown): MarkMeta | null {
  return readShapeMeta(meta).mark ?? null;
}

/**
 * Allowed `mark.status` transitions. `open`/`resolved` -> `draft` happens when the human edits the
 * mark's content (it must be sent again). `resolved` -> `resolved` keeps resolve idempotent.
 */
export const MARK_TRANSITIONS = {
  draft: ["draft", "open"],
  open: ["resolved", "draft"],
  resolved: ["resolved", "draft"],
} as const satisfies Record<MarkStatus, readonly MarkStatus[]>;

export function canTransition(from: MarkStatus, to: MarkStatus): boolean {
  return MARK_TRANSITIONS[from].some((status) => status === to);
}

export function draftMark(): MarkMeta {
  return { status: "draft" };
}

export function openMark(batch: number): MarkMeta {
  return { status: "open", batch };
}

export function resolvedMark(
  mark: MarkMeta,
  resolution: string,
  resolvedBy: string,
): MarkMeta {
  const next: MarkMeta = { status: "resolved", resolvedBy, resolution };
  if (mark.batch !== undefined) next.batch = mark.batch;
  return next;
}

/** Returns a copy of `meta` with `mark` replaced, or removed when null. Never writes undefined values. */
export function withMark(meta: JsonObject, mark: MarkMeta | null): JsonObject {
  const rest: JsonObject = { ...meta };
  delete rest.mark;
  if (mark === null) return rest;
  const json: JsonObject = { status: mark.status };
  if (mark.batch !== undefined) json.batch = mark.batch;
  if (mark.resolvedBy !== undefined) json.resolvedBy = mark.resolvedBy;
  if (mark.resolution !== undefined) json.resolution = mark.resolution;
  return { ...rest, mark: json };
}

/** Meta for a shape the human just created (the web's beforeCreate handler, source 'user' only). */
export function initialHumanMeta(
  shapeType: string,
  existing: JsonObject,
): JsonObject {
  const base: JsonObject = { ...existing, author: "human" };
  return isMarkKind(shapeType) ? withMark(base, draftMark()) : base;
}

/** Meta for every shape the server writes on the agent's behalf. */
export function agentMeta(): JsonObject {
  return { author: "agent" };
}

/**
 * True when a change alters what a shape says or looks like, not just where it sits. The web turns
 * a human's open or resolved mark back into a draft on such changes.
 */
export function isContentChange(prev: TLShape, next: TLShape): boolean {
  return prev.type !== next.type || !isEqual(prev.props, next.props);
}

/**
 * Send travels over HTTP while edits travel over sync. Compare visible content
 * without resending full strokes or text. Metadata is server-owned.
 */
export function draftFingerprint(shapes: readonly (TLShape | undefined)[]) {
  const drafts = shapes.map((shape) =>
    shape
      ? [
          shape.id,
          shape.x,
          shape.y,
          shape.rotation,
          shape.parentId,
          shape.props,
        ]
      : null,
  );
  return getHashForString(
    JSON.stringify(drafts, (_key, value: unknown) => {
      if (!isPlainObject(value)) return value;
      // The order of object keys can change across storage and sync.
      return Object.fromEntries(
        Object.keys(value)
          .sort()
          .map((key) => [key, value[key]]),
      );
    }),
  );
}

export type MarkCounts = Record<MarkStatus, number>;

export function countMarks(metas: Iterable<unknown>) {
  const counts = { draft: 0, open: 0, resolved: 0 } satisfies MarkCounts;
  for (const meta of metas) {
    const mark = readMark(meta);
    if (mark) counts[mark.status]++;
  }
  return counts;
}

export const AGENT_STATES = ["listening", "working", "idle"] as const;
export type AgentState = (typeof AGENT_STATES)[number];

export type AgentStatus = {
  state: AgentState;
  /** One line the agent set with POST /api/agent-status, shown in the header. */
  text: string | null;
  /** ISO 8601. */
  updatedAt: string;
};

/** A shape the human deleted since the previous Send, reported with the next batch. */
export type RemovedItem = {
  id: string;
  kind: string;
  author: Author;
  text?: string;
};

export type BatchRecord = {
  untrusted?: boolean;
  batch: number;
  /** ISO 8601. */
  sentAt: string;
  /** Ids of the marks sent in this batch, in board order. */
  marks: string[];
  removed: RemovedItem[];
};

/** Lives at `TLDocument.meta.sidecanvas`. Only the server writes it; the web reads it for the header. */
export type SidecanvasDocMeta = {
  version: 1;
  /** Number of the newest batch; 0 before the first Send. Batch numbers start at 1 and never repeat. */
  cursor: number;
  /** Newest batch handed to the agent by GET /api/marks or a cursor-less GET /api/wait. */
  delivered: number;
  agent: AgentStatus;
  /** Removals waiting for the next Send. */
  pendingRemoved: RemovedItem[];
  /** Oldest first, at most MAX_BATCH_HISTORY entries. */
  batches: BatchRecord[];
};

export const agentStatusSchema = z.object({
  state: z.enum(AGENT_STATES),
  text: z.string().nullable(),
  updatedAt: z.string(),
}) satisfies z.ZodType<AgentStatus>;

export const removedItemSchema = z.object({
  id: z.string(),
  kind: z.string(),
  author: z.enum(AUTHORS),
  text: z.string().optional(),
}) satisfies z.ZodType<RemovedItem>;

export const batchRecordSchema = z.object({
  untrusted: z.boolean().optional(),
  batch: z.number().int().positive(),
  sentAt: z.string(),
  marks: z.array(z.string()),
  removed: z.array(removedItemSchema),
}) satisfies z.ZodType<BatchRecord>;

export const sidecanvasDocMetaSchema = z.object({
  version: z.literal(1),
  cursor: z.number().int().nonnegative(),
  delivered: z.number().int().nonnegative(),
  agent: agentStatusSchema,
  pendingRemoved: z.array(removedItemSchema),
  batches: z.array(batchRecordSchema).max(MAX_BATCH_HISTORY),
}) satisfies z.ZodType<SidecanvasDocMeta>;

export function initialDocMeta(now: Date): SidecanvasDocMeta {
  return {
    version: 1,
    cursor: 0,
    delivered: 0,
    agent: { state: "idle", text: null, updatedAt: now.toISOString() },
    pendingRemoved: [],
    batches: [],
  };
}

/** Reads `TLDocument.meta.sidecanvas`; returns null when absent or malformed. */
export function readDocMeta(documentMeta: unknown): SidecanvasDocMeta | null {
  if (!isPlainObject(documentMeta)) return null;
  const parsed = sidecanvasDocMetaSchema.safeParse(documentMeta.sidecanvas);
  return parsed.success ? parsed.data : null;
}

/** Returns a copy of the document meta with the sidecanvas entry replaced. Trims old batches. */
export function withDocMeta(
  documentMeta: JsonObject,
  value: SidecanvasDocMeta,
): JsonObject {
  const batches = value.batches.slice(-MAX_BATCH_HISTORY).map(batchJson);
  return {
    ...documentMeta,
    sidecanvas: {
      version: value.version,
      cursor: value.cursor,
      delivered: value.delivered,
      agent: {
        state: value.agent.state,
        text: value.agent.text,
        updatedAt: value.agent.updatedAt,
      },
      pendingRemoved: value.pendingRemoved.map(removedItemJson),
      batches,
    },
  };
}

function batchJson(batch: BatchRecord): JsonObject {
  const json: JsonObject = {
    batch: batch.batch,
    sentAt: batch.sentAt,
    marks: [...batch.marks],
    removed: batch.removed.map(removedItemJson),
  };
  if (batch.untrusted) json.untrusted = true;
  return json;
}

function removedItemJson(item: RemovedItem): JsonObject {
  const json: JsonObject = {
    id: item.id,
    kind: item.kind,
    author: item.author,
  };
  if (item.text !== undefined) json.text = item.text;
  return json;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
