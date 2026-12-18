import { isShapeId, type TLShape } from "@tldraw/tlschema";
import type {
  BatchView,
  BoardItem,
  ItemRef,
  MarkView,
  TargetView,
  WireBounds,
} from "@sidecanvas/shared/api";
import { ACTIVITY_TEXT_LENGTH } from "@sidecanvas/shared/constants";
import {
  getShapeText,
  itemKind,
  shapeDetail,
  summarizeShape,
} from "@sidecanvas/shared/describe";
import {
  type Bounds,
  computeMarkTargets,
  getArrowPageTerminals,
  getStrokePagePoints,
  isStrokeClosed,
  type MarkGeometry,
  type TargetCandidate,
  type TargetRelation,
  unionBounds,
} from "@sidecanvas/shared/geometry";
import { askAnswersInBatch } from "@sidecanvas/shared/ask";
import { checklistChangesInBatch } from "@sidecanvas/shared/checklist";
import { type BatchRecord, readShapeMeta } from "@sidecanvas/shared/marks";
import type { BoardIndex } from "./board-index";

export function roundBounds(b: Bounds): WireBounds {
  const x = Math.round(b.x);
  const y = Math.round(b.y);
  return {
    x,
    y,
    w: Math.max(0, Math.round(b.x + b.w) - x),
    h: Math.max(0, Math.round(b.y + b.h) - y),
  };
}

export function itemRef(index: BoardIndex, shape: TLShape): ItemRef {
  return {
    id: shape.id,
    kind: itemKind(shape),
    bounds: roundBounds(index.pageBounds(shape)),
  };
}

function isContainer(shape: TLShape): boolean {
  return shape.type === "frame" || shape.type === "group";
}

function nearestFrame(index: BoardIndex, shape: TLShape): TLShape | null {
  return index.ancestors(shape).find((a) => a.type === "frame") ?? null;
}

function strokePoints(index: BoardIndex, shape: TLShape) {
  if (shape.type === "draw") {
    return {
      points: getStrokePagePoints(shape, index),
      isClosedProp: shape.props.isClosed,
    };
  }
  if (shape.type === "highlight") {
    return { points: getStrokePagePoints(shape, index), isClosedProp: false };
  }
  return null;
}

function markGeometry(index: BoardIndex, shape: TLShape): MarkGeometry {
  const stroke = strokePoints(index, shape);
  if (stroke) return { kind: "stroke", id: shape.id, ...stroke };
  if (shape.type === "arrow") {
    const t = getArrowPageTerminals(shape, index);
    return {
      kind: "arrow",
      id: shape.id,
      start: t.start,
      end: t.end,
      startBinding: t.startBinding,
      endBinding: t.endBinding,
    };
  }
  return {
    kind: "area",
    id: shape.id,
    bounds: index.pageBounds(shape),
    encloses: shape.type === "geo" && shape.props.fill === "none",
  };
}

/** Shapes a mark can point at: everything else on its page except arrows, which are connectors. */
function targetCandidates(index: BoardIndex, mark: TLShape): TargetCandidate[] {
  const pageId = index.pageOf(mark);
  return index
    .shapesOnPage(pageId)
    .filter((s) => s.id !== mark.id && s.type !== "arrow")
    .map((s) => ({
      id: s.id,
      bounds: index.pageBounds(s),
      isContainer: isContainer(s),
    }));
}

const RELATION_WORDS = {
  circled: "around",
  crossed: "over",
  "arrow-to": "to",
  "arrow-from": "from",
  overlaps: "on",
  near: "near",
} satisfies Record<TargetRelation, string>;

function markNoun(
  shape: TLShape,
  geometry: MarkGeometry,
  relation: TargetRelation,
): string {
  if (shape.type === "draw" && geometry.kind === "stroke") {
    if (isStrokeClosed(geometry.points, geometry.isClosedProp)) return "circle";
    return relation === "crossed" ? "cross-out" : "stroke";
  }
  return shape.type === "geo" ? shape.props.geo : itemKind(shape);
}

/**
 * One short line for the human, as the queue and timeline show it. A sent mark without text of its own
 * (a pen circle, a cross-out, a bare arrow) is named by what it points at, such as
 * `circle around card "Hi, I am listening"`; everything else reads as `summarizeShape`.
 */
export function describeShape(index: BoardIndex, shape: TLShape): string {
  const meta = readShapeMeta(shape.meta);
  if (meta.author !== "human" || !meta.mark || getShapeText(shape) !== "") {
    return summarizeShape(shape, ACTIVITY_TEXT_LENGTH);
  }
  const geometry = markGeometry(index, shape);
  const [first, ...rest] = computeMarkTargets(
    geometry,
    targetCandidates(index, shape),
  );
  const target = first ? index.shapeById(first.id) : undefined;
  if (!first || !target) return summarizeShape(shape, ACTIVITY_TEXT_LENGTH);
  const more = rest.length > 0 ? ` and ${rest.length} more` : "";
  return `${markNoun(shape, geometry, first.relation)} ${RELATION_WORDS[first.relation]} ${summarizeShape(target, ACTIVITY_TEXT_LENGTH)}${more}`;
}

type MarkWithTargets = { view: MarkView; targetBounds: Bounds[] };

function buildMark(
  index: BoardIndex,
  shape: TLShape,
  batch: number,
): MarkWithTargets | null {
  const meta = readShapeMeta(shape.meta);
  const mark = meta.mark;
  if (
    meta.author !== "human" ||
    !mark ||
    mark.status === "draft" ||
    mark.batch !== batch
  ) {
    return null;
  }
  const targets: TargetView[] = [];
  const targetBounds: Bounds[] = [];
  const geometry = markGeometry(index, shape);
  for (const hit of computeMarkTargets(
    geometry,
    targetCandidates(index, shape),
  )) {
    const target = index.shapeById(hit.id);
    if (!target) continue;
    targets.push({
      id: target.id,
      relation: hit.relation,
      kind: itemKind(target),
      author: readShapeMeta(target.meta).author,
      summary: summarizeShape(target),
    });
    targetBounds.push(index.pageBounds(target));
  }
  const view: MarkView = {
    id: shape.id,
    kind: itemKind(shape),
    author: "human",
    text: getShapeText(shape),
    bounds: roundBounds(index.pageBounds(shape)),
    status: mark.status,
    batch,
    targets,
  };
  if (shape.meta.untrusted === true) view.untrusted = true;
  const detail = shapeDetail(shape);
  if (detail !== undefined) view.detail = detail;
  if (geometry.kind === "stroke") {
    view.stroke = isStrokeClosed(geometry.points, geometry.isClosedProp)
      ? "closed"
      : "open";
  }
  if (mark.resolution !== undefined) view.resolution = mark.resolution;
  const frame = nearestFrame(index, shape);
  if (frame) view.parent = { id: frame.id, summary: summarizeShape(frame) };
  return { view, targetBounds };
}

/**
 * A batch as the agent reads it, built from the board as it is now. A mark belongs to the batch it
 * was last sent in; marks edited back to drafts or deleted since are left out.
 */
export function buildBatchView(
  index: BoardIndex,
  record: BatchRecord,
  options: { onlyOpen: boolean },
): BatchView {
  const marks: MarkView[] = [];
  const regionParts: Bounds[] = [];
  for (const id of record.marks) {
    const shape = index.shapeById(id);
    if (!shape) continue;
    const built = buildMark(index, shape, record.batch);
    if (!built || (options.onlyOpen && built.view.status !== "open")) continue;
    if (record.untrusted) built.view.untrusted = true;
    marks.push(built.view);
    regionParts.push(built.view.bounds, ...built.targetBounds);
  }
  const region = unionBounds(regionParts);
  const shapes = [...index.shapes.values()];
  const batch: BatchView = {
    batch: record.batch,
    sentAt: record.sentAt,
    marks,
    removed: record.removed.map((item) => ({ ...item })),
    region: region ? roundBounds(region) : null,
    answers: askAnswersInBatch(shapes, record.batch),
    checklist: checklistChangesInBatch(shapes, record.batch),
  };
  if (
    record.untrusted ||
    [...marks, ...batch.answers, ...batch.checklist].some((e) => e.untrusted)
  )
    batch.untrusted = true;
  return batch;
}

/** True when some mark of the batch is still open on the board. */
export function batchHasOpenMarks(
  index: BoardIndex,
  record: BatchRecord,
): boolean {
  return record.marks.some((id) => {
    const shape = index.shapeById(id);
    const mark = shape ? readShapeMeta(shape.meta).mark : undefined;
    return mark?.status === "open" && mark.batch === record.batch;
  });
}

export function buildBoardItem(index: BoardIndex, shape: TLShape): BoardItem {
  const meta = readShapeMeta(shape.meta);
  const item: BoardItem = {
    id: shape.id,
    kind: itemKind(shape),
    author: meta.author,
    bounds: roundBounds(index.pageBounds(shape)),
  };
  const text = getShapeText(shape);
  if (text) item.text = text;
  const detail = shapeDetail(shape);
  if (detail !== undefined) item.detail = detail;
  if (isShapeId(shape.parentId)) item.parent = shape.parentId;
  const mark = meta.mark;
  if (
    meta.author === "human" &&
    mark &&
    mark.status !== "draft" &&
    mark.batch !== undefined
  ) {
    item.mark =
      mark.resolution === undefined
        ? { status: mark.status, batch: mark.batch }
        : {
            status: mark.status,
            batch: mark.batch,
            resolution: mark.resolution,
          };
  }
  if (shape.type === "arrow") {
    for (const binding of index.getArrowBindings(shape.id)) {
      if (binding.props.terminal === "start") item.from = binding.toId;
      else item.to = binding.toId;
    }
  }
  if (shape.type === "agent-card" && shape.props.replyTo)
    item.replyTo = shape.props.replyTo;
  if ("color" in shape.props && typeof shape.props.color === "string")
    item.color = shape.props.color;
  return item;
}

/** Board outline order: top to bottom, then left to right, then id. */
export type OrderKey = { y: number; x: number; id: string };

export function orderKey(item: { id: string; bounds: WireBounds }): OrderKey {
  return { y: item.bounds.y, x: item.bounds.x, id: item.id };
}

export function compareOrder(a: OrderKey, b: OrderKey): number {
  if (a.y !== b.y) return a.y - b.y;
  if (a.x !== b.x) return a.x - b.x;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}
