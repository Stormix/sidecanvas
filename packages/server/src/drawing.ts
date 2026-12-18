import type { TLParentId, TLShape } from "@tldraw/tlschema";
import type { IndexKey } from "@tldraw/utils";
import type { DrawItem } from "@sidecanvas/shared/api";
import type { Point } from "@sidecanvas/shared/geometry";
import {
  buildArrowShape,
  buildDrawShape,
  buildGeoShape,
  buildLineShape,
  buildTextShape,
  type Placement,
} from "@sidecanvas/shared/records";

/** Page units between stroke points, about the spacing of a mouse stroke drawn at a steady pace. */
const STROKE_STEP = 6;
/** Points per stored stroke after filling in long segments. */
const MAX_STORED_POINTS = 5000;

/**
 * Fills long segments with evenly spaced points. tldraw simulates pen pressure from point spacing,
 * so a few far-apart points would render as a thin, wobbly line instead of a hand-drawn stroke.
 */
function densify(points: readonly Point[], closed: boolean): Point[] {
  const path = closed && points[0] ? [...points, points[0]] : [...points];
  let length = 0;
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1];
    const b = path[i];
    if (a && b) length += Math.hypot(b.x - a.x, b.y - a.y);
  }
  const step = Math.max(STROKE_STEP, length / MAX_STORED_POINTS);
  const result: Point[] = path.slice(0, 1);
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1];
    const b = path[i];
    if (!a || !b) continue;
    const count = Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / step);
    for (let k = 1; k < count; k++) {
      const t = k / count;
      result.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
    }
    result.push(b);
  }
  return result;
}

function strokeShape(
  p: Placement,
  item: Extract<DrawItem, { type: "stroke" }>,
): TLShape {
  const points = densify(
    item.points.map(([x, y]) => ({ x, y })),
    item.closed,
  );
  const x = Math.min(...points.map((pt) => pt.x));
  const y = Math.min(...points.map((pt) => pt.y));
  return buildDrawShape(
    { ...p, x, y },
    {
      points: points.map((pt) => ({ x: pt.x - x, y: pt.y - y })),
      isClosed: item.closed,
      props: {
        color: item.color,
        size: item.size,
        dash: item.dash,
        fill: item.closed ? item.fill : "none",
      },
    },
  );
}

function itemShape(p: Placement, item: DrawItem): TLShape {
  const stroke = { color: item.color, size: item.size, dash: item.dash };
  switch (item.type) {
    case "stroke":
      return strokeShape(p, item);
    case "line": {
      const [x, y] = item.from;
      return buildLineShape(
        { ...p, x, y },
        {
          end: { x: item.to[0] - x, y: item.to[1] - y },
          props: stroke,
        },
      );
    }
    case "rect":
    case "ellipse":
      return buildGeoShape(
        { ...p, x: item.x, y: item.y },
        {
          props: {
            geo: item.type === "rect" ? "rectangle" : "ellipse",
            w: item.w,
            h: item.h,
            ...stroke,
            fill: item.fill,
          },
        },
      );
    case "arrow": {
      const [x, y] = item.from;
      return buildArrowShape(
        { ...p, x, y },
        {
          start: { x: 0, y: 0 },
          end: { x: item.to[0] - x, y: item.to[1] - y },
          props: { ...stroke, fill: item.fill },
        },
      );
    }
    case "text":
      return buildTextShape(
        { ...p, x: item.x, y: item.y },
        { text: item.text, props: { color: item.color, size: item.size } },
      );
  }
}

/** Agent-authored tldraw shapes for `items`, in page space under `parentId`, stacked in order. */
export function buildDrawItems(
  items: readonly DrawItem[],
  parentId: TLParentId,
  indices: readonly IndexKey[],
): TLShape[] {
  return items.map((item, i) => {
    const index = indices[i];
    if (index === undefined) throw new Error("missing index for draw item");
    const shape = itemShape({ x: 0, y: 0, index, parentId }, item);
    return { ...shape, opacity: item.opacity };
  });
}
