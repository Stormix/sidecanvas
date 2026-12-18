import type { TLShape } from "@tldraw/tlschema";
import type { JsonObject } from "@tldraw/utils";
import * as z from "zod";
import {
  AGENT_CARD_COLORS,
  AGENT_CARD_METRICS,
  AGENT_CARD_TYPE,
  estimateAgentCardHeight,
} from "./agent-card";
import {
  cardItemRefSchema,
  cardShapeIdSchema,
  INTERACTIVE_CARD_METRICS,
} from "./ask";

// A checklist card is an agent card whose `meta.checklist` holds a title and items. The agent ticks
// items with POST /api/checklist/update; the human ticks them on the board with
// POST /api/checklist/tick, and those ticks are reported in the next batch (`BatchView.checklist`).

export const CHECKLIST_MAX_ITEMS = 50;
export const CHECKLIST_ITEM_LENGTH = 300;
export const CHECKLIST_TITLE_LENGTH = 200;

export type ChecklistItem = {
  text: string;
  checked: boolean;
  /** Who set `checked` last; absent until someone ticks or unticks it. */
  by?: "agent" | "human";
  /** A human change waiting to be reported: the number of the batch it goes out with. */
  report?: number;
  untrusted?: boolean;
};
export type ChecklistMeta = { title: string; items: ChecklistItem[] };

const checklistItemSchema = z.object({
  text: z.string(),
  checked: z.boolean(),
  by: z.enum(["agent", "human"]).optional(),
  report: z.number().int().positive().optional(),
  untrusted: z.boolean().optional(),
}) satisfies z.ZodType<ChecklistItem>;
export const checklistMetaSchema = z.object({
  title: z.string(),
  items: z.array(checklistItemSchema),
}) satisfies z.ZodType<ChecklistMeta>;

/** `meta.checklist` of an agent-authored agent card, or null for every other shape. */
export function readChecklistMeta(shape: {
  type: string;
  meta: unknown;
}): ChecklistMeta | null {
  if (shape.type !== AGENT_CARD_TYPE) return null;
  const meta = shape.meta as Record<string, unknown> | null;
  if (!meta || meta.author !== "agent") return null;
  const parsed = checklistMetaSchema.safeParse(meta.checklist);
  return parsed.success ? parsed.data : null;
}

/** JSON for `meta.checklist`; never writes undefined, which tldraw's JSON validator rejects. */
export function checklistMetaJson(checklist: ChecklistMeta): JsonObject {
  return {
    title: checklist.title,
    items: checklist.items.map((item) => {
      const json: JsonObject = { text: item.text, checked: item.checked };
      if (item.by) json.by = item.by;
      if (item.report !== undefined) json.report = item.report;
      if (item.untrusted) json.untrusted = true;
      return json;
    }),
  };
}

/** The card text: what get_board, summaries and a tab without the checklist renderer show. */
export function checklistCardText(checklist: ChecklistMeta): string {
  const done = checklist.items.filter((item) => item.checked).length;
  return [
    `**${checklist.title}** (${done}/${checklist.items.length} done)`,
    "",
    ...checklist.items.map(
      (item) => `- [${item.checked ? "x" : " "}] ${item.text}`,
    ),
  ].join("\n");
}

/** Room for the box in front of each item. */
export const CHECKLIST_BOX_SPACE = 28;

export function estimateChecklistCardHeight(
  checklist: ChecklistMeta,
  width: number,
): number {
  const m = AGENT_CARD_METRICS;
  const title = estimateAgentCardHeight(checklist.title, width);
  let rows = 0;
  for (const item of checklist.items) {
    const itemHeight =
      estimateAgentCardHeight(item.text, width - CHECKLIST_BOX_SPACE) -
      m.headerHeight -
      m.padding * 2;
    rows += Math.max(itemHeight, 24) + INTERACTIVE_CARD_METRICS.rowGap;
  }
  return Math.min(
    m.maxHeight,
    Math.ceil(title + INTERACTIVE_CARD_METRICS.sectionGap + rows),
  );
}

/** One human tick or untick reported in a batch (`BatchView.checklist`). */
export const checklistChangeViewSchema = z.object({
  untrusted: z.boolean().optional(),
  checklistId: z.string(),
  title: z.string(),
  /** 0-based item index. */
  item: z.number().int().nonnegative(),
  text: z.string(),
  checked: z.boolean(),
});
export type ChecklistChangeView = z.infer<typeof checklistChangeViewSchema>;

/** Human ticks that go out with `batch`, in board order of the cards, then item order. */
export function checklistChangesInBatch(
  shapes: Iterable<TLShape>,
  batch: number,
): ChecklistChangeView[] {
  const changes: ChecklistChangeView[] = [];
  for (const shape of shapes) {
    const checklist = readChecklistMeta(shape);
    if (!checklist) continue;
    checklist.items.forEach((item, i) => {
      if (item.by !== "human" || item.report !== batch) return;
      const view: ChecklistChangeView = {
        checklistId: shape.id,
        title: checklist.title,
        item: i,
        text: item.text,
        checked: item.checked,
      };
      if (item.untrusted) view.untrusted = true;
      changes.push(view);
    });
  }
  return changes;
}

/** A checklist as the agent reads it back. */
export const checklistViewSchema = z.object({
  id: z.string(),
  title: z.string(),
  items: z.array(
    z.object({
      index: z.number().int().nonnegative(),
      text: z.string(),
      checked: z.boolean(),
      by: z.enum(["agent", "human"]).optional(),
    }),
  ),
});
export type ChecklistView = z.infer<typeof checklistViewSchema>;

export function checklistView(id: string, meta: ChecklistMeta): ChecklistView {
  return {
    id,
    title: meta.title,
    items: meta.items.map((item, index) =>
      item.by
        ? { index, text: item.text, checked: item.checked, by: item.by }
        : { index, text: item.text, checked: item.checked },
    ),
  };
}

// Route payloads -----------------------------------------------------------------------------

const itemTextSchema = z.string().trim().min(1).max(CHECKLIST_ITEM_LENGTH);
const itemIndexList = z
  .array(z.number().int().nonnegative())
  .max(CHECKLIST_MAX_ITEMS);

export const checklistRequestSchema = z
  .strictObject({
    title: z.string().trim().min(1).max(CHECKLIST_TITLE_LENGTH),
    items: z.array(itemTextSchema).min(1).max(CHECKLIST_MAX_ITEMS),
    /** Place beside this shape, without an arrow. */
    near: cardShapeIdSchema.optional(),
    /** Explicit top-left in page space; wins over `near`. */
    at: z.object({ x: z.number(), y: z.number() }).optional(),
    color: z.enum(AGENT_CARD_COLORS).default("blue"),
    width: z
      .number()
      .int()
      .min(200)
      .max(960)
      .default(AGENT_CARD_METRICS.defaultWidth),
  })
  .refine((r) => r.near === undefined || r.at === undefined, {
    message: "pass near or at, not both",
  });
export const checklistResponseSchema = z.object({
  card: cardItemRefSchema,
  checklist: checklistViewSchema,
});

/** The agent's edit: indices are 0-based and refer to the list before `add`. */
export const checklistUpdateRequestSchema = z
  .strictObject({
    id: cardShapeIdSchema,
    check: itemIndexList.optional(),
    uncheck: itemIndexList.optional(),
    add: z.array(itemTextSchema).min(1).max(CHECKLIST_MAX_ITEMS).optional(),
  })
  .refine((r) => r.check?.length || r.uncheck?.length || r.add?.length, {
    message: "pass at least one of check, uncheck or add",
  })
  .refine((r) => !r.check?.some((i) => r.uncheck?.includes(i)), {
    message: "an item cannot be in both check and uncheck",
  });
export const checklistUpdateResponseSchema = z.object({
  card: cardItemRefSchema,
  checklist: checklistViewSchema,
});

/** The tab's click on an item's box. */
export const checklistTickRequestSchema = z.strictObject({
  id: cardShapeIdSchema,
  item: z.number().int().nonnegative(),
  checked: z.boolean(),
});
export const checklistTickResponseSchema = z.object({
  /** The batch this change will be reported in. */
  reportIn: z.number().int().positive(),
});

export const CHECKLIST_TOOL_BY_ROUTE = {
  checklist: "checklist",
  checklistUpdate: "checklist_update",
} as const;

export const CHECKLIST_ROUTES = {
  checklist: {
    method: "POST",
    path: "/api/checklist",
    auth: "session",
    roles: ["agent"],
    query: null,
    body: checklistRequestSchema,
    response: checklistResponseSchema,
  },
  checklistUpdate: {
    method: "POST",
    path: "/api/checklist/update",
    auth: "session",
    roles: ["agent"],
    query: null,
    body: checklistUpdateRequestSchema,
    response: checklistUpdateResponseSchema,
  },
  checklistTick: {
    method: "POST",
    path: "/api/checklist/tick",
    auth: "session",
    roles: ["owner", "edit"],
    query: null,
    body: checklistTickRequestSchema,
    response: checklistTickResponseSchema,
  },
} as const;

export const checklistBatchFields = {
  /** Items the human ticked or unticked on a checklist card since the previous batch. */
  checklist: z.array(checklistChangeViewSchema),
};
