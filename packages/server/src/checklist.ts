import {
  AGENT_CARD_TYPE,
  type TLAgentCardShape,
} from "@sidecanvas/shared/agent-card";
import { API } from "@sidecanvas/shared/api";
import {
  CHECKLIST_MAX_ITEMS,
  type ChecklistMeta,
  checklistCardText,
  checklistMetaJson,
  checklistView,
  estimateChecklistCardHeight,
  readChecklistMeta,
} from "@sidecanvas/shared/checklist";
import { truncateText } from "@sidecanvas/shared/describe";
import { plural } from "@sidecanvas/shared/text";
import type { RouteHandler } from "./board-api";
import type { BoardIndex } from "./board-index";
import { HttpError } from "./errors";
import { parseWith } from "./http";
import { placeCard, requireShape } from "./placement";
import { itemRef } from "./views";

type ChecklistCardShape = {
  shape: TLAgentCardShape;
  checklist: ChecklistMeta;
};

function requireChecklist(index: BoardIndex, id: string): ChecklistCardShape {
  const shape = requireShape(index, id);
  const checklist = readChecklistMeta(shape);
  if (!checklist || shape.type !== AGENT_CARD_TYPE)
    throw new HttpError("bad_request", `${id} is not a checklist card`, {
      ids: [id],
    });
  return { shape, checklist };
}

function rejectBadIndices(indices: readonly number[], count: number): void {
  const bad = indices.filter((i) => i >= count);
  if (bad.length > 0)
    throw new HttpError(
      "bad_request",
      `the checklist has items 0 to ${count - 1}; no item ${bad.join(", ")}`,
      { items: bad },
    );
}

function withChecklist(
  shape: TLAgentCardShape,
  checklist: ChecklistMeta,
  grow: boolean,
): TLAgentCardShape {
  const h = grow
    ? Math.max(
        shape.props.h,
        estimateChecklistCardHeight(checklist, shape.props.w),
      )
    : shape.props.h;
  return {
    ...shape,
    props: { ...shape.props, text: checklistCardText(checklist), h },
    meta: { ...shape.meta, checklist: checklistMetaJson(checklist) },
  };
}

function title(checklist: ChecklistMeta): string {
  return `"${truncateText(checklist.title, 32)}"`;
}

export const checklistHandlers = {
  checklist: async (app, request) => {
    const body = parseWith(API.checklist.body, await request.json());
    const checklist: ChecklistMeta = {
      title: body.title,
      items: body.items.map((text) => ({ text, checked: false })),
    };
    return app.activity.track(
      "checklist",
      () => {
        const { card } = placeCard(app.board, {
          text: checklistCardText(checklist),
          h: estimateChecklistCardHeight(checklist, body.width),
          width: body.width,
          color: body.color,
          meta: { checklist: checklistMetaJson(checklist) },
          near: body.near,
          at: body.at,
          arrow: false,
        });
        return { card, checklist: checklistView(card.id, checklist) };
      },
      (result) => ({
        summary: `checklist ${title(checklist)} with ${plural(checklist.items.length, "item")}`,
        shapeIds: [result.card.id],
        marks: [body.near],
      }),
    );
  },

  /** The agent ticks, unticks or adds items. Its ticks replace any unreported human change. */
  checklistUpdate: async (app, request) => {
    const body = parseWith(API.checklistUpdate.body, await request.json());
    let ticked = 0;
    return app.activity.track(
      "checklist_update",
      () => {
        const { shape, checklist } = requireChecklist(
          app.board.index(),
          body.id,
        );
        const count = checklist.items.length;
        const check = new Set(body.check ?? []);
        const uncheck = new Set(body.uncheck ?? []);
        rejectBadIndices([...check, ...uncheck], count);
        const added = body.add ?? [];
        if (count + added.length > CHECKLIST_MAX_ITEMS)
          throw new HttpError(
            "bad_request",
            `a checklist holds at most ${CHECKLIST_MAX_ITEMS} items`,
          );
        const items = checklist.items.map((item, i) => {
          if (!check.has(i) && !uncheck.has(i)) return item;
          if (check.has(i) && !item.checked) ticked++;
          return {
            text: item.text,
            checked: check.has(i),
            by: "agent" as const,
          };
        });
        for (const text of added) items.push({ text, checked: false });
        const next: ChecklistMeta = { ...checklist, items };
        const updated = withChecklist(shape, next, added.length > 0);
        app.board.commit({ puts: [updated] });
        return {
          card: itemRef(app.board.index(), updated),
          checklist: checklistView(shape.id, next),
        };
      },
      (result) => {
        const parts: string[] = [];
        if (ticked > 0) parts.push(`ticked ${plural(ticked, "item")}`);
        if (body.uncheck?.length)
          parts.push(`unticked ${plural(body.uncheck.length, "item")}`);
        if (body.add?.length)
          parts.push(`added ${plural(body.add.length, "item")}`);
        const done = result.checklist.items.filter((i) => i.checked).length;
        return {
          summary: `${parts.join(", ") || "updated"} on ${title(result.checklist)}, ${done} of ${result.checklist.items.length} done`,
          shapeIds: [result.card.id],
          marks: [],
        };
      },
    );
  },

  /** The human's click on a box, from the board tab. Reported with the next batch. */
  checklistTick: async (app, request) => {
    const body = parseWith(API.checklistTick.body, await request.json());
    request.checkAccess?.();
    const { shape, checklist } = requireChecklist(app.board.index(), body.id);
    rejectBadIndices([body.item], checklist.items.length);
    const reportIn = app.board.docMeta.cursor + 1;
    const items = checklist.items.map((item, i) => {
      if (i !== body.item) return item;
      const next = {
        text: item.text,
        checked: body.checked,
        by: "human" as const,
        report: reportIn,
      };
      return request.untrusted ? { ...next, untrusted: true } : next;
    });
    app.board.commit({
      puts: [withChecklist(shape, { ...checklist, items }, false)],
    });
    return { reportIn };
  },
} satisfies {
  checklist: RouteHandler<"checklist">;
  checklistUpdate: RouteHandler<"checklistUpdate">;
  checklistTick: RouteHandler<"checklistTick">;
};
