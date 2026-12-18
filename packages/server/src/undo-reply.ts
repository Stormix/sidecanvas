import {
  isShapeId,
  type TLRecord,
  type TLShape,
  type TLShapeId,
} from "@tldraw/tlschema";
import { getIndicesBetween } from "@tldraw/utils";
import type { ActivityAction, ActivityTool } from "@sidecanvas/shared/api";
import { itemKind } from "@sidecanvas/shared/describe";
import {
  applyMat,
  getShapePageTransform,
  invertMat,
} from "@sidecanvas/shared/geometry";
import { openMark, readShapeMeta, withMark } from "@sidecanvas/shared/marks";
import type { UndoReplyResponse } from "@sidecanvas/shared/undo-reply";
import { plural } from "@sidecanvas/shared/text";
import type { BoardApp } from "./board-api";
import type { BoardIndex } from "./board-index";
import { describeShape } from "./views";

/**
 * Which of an action's `shapeIds` it created: all of them, or only the first (group_section's
 * frame; the rest are the shapes it wrapped). Other tools only touch existing shapes.
 */
const CREATED_BY_TOOL = new Map<ActivityTool, "all" | "first">([
  ["add_card", "all"],
  ["add_image", "all"],
  ["connect", "all"],
  ["draw", "all"],
  ["group_section", "first"],
  ["diagram", "all"],
  ["ask", "all"],
  ["checklist", "all"],
  ["embed", "all"],
]);

type Round = number | null;

function isRoundAction(action: ActivityAction): boolean {
  return CREATED_BY_TOOL.has(action.tool) || action.tool === "resolve_marks";
}

function createdIds(action: ActivityAction): string[] {
  const mode = CREATED_BY_TOOL.get(action.tool);
  if (mode === "all") return action.shapeIds;
  if (mode === "first") return action.shapeIds.slice(0, 1);
  return [];
}

function item(index: BoardIndex, shape: TLShape) {
  return {
    id: shape.id,
    kind: itemKind(shape),
    summary: describeShape(index, shape),
  };
}

/** Moves the children of a frame or group that is going away onto its parent, where they render now. */
function releaseChildren(
  index: BoardIndex,
  container: TLShape,
  keep: readonly TLShape[],
): TLShape[] {
  if (keep.length === 0) return [];
  const parent = isShapeId(container.parentId)
    ? index.getShape(container.parentId)
    : undefined;
  const toParent = parent
    ? invertMat(getShapePageTransform(parent, index))
    : null;
  const siblings = index.childrenOf(container.parentId);
  const above = siblings.find((s) => s.index > container.index)?.index;
  const indices = getIndicesBetween(container.index, above, keep.length);
  return keep.map((child, i) => {
    const page = getShapePageTransform(child, index);
    const at = toParent
      ? applyMat(toParent, { x: page.e, y: page.f })
      : { x: page.e, y: page.f };
    return {
      ...child,
      parentId: container.parentId,
      x: at.x,
      y: at.y,
      rotation: child.rotation + container.rotation,
      index: indices[i] ?? child.index,
    };
  });
}

/**
 * POST /api/undo-reply: deletes the shapes the agent created while answering one batch and
 * reopens the marks it resolved then. Reads the activity log, so it reaches the current and the
 * previous round of this server process. Idempotent: shapes already gone and marks no longer
 * resolved by the agent are skipped.
 */
export async function undoReply(
  app: BoardApp,
  body: { batch?: number | undefined },
): Promise<UndoReplyResponse> {
  const actions = app.activity.snapshot().actions.filter(isRoundAction);
  const rounds = [...new Set(actions.map((a): Round => a.batch))];
  const round: Round | undefined =
    body.batch !== undefined ? body.batch : actions.at(-1)?.batch;
  const empty: UndoReplyResponse = {
    batch: round ?? null,
    removed: [],
    reopened: [],
    released: [],
    rounds,
  };
  if (round === undefined) return empty;
  const inRound = actions.filter((a) => a.batch === round);

  const index = app.board.index();
  const doomed = new Set<TLShapeId>();
  for (const id of inRound.flatMap(createdIds)) {
    const shape = index.shapeById(id);
    if (shape && readShapeMeta(shape.meta).author === "agent")
      doomed.add(shape.id);
  }
  const reopen: TLShape[] = [];
  for (const id of new Set(
    inRound.filter((a) => a.tool === "resolve_marks").flatMap((a) => a.markIds),
  )) {
    const shape = index.shapeById(id);
    if (!shape) continue;
    const meta = readShapeMeta(shape.meta);
    const mark = meta.mark;
    if (
      meta.author === "human" &&
      mark?.status === "resolved" &&
      mark.resolvedBy === "agent" &&
      mark.batch !== undefined
    )
      reopen.push({
        ...shape,
        meta: withMark(shape.meta, openMark(mark.batch)),
      });
  }
  if (doomed.size === 0 && reopen.length === 0) return empty;

  return app.activity.track(
    "delete_shapes",
    () => {
      const released: TLShape[] = [];
      for (const id of doomed) {
        const shape = index.shapeById(id);
        if (!shape || (shape.type !== "frame" && shape.type !== "group"))
          continue;
        const keep = index
          .getChildren(shape.id)
          .filter((c) => !doomed.has(c.id));
        released.push(...releaseChildren(index, shape, keep));
      }
      const puts: TLRecord[] = [...released, ...reopen];
      if (puts.length > 0) app.board.commit({ puts });
      const deleted =
        doomed.size > 0
          ? app.editor.deleteShapes({ ids: [...doomed], force: false }).deleted
          : [];
      const after = app.board.index();
      return {
        batch: round,
        removed: deleted.flatMap((id) => {
          const shape = index.shapeById(id);
          return shape ? [item(index, shape)] : [];
        }),
        reopened: reopen.map((shape) => item(after, shape)),
        released: released.map((shape) => shape.id),
        rounds,
      } satisfies UndoReplyResponse;
    },
    (result) => ({
      summary: `undid ${round === null ? "the reply" : `the reply to batch ${round}`}: removed ${plural(result.removed.length, "shape")}, reopened ${plural(result.reopened.length, "mark")}`,
      shapeIds: result.removed.map((r) => r.id),
      marks: [],
    }),
  );
}
