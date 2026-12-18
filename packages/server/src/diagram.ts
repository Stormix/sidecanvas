import type { TLParentId, TLRecord, TLShape } from "@tldraw/tlschema";
import { getIndicesAbove } from "@tldraw/utils";
import {
  estimateAgentCardHeight,
  isAgentCardColor,
} from "@sidecanvas/shared/agent-card";
import type { ApiResponse, ParsedBody } from "@sidecanvas/shared/api";
import { LAYOUT_GAP } from "@sidecanvas/shared/constants";
import type { DiagramNodeShape } from "@sidecanvas/shared/diagram";
import {
  type Bounds,
  boundsCenter,
  boundsFromPoints,
  expandBounds,
  type Point,
  polylineIntersectsBounds,
  unionBounds,
} from "@sidecanvas/shared/geometry";
import {
  buildAgentCardShape,
  buildConnector,
  buildFrameShape,
  buildGeoShape,
  indexAbove,
} from "@sidecanvas/shared/records";
import type { Board } from "./board";
import { type GraphLayout, layoutGraph, type Size } from "./diagram-layout";
import { HttpError } from "./errors";
import { requireShape } from "./placement";
import { findSpace } from "./find-space";
import { itemRef, roundBounds } from "./views";

type DiagramBody = ParsedBody<"diagram">;
type DiagramNode = DiagramBody["nodes"][number];

const CARD_WIDTH = 240;
/** Geo label at size m: 22px draw font, 16px padding. Estimates err on the large side. */
const LABEL_CHAR_WIDTH = 15;
const LABEL_LINE_HEIGHT = 30;
const LABEL_PADDING = 16;
const LABEL_MIN_WIDTH = 140;
const LABEL_MAX_WIDTH = 320;
const GEO_MIN_HEIGHT = 80;
/** How much bigger than the text box each outline must be to hold it. */
const SHAPE_GROWTH = {
  rect: 1,
  ellipse: 1.35,
  diamond: 1.7,
} satisfies Record<Exclude<DiagramNodeShape, "card">, number>;
/** Room above a frame for its title, which tldraw draws outside the frame. */
const FRAME_TITLE_ROOM = 36;
const NODE_GAP = 48;
const ARROW_COLOR = "grey";
const ARROW_CLEARANCE = 12;
const ARC_SAMPLES = 24;
/** Bend that keeps a pair of opposite arrows (a to b and b to a) apart. */
const PAIR_BEND = 40;
/** Room around a curved arrow's arc for its stroke, head and label. */
const ARC_MARGIN = 16;

function nodeSize(node: DiagramNode): Size {
  if (node.shape === "card") {
    return { w: CARD_WIDTH, h: estimateAgentCardHeight(node.text, CARD_WIDTH) };
  }
  const lines = node.text.split("\n");
  const longest = Math.max(...lines.map((l) => l.length));
  const textW = Math.min(
    LABEL_MAX_WIDTH,
    Math.max(LABEL_MIN_WIDTH, longest * LABEL_CHAR_WIDTH + LABEL_PADDING * 2),
  );
  const perLine = Math.max(
    1,
    Math.floor((textW - LABEL_PADDING * 2) / LABEL_CHAR_WIDTH),
  );
  const rows = lines.reduce(
    (sum, l) => sum + Math.max(1, Math.ceil(l.length / perLine)),
    0,
  );
  const textH = rows * LABEL_LINE_HEIGHT + LABEL_PADDING * 2;
  const growth = SHAPE_GROWTH[node.shape];
  return {
    w: Math.round(textW * growth),
    h: Math.round(Math.max(GEO_MIN_HEIGHT, textH * growth)),
  };
}

function rankGap(layout: GraphLayout, body: DiagramBody): number {
  const longestLabel = Math.max(
    0,
    ...body.edges.map((e) => e.label?.length ?? 0),
  );
  if (layout === "flow-right" || layout === "mindmap") {
    return longestLabel === 0 ? 96 : Math.min(320, 80 + longestLabel * 10);
  }
  return longestLabel === 0 ? 88 : 120;
}

function nodeShape(
  node: DiagramNode,
  at: { x: number; y: number },
  size: Size,
  placement: { index: TLShape["index"]; parentId: TLParentId },
): TLShape {
  const p = { ...at, ...placement };
  if (node.shape === "card") {
    const color =
      node.color && isAgentCardColor(node.color) ? node.color : "blue";
    return buildAgentCardShape(p, {
      text: node.text,
      w: size.w,
      h: size.h,
      color,
    });
  }
  return buildGeoShape(p, {
    text: node.text,
    props: {
      geo: node.shape === "rect" ? "rectangle" : node.shape,
      w: size.w,
      h: size.h,
      color: node.color ?? "blue",
      fill: "semi",
      dash: "draw",
      size: "m",
    },
  });
}

/** Points along the arc tldraw draws for `bend` (its middle sits `bend` off the chord's midpoint). */
function arcPoints(a: Point, b: Point, bend: number): Point[] {
  const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
  const u = { x: (b.x - a.x) / len, y: (b.y - a.y) / len };
  const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  const top = { x: mid.x - u.y * bend, y: mid.y + u.x * bend };
  const control = { x: 2 * top.x - mid.x, y: 2 * top.y - mid.y };
  return Array.from({ length: ARC_SAMPLES + 1 }, (_, i) => {
    const t = i / ARC_SAMPLES;
    const s = 1 - t;
    return {
      x: s * s * a.x + 2 * s * t * control.x + t * t * b.x,
      y: s * s * a.y + 2 * s * t * control.y + t * t * b.y,
    };
  });
}

/**
 * 0 for a straight arrow when the straight line between the two nodes clears every other node;
 * otherwise the smallest bend that curves around them. `minimum` separates a pair of opposite edges.
 */
function edgeBend(
  from: Bounds,
  to: Bounds,
  others: readonly Bounds[],
  minimum: number,
): number {
  const a = boundsCenter(from);
  const b = boundsCenter(to);
  const len = Math.hypot(b.x - a.x, b.y - a.y);
  const obstacles = others.map((o) => expandBounds(o, ARROW_CLEARANCE));
  const clear = (bend: number) =>
    !obstacles.some((o) => polylineIntersectsBounds(arcPoints(a, b, bend), o));
  if (minimum === 0 && clear(0)) return 0;
  for (const ratio of [0.15, 0.25, 0.35, 0.5, 0.7]) {
    const size = Math.max(minimum, ratio * len);
    for (const bend of [size, -size]) if (clear(bend)) return bend;
  }
  return Math.max(minimum, 0.25 * len);
}

export type DiagramResponse = ApiResponse<"diagram">;

/** Lays the graph out, finds free space for it and commits every node, arrow and frame at once. */
export function buildDiagram(board: Board, body: DiagramBody): DiagramResponse {
  const index = board.index();
  const anchor =
    body.at === undefined && body.near !== undefined
      ? requireShape(index, body.near)
      : null;

  const position = new Map<string, number>();
  body.nodes.forEach((node, i) => {
    if (position.has(node.id))
      throw new HttpError("bad_request", `node id "${node.id}" is used twice`);
    position.set(node.id, i);
  });
  const edges = body.edges.map((edge) => {
    const from = position.get(edge.from);
    const to = position.get(edge.to);
    const unknown = [edge.from, edge.to].filter((id) => !position.has(id));
    if (from === undefined || to === undefined)
      throw new HttpError(
        "bad_request",
        `edge ${edge.from} -> ${edge.to} names an unknown node: ${unknown.join(", ")}`,
      );
    if (from === to)
      throw new HttpError(
        "bad_request",
        `edge ${edge.from} -> ${edge.to} joins a node to itself`,
      );
    return { from, to, label: edge.label };
  });

  const sizes = body.nodes.map(nodeSize);
  const laid = layoutGraph(sizes, edges, body.layout, {
    node: NODE_GAP,
    rank: rankGap(body.layout, body),
  });
  // Bends are worked out on the bare layout, then curved arrows count towards the diagram's size.
  const laidBounds = laid.map((p, i) => ({
    ...p,
    ...(sizes[i] ?? { w: 0, h: 0 }),
  }));
  const pairs = new Set(edges.map((e) => `${e.from}>${e.to}`));
  const bends = edges.map((edge) => {
    const from = laidBounds[edge.from];
    const to = laidBounds[edge.to];
    if (!from || !to) return 0;
    return edgeBend(
      from,
      to,
      laidBounds.filter((_, i) => i !== edge.from && i !== edge.to),
      pairs.has(`${edge.to}>${edge.from}`) ? PAIR_BEND : 0,
    );
  });
  const arcs = edges.flatMap((edge, k) => {
    const from = laidBounds[edge.from];
    const to = laidBounds[edge.to];
    const bend = bends[k] ?? 0;
    if (!from || !to || bend === 0) return [];
    const points = arcPoints(boundsCenter(from), boundsCenter(to), bend);
    return [expandBounds(boundsFromPoints(points), ARC_MARGIN)];
  });
  const extent = unionBounds([...laidBounds, ...arcs]) ?? {
    x: 0,
    y: 0,
    w: 0,
    h: 0,
  };
  const local = laid.map((p) => ({ x: p.x - extent.x, y: p.y - extent.y }));
  const content: Bounds = { x: 0, y: 0, w: extent.w, h: extent.h };
  const titled = body.title !== undefined;
  const pad = titled ? LAYOUT_GAP : 0;
  const top = titled ? FRAME_TITLE_ROOM : 0;
  const footprint = { w: content.w + pad * 2, h: content.h + pad * 2 + top };
  const pageId = anchor ? index.pageOf(anchor) : index.firstPageId();
  const spot = findSpace(index, {
    pageId,
    size: footprint,
    anchor,
    at: body.at,
  });

  // Children of the frame use frame-local coordinates; otherwise everything is page space.
  const origin = titled ? { x: pad, y: pad } : { x: spot.x, y: spot.y };
  const parentId: TLParentId = pageId;
  const puts: TLRecord[] = [];
  let frame: TLShape | null = null;
  const pageTop = indexAbove(index.childrenOf(pageId));
  if (titled) {
    frame = buildFrameShape(
      { x: spot.x, y: spot.y + top, index: pageTop, parentId },
      {
        name: body.title,
        w: content.w + pad * 2,
        h: content.h + pad * 2,
      },
    );
    puts.push(frame);
  }
  const container: TLParentId = frame ? frame.id : parentId;
  const indices = getIndicesAbove(
    frame ? null : pageTop,
    body.nodes.length + edges.length,
  );
  const nodeBounds: Bounds[] = [];
  const shapes = body.nodes.map((node, i) => {
    const size = sizes[i] ?? { w: 0, h: 0 };
    const at = {
      x: origin.x + (local[i]?.x ?? 0),
      y: origin.y + (local[i]?.y ?? 0),
    };
    nodeBounds.push({ ...at, ...size });
    const index = indices[i];
    if (index === undefined) throw new Error("missing index for diagram node");
    return nodeShape(node, at, size, { index, parentId: container });
  });
  puts.push(...shapes);
  const arrows = edges.map((edge, k) => {
    const from = shapes[edge.from];
    const to = shapes[edge.to];
    const fromBounds = nodeBounds[edge.from];
    const toBounds = nodeBounds[edge.to];
    const arrowIndex = indices[body.nodes.length + k];
    if (!from || !to || !fromBounds || !toBounds || arrowIndex === undefined)
      throw new Error("missing diagram edge end");
    const connector = buildConnector({
      from: { id: from.id, bounds: fromBounds },
      to: { id: to.id, bounds: toBounds },
      index: arrowIndex,
      parentId: container,
      text: edge.label,
      props: {
        color: ARROW_COLOR,
        bend: bends[k] ?? 0,
      },
    });
    puts.push(connector.arrow, ...connector.bindings);
    return connector.arrow.id;
  });

  board.commit({ puts });
  const after = board.index();
  const frameShape = frame ? after.getShape(frame.id) : undefined;
  const nodes: Record<string, string> = {};
  body.nodes.forEach((node, i) => {
    const shape = shapes[i];
    if (shape) nodes[node.id] = shape.id;
  });
  return {
    nodes,
    arrows,
    frame: frameShape ? itemRef(after, frameShape) : null,
    bounds: roundBounds(
      frameShape
        ? after.pageBounds(frameShape)
        : { x: spot.x, y: spot.y, w: content.w, h: content.h },
    ),
  };
}
