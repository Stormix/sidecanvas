import type { TLShape } from "@tldraw/tlschema";
import type { ApiResponse, ParsedBody } from "@sidecanvas/shared/api";
import type { ArrangeAlign } from "@sidecanvas/shared/diagram";
import {
  applyMat,
  type Bounds,
  getShapePageTransform,
  invertMat,
  type Point,
  unionBounds,
} from "@sidecanvas/shared/geometry";
import { readShapeMeta } from "@sidecanvas/shared/marks";
import type { Board } from "./board";
import type { BoardIndex } from "./board-index";
import { gridLayout, type LayoutEdge, treeLayout } from "./diagram-layout";
import { HttpError, notFoundIds } from "./errors";
import { findSpace } from "./find-space";
import { itemRef, roundBounds } from "./views";

type ArrangeBody = ParsedBody<"arrange">;
export type ArrangeResponse = ApiResponse<"arrange">;

function alignOffset(free: number, align: ArrangeAlign): number {
  if (align === "start") return 0;
  return align === "center" ? free / 2 : free;
}

/** Positions relative to the arrangement's top-left. */
function linePositions(
  sizes: readonly Bounds[],
  horizontal: boolean,
  gap: number,
  align: ArrangeAlign,
): Point[] {
  const cross = Math.max(...sizes.map((s) => (horizontal ? s.h : s.w)));
  let at = 0;
  return sizes.map((s) => {
    const offset = alignOffset(cross - (horizontal ? s.h : s.w), align);
    const p = horizontal ? { x: at, y: offset } : { x: offset, y: at };
    at += (horizontal ? s.w : s.h) + gap;
    return p;
  });
}

function gridPositions(
  sizes: readonly Bounds[],
  gap: number,
  align: ArrangeAlign,
  columns: number,
): Point[] {
  const centred = gridLayout(sizes, { node: gap, rank: gap }, columns);
  if (align === "center") return centred;
  // gridLayout centres each shape in its cell; shift to the cell's start or end instead.
  const colW: number[] = [];
  const rowH: number[] = [];
  sizes.forEach((s, i) => {
    const c = i % columns;
    const r = Math.floor(i / columns);
    colW[c] = Math.max(colW[c] ?? 0, s.w);
    rowH[r] = Math.max(rowH[r] ?? 0, s.h);
  });
  return centred.map((p, i) => {
    const s = sizes[i] ?? { w: 0, h: 0 };
    const freeW = (colW[i % columns] ?? 0) - s.w;
    const freeH = (rowH[Math.floor(i / columns)] ?? 0) - s.h;
    const shift = align === "start" ? -0.5 : 0.5;
    return { x: p.x + freeW * shift, y: p.y + freeH * shift };
  });
}

/** Edges between the arranged shapes, read from arrows bound at both ends. */
function boundEdges(
  index: BoardIndex,
  shapes: readonly TLShape[],
): LayoutEdge[] {
  const position = new Map<string, number>(shapes.map((s, i) => [s.id, i]));
  const ends = new Map<string, { start?: number; end?: number }>();
  for (const binding of index.bindings) {
    if (binding.type !== "arrow") continue;
    const at = position.get(binding.toId);
    if (at === undefined) continue;
    const entry = ends.get(binding.fromId) ?? {};
    if (binding.props.terminal === "start") entry.start = at;
    else entry.end = at;
    ends.set(binding.fromId, entry);
  }
  // Sorted so each parent's children keep the order the caller listed them in.
  return [...ends.values()]
    .flatMap((e) =>
      e.start !== undefined && e.end !== undefined
        ? [{ from: e.start, to: e.end }]
        : [],
    )
    .sort((p, q) => p.from - q.from || p.to - q.to);
}

/** Moves the shapes into a row, column, grid or tree, at their current top-left or the nearest free spot. */
export function arrangeShapes(
  board: Board,
  body: ArrangeBody,
): ArrangeResponse {
  const index = board.index();
  const ids = [...new Set(body.ids)];
  const missing = ids.filter((id) => !index.shapeById(id));
  if (missing.length > 0) throw notFoundIds(missing);
  const shapes = ids.flatMap((id) => index.shapeById(id) ?? []);
  if (!body.force) {
    const human = shapes
      .filter((s) => readShapeMeta(s.meta).author !== "agent")
      .map((s) => s.id);
    if (human.length > 0)
      throw new HttpError(
        "protected_shape",
        `these shapes are the human's; pass force: true to move them: ${human.join(", ")}`,
        { ids: human },
      );
  }
  const first = shapes[0];
  if (!first) throw new HttpError("bad_request", "nothing to arrange");
  const pageId = index.pageOf(first);
  if (shapes.some((s) => index.pageOf(s) !== pageId))
    throw new HttpError("bad_request", "the shapes are on different pages");
  const selected = new Set<string>(shapes.map((s) => s.id));
  const roots = shapes.filter(
    (s) => !index.ancestors(s).some((a) => selected.has(a.id)),
  );

  const current = roots.map((s) => index.pageBounds(s));
  const area = unionBounds(current);
  if (!area) throw new HttpError("bad_request", "nothing to arrange");
  const columns =
    body.columns ?? Math.max(1, Math.ceil(Math.sqrt(roots.length)));
  const relative =
    body.as === "row"
      ? linePositions(current, true, body.gap, body.align)
      : body.as === "column"
        ? linePositions(current, false, body.gap, body.align)
        : body.as === "grid"
          ? gridPositions(current, body.gap, body.align, columns)
          : treeLayout(current, boundEdges(index, roots), {
              node: body.gap,
              rank: body.gap * 2,
            });
  const size = {
    w: Math.max(...relative.map((p, i) => p.x + (current[i]?.w ?? 0))),
    h: Math.max(...relative.map((p, i) => p.y + (current[i]?.h ?? 0))),
  };

  const ignore = new Set<string>();
  for (const root of roots) {
    ignore.add(root.id);
    for (const d of index.descendants(root.id)) ignore.add(d.id);
    for (const a of index.ancestors(root)) ignore.add(a.id);
  }
  const origin = findSpace(index, {
    pageId,
    size,
    at: { x: area.x, y: area.y },
    gap: Math.min(body.gap, 40),
    ignore,
  });

  const puts = roots.map((shape, i) => {
    const from = current[i] ?? { x: 0, y: 0 };
    const to = relative[i] ?? { x: 0, y: 0 };
    const delta = { x: origin.x + to.x - from.x, y: origin.y + to.y - from.y };
    const parent = index.shapeById(shape.parentId);
    const local = parent
      ? applyMat(
          { ...invertMat(getShapePageTransform(parent, index)), e: 0, f: 0 },
          delta,
        )
      : delta;
    return { ...shape, x: shape.x + local.x, y: shape.y + local.y };
  });
  board.commit({ puts });
  const after = board.index();
  const moved = roots.flatMap((s) => {
    const shape = after.getShape(s.id);
    return shape ? [itemRef(after, shape)] : [];
  });
  return {
    moved,
    bounds: roundBounds({ x: origin.x, y: origin.y, ...size }),
  };
}
