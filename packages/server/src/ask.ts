import {
  AGENT_CARD_TYPE,
  type TLAgentCardShape,
} from "@sidecanvas/shared/agent-card";
import { API } from "@sidecanvas/shared/api";
import {
  type AskMeta,
  askCardText,
  askMetaJson,
  estimateAskCardHeight,
  readAskMeta,
} from "@sidecanvas/shared/ask";
import { truncateText } from "@sidecanvas/shared/describe";
import type { BatchRecord } from "@sidecanvas/shared/marks";
import type { RouteHandler } from "./board-api";
import type { BoardIndex } from "./board-index";
import { HttpError } from "./errors";
import { parseWith } from "./http";
import { placeCard, requireShape } from "./placement";

type AskCardShape = { shape: TLAgentCardShape; ask: AskMeta };

/** The ask card behind `id`, or a not_found / bad_request error. */
function requireAsk(index: BoardIndex, id: string): AskCardShape {
  const shape = requireShape(index, id);
  const ask = readAskMeta(shape);
  if (!ask || shape.type !== AGENT_CARD_TYPE)
    throw new HttpError("bad_request", `${id} is not an ask card`, {
      ids: [id],
    });
  return { shape, ask };
}

export const askHandlers = {
  ask: async (app, request) => {
    const body = parseWith(API.ask.body, await request.json());
    const ask: AskMeta = {
      question: body.question,
      options: body.options,
      multi: body.multi,
    };
    return app.activity.track(
      "ask",
      () =>
        placeCard(app.board, {
          text: askCardText(ask),
          h: estimateAskCardHeight(ask, body.width),
          width: body.width,
          color: body.color,
          meta: { ask: askMetaJson(ask) },
          replyTo: body.replyTo,
          near: body.near,
          at: body.at,
          arrow: true,
        }),
      (result) => ({
        summary: `asked "${truncateText(body.question, 40)}" with ${body.options.length} options`,
        shapeIds: [result.card.id, result.arrow?.id],
        marks: [body.replyTo, body.near],
      }),
    );
  },

  /**
   * The human's click, from the board tab. Records the answer on the card and opens a batch of its
   * own, which wakes the agent's wait like a Send. Drafts and pending removals stay for the next Send.
   */
  askAnswer: async (app, request) => {
    const body = parseWith(API.askAnswer.body, await request.json());
    request.checkAccess?.();
    const { shape, ask } = requireAsk(app.board.index(), body.id);
    if (ask.answer)
      throw new HttpError("bad_request", "this question is already answered", {
        ids: [body.id],
      });
    const chosen = [...new Set(body.chosen)].sort((a, b) => a - b);
    if (chosen.some((i) => i >= ask.options.length))
      throw new HttpError(
        "bad_request",
        `options are numbered 0 to ${ask.options.length - 1}`,
      );
    if (!ask.multi && chosen.length !== 1)
      throw new HttpError("bad_request", "choose exactly one option");
    const meta = app.board.docMeta;
    const batch = meta.cursor + 1;
    const at = new Date().toISOString();
    const answered: AskMeta = {
      ...ask,
      answer: request.untrusted
        ? { chosen, at, batch, untrusted: true }
        : { chosen, at, batch },
    };
    const record: BatchRecord = { batch, sentAt: at, marks: [], removed: [] };
    if (request.untrusted) record.untrusted = true;
    const card: TLAgentCardShape = {
      ...shape,
      props: { ...shape.props, text: askCardText(answered) },
      meta: { ...shape.meta, ask: askMetaJson(answered) },
    };
    app.board.commit({
      puts: [card],
      docMeta: { ...meta, cursor: batch, batches: [...meta.batches, record] },
    });
    app.queue.wakeWaiters();
    return { batch, chosen: chosen.map((i) => ask.options[i] ?? "") };
  },
} satisfies {
  ask: RouteHandler<"ask">;
  askAnswer: RouteHandler<"askAnswer">;
};
