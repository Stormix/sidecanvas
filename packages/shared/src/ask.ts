import { isShapeId, type TLShape } from "@tldraw/tlschema";
import type { JsonObject } from "@tldraw/utils";
import * as z from "zod";
import {
  AGENT_CARD_COLORS,
  AGENT_CARD_METRICS,
  AGENT_CARD_TYPE,
  estimateAgentCardHeight,
} from "./agent-card";
import { ITEM_KINDS } from "./describe";

// Interactive agent cards: an ask card is an agent card whose `meta.ask` holds a question and its
// options. The human's click is recorded by POST /api/ask/answer, which opens a new batch (like a
// Send) so the agent's wait wakes with `answers`. This file must not import ./api, which imports it.

export const ASK_MIN_OPTIONS = 2;
export const ASK_MAX_OPTIONS = 8;
export const ASK_OPTION_LENGTH = 200;
export const ASK_QUESTION_LENGTH = 2000;

/** Same as api.ts' shapeIdSchema, repeated so api.ts can import this file without a cycle. */
export const cardShapeIdSchema = z
  .string()
  .refine((value) => isShapeId(value), {
    message: 'expected a shape id like "shape:abc123"',
  });
const cardPointSchema = z.object({ x: z.number(), y: z.number() });
export const cardItemRefSchema = z.object({
  id: z.string(),
  kind: z.enum(ITEM_KINDS),
  bounds: z.object({
    x: z.number(),
    y: z.number(),
    w: z.number().nonnegative(),
    h: z.number().nonnegative(),
  }),
});
const cardWidthSchema = z
  .number()
  .int()
  .min(200)
  .max(960)
  .default(AGENT_CARD_METRICS.defaultWidth);
/** Where an interactive card goes: beside `replyTo` (with an arrow), beside `near`, or at `at`. */
export const cardPlacementFields = {
  replyTo: cardShapeIdSchema.optional(),
  near: cardShapeIdSchema.optional(),
  at: cardPointSchema.optional(),
  width: cardWidthSchema,
};

/** Layout of the ask and checklist bodies, shared by the server estimate and the web component. */
export const INTERACTIVE_CARD_METRICS = {
  rowHeight: 36,
  rowGap: 6,
  sectionGap: 12,
  footerHeight: 32,
} as const;

export type AskAnswer = {
  /** Indices into `options`. */
  chosen: number[];
  /** ISO 8601. */
  at: string;
  /** The batch the answer opened. */
  batch: number;
  untrusted?: boolean;
};
export type AskMeta = {
  question: string;
  options: string[];
  multi: boolean;
  answer?: AskAnswer;
};

const askAnswerMetaSchema = z.object({
  chosen: z.array(z.number().int().nonnegative()).min(1),
  at: z.string(),
  batch: z.number().int().positive(),
  untrusted: z.boolean().optional(),
}) satisfies z.ZodType<AskAnswer>;
export const askMetaSchema = z.object({
  question: z.string(),
  options: z.array(z.string()).min(1),
  multi: z.boolean(),
  answer: askAnswerMetaSchema.optional(),
}) satisfies z.ZodType<AskMeta>;

/** `meta.ask` of an agent-authored agent card, or null for every other shape. */
export function readAskMeta(shape: {
  type: string;
  meta: unknown;
}): AskMeta | null {
  if (shape.type !== AGENT_CARD_TYPE) return null;
  const meta = shape.meta as Record<string, unknown> | null;
  if (!meta || meta.author !== "agent") return null;
  const parsed = askMetaSchema.safeParse(meta.ask);
  return parsed.success ? parsed.data : null;
}

/** JSON for `meta.ask`; never writes undefined, which tldraw's JSON validator rejects. */
export function askMetaJson(ask: AskMeta): JsonObject {
  const json: JsonObject = {
    question: ask.question,
    options: [...ask.options],
    multi: ask.multi,
  };
  if (ask.answer) {
    const answer: JsonObject = {
      chosen: [...ask.answer.chosen],
      at: ask.answer.at,
      batch: ask.answer.batch,
    };
    if (ask.answer.untrusted) answer.untrusted = true;
    json.answer = answer;
  }
  return json;
}

/** The card text: what get_board, summaries and a tab without the ask renderer show. */
export function askCardText(ask: AskMeta): string {
  const lines = [ask.question, ""];
  ask.options.forEach((option, i) => {
    const chosen = ask.answer?.chosen.includes(i) ? " (chosen)" : "";
    lines.push(`- ${option}${chosen}`);
  });
  if (ask.answer) lines.push("", "Answered.");
  return lines.join("\n");
}

export function estimateAskCardHeight(ask: AskMeta, width: number): number {
  const m = INTERACTIVE_CARD_METRICS;
  const question = estimateAgentCardHeight(ask.question, width);
  const rows = ask.options.length * (m.rowHeight + m.rowGap);
  // Every card reserves its footer, so it doesn't grow over its neighbours when answered.
  const footer = m.footerHeight + m.sectionGap;
  return Math.min(
    AGENT_CARD_METRICS.maxHeight,
    Math.ceil(question + m.sectionGap + rows + footer),
  );
}

// Route payloads -----------------------------------------------------------------------------

export const askRequestSchema = z
  .strictObject({
    question: z.string().trim().min(1).max(ASK_QUESTION_LENGTH),
    options: z
      .array(z.string().trim().min(1).max(ASK_OPTION_LENGTH))
      .min(ASK_MIN_OPTIONS)
      .max(ASK_MAX_OPTIONS),
    /** Several options may be chosen, confirmed with a submit button. */
    multi: z.boolean().default(false),
    color: z.enum(AGENT_CARD_COLORS).default("violet"),
    ...cardPlacementFields,
  })
  .refine((r) => new Set(r.options).size === r.options.length, {
    message: "options must differ",
  });
export const askResponseSchema = z.object({
  card: cardItemRefSchema,
  arrow: cardItemRefSchema.nullable(),
});

/** The tab's click. `chosen` holds option indices: exactly one unless the card is multi. */
export const askAnswerRequestSchema = z.strictObject({
  id: cardShapeIdSchema,
  chosen: z.array(z.number().int().nonnegative()).min(1).max(ASK_MAX_OPTIONS),
});
export const askAnswerResponseSchema = z.object({
  /** The batch the answer opened; the agent's wait returns it. */
  batch: z.number().int().positive(),
  chosen: z.array(z.string()),
});

/** One answered ask in a batch view (`BatchView.answers`). */
export const askAnswerViewSchema = z.object({
  untrusted: z.boolean().optional(),
  askId: z.string(),
  question: z.string(),
  chosen: z.array(z.string()),
  /** The mark the ask card answers, when it was placed with reply_to. */
  replyTo: z.string().optional(),
});
export type AskAnswerView = z.infer<typeof askAnswerViewSchema>;

/** Asks answered into `batch`, oldest answer first. */
export function askAnswersInBatch(
  shapes: Iterable<TLShape>,
  batch: number,
): AskAnswerView[] {
  const found: { at: string; view: AskAnswerView }[] = [];
  for (const shape of shapes) {
    const ask = readAskMeta(shape);
    if (!ask?.answer || ask.answer.batch !== batch) continue;
    const view: AskAnswerView = {
      askId: shape.id,
      question: ask.question,
      chosen: ask.answer.chosen.map((i) => ask.options[i] ?? `option ${i}`),
    };
    if (shape.type === AGENT_CARD_TYPE && shape.props.replyTo)
      view.replyTo = shape.props.replyTo;
    if (ask.answer.untrusted) view.untrusted = true;
    found.push({ at: ask.answer.at, view });
  }
  return found
    .sort((a, b) => a.at.localeCompare(b.at))
    .map((entry) => entry.view);
}

export const ASK_TOOL_BY_ROUTE = { ask: "ask" } as const;

export const ASK_ROUTES = {
  ask: {
    method: "POST",
    path: "/api/ask",
    auth: "session",
    roles: ["agent"],
    query: null,
    body: askRequestSchema,
    response: askResponseSchema,
  },
  askAnswer: {
    method: "POST",
    path: "/api/ask/answer",
    auth: "session",
    roles: ["owner", "edit"],
    query: null,
    body: askAnswerRequestSchema,
    response: askAnswerResponseSchema,
  },
} as const;

export const askBatchFields = {
  /** Asks the human answered; an answer opens a batch of its own, like a Send. */
  answers: z.array(askAnswerViewSchema),
};
