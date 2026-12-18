import {
  b64Vecs,
  isShapeId,
  type TLArrowBinding,
  type TLArrowShape,
  type TLDefaultSizeStyle,
  type TLDrawShape,
  type TLDrawShapeSegment,
  type TLHighlightShape,
  type TLShape,
  type TLShapeId,
  type TLTextShape,
} from "@tldraw/tlschema";
import {
  ARROW_TERMINAL_MARGIN,
  CLOSED_STROKE_RATIO,
  ENCLOSE_RATIO,
  MAX_TARGETS_PER_MARK,
  NEAR_DISTANCE,
} from "./constants";
import { plainTextFromRichText } from "./rich-text";

export type Point = { x: number; y: number };
export type Bounds = { x: number; y: number; w: number; h: number };

export function distance(a: Point, b: Point): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

export function boundsFromPoints(points: readonly Point[]): Bounds {
  if (points.length === 0) return { x: 0, y: 0, w: 0, h: 0 };
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const p of points) {
    minX = Math.min(minX, p.x);
    minY = Math.min(minY, p.y);
    maxX = Math.max(maxX, p.x);
    maxY = Math.max(maxY, p.y);
  }
  return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
}

export function unionBounds(list: readonly Bounds[]): Bounds | null {
  if (list.length === 0) return null;
  return boundsFromPoints(list.flatMap(boundsCorners));
}

export function boundsCorners(b: Bounds): Point[] {
  return [
    { x: b.x, y: b.y },
    { x: b.x + b.w, y: b.y },
    { x: b.x + b.w, y: b.y + b.h },
    { x: b.x, y: b.y + b.h },
  ];
}

export function expandBounds(b: Bounds, by: number): Bounds {
  return { x: b.x - by, y: b.y - by, w: b.w + by * 2, h: b.h + by * 2 };
}

export function boundsCenter(b: Bounds): Point {
  return { x: b.x + b.w / 2, y: b.y + b.h / 2 };
}

export function boundsArea(b: Bounds): number {
  return b.w * b.h;
}

export function intersectionArea(a: Bounds, b: Bounds): number {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  return w > 0 && h > 0 ? w * h : 0;
}

/** True when the two boxes share interior area; touching edges do not overlap. */
export function boundsOverlap(a: Bounds, b: Bounds): boolean {
  return intersectionArea(a, b) > 0;
}

export function boundsContains(outer: Bounds, inner: Bounds): boolean {
  return (
    inner.x >= outer.x &&
    inner.y >= outer.y &&
    inner.x + inner.w <= outer.x + outer.w &&
    inner.y + inner.h <= outer.y + outer.h
  );
}

export function boundsContainPoint(b: Bounds, p: Point): boolean {
  return p.x >= b.x && p.x <= b.x + b.w && p.y >= b.y && p.y <= b.y + b.h;
}

/** Gap between two boxes; 0 when they touch or overlap. */
export function boundsDistance(a: Bounds, b: Bounds): number {
  const dx = Math.max(0, Math.max(a.x, b.x) - Math.min(a.x + a.w, b.x + b.w));
  const dy = Math.max(0, Math.max(a.y, b.y) - Math.min(a.y + a.h, b.y + b.h));
  return Math.hypot(dx, dy);
}

/** Even-odd rule, so self-intersecting freehand loops behave predictably. */
export function pointInPolygon(p: Point, polygon: readonly Point[]): boolean {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const a = polygon[i];
    const b = polygon[j];
    if (!a || !b) continue;
    if (
      a.y > p.y !== b.y > p.y &&
      p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x
    ) {
      inside = !inside;
    }
  }
  return inside;
}

function orientation(a: Point, b: Point, c: Point): number {
  const v = (b.y - a.y) * (c.x - b.x) - (b.x - a.x) * (c.y - b.y);
  return v === 0 ? 0 : v > 0 ? 1 : -1;
}

function onSegment(a: Point, p: Point, b: Point): boolean {
  return (
    p.x <= Math.max(a.x, b.x) &&
    p.x >= Math.min(a.x, b.x) &&
    p.y <= Math.max(a.y, b.y) &&
    p.y >= Math.min(a.y, b.y)
  );
}

/** Closed-segment intersection test, including touching and collinear overlap. */
export function segmentsIntersect(
  a1: Point,
  a2: Point,
  b1: Point,
  b2: Point,
): boolean {
  const o1 = orientation(a1, a2, b1);
  const o2 = orientation(a1, a2, b2);
  const o3 = orientation(b1, b2, a1);
  const o4 = orientation(b1, b2, a2);
  if (o1 !== o2 && o3 !== o4) return true;
  if (o1 === 0 && onSegment(a1, b1, a2)) return true;
  if (o2 === 0 && onSegment(a1, b2, a2)) return true;
  if (o3 === 0 && onSegment(b1, a1, b2)) return true;
  if (o4 === 0 && onSegment(b1, a2, b2)) return true;
  return false;
}

/** True when any vertex lies in the box or any segment crosses one of its edges. */
export function polylineIntersectsBounds(
  polyline: readonly Point[],
  b: Bounds,
): boolean {
  if (polyline.some((p) => boundsContainPoint(b, p))) return true;
  const corners = boundsCorners(b);
  for (let i = 1; i < polyline.length; i++) {
    const p = polyline[i - 1];
    const q = polyline[i];
    if (!p || !q) continue;
    for (let k = 0; k < 4; k++) {
      const c = corners[k];
      const d = corners[(k + 1) % 4];
      if (c && d && segmentsIntersect(p, q, c, d)) return true;
    }
  }
  return false;
}

/** Fraction of the box's area inside the polygon, estimated on an n×n grid of cell centres. */
export function enclosedFraction(
  polygon: readonly Point[],
  b: Bounds,
  samplesPerAxis = 12,
): number {
  if (polygon.length < 3) return 0;
  let inside = 0;
  for (let i = 0; i < samplesPerAxis; i++) {
    for (let j = 0; j < samplesPerAxis; j++) {
      const p = {
        x: b.x + ((i + 0.5) / samplesPerAxis) * b.w,
        y: b.y + ((j + 0.5) / samplesPerAxis) * b.h,
      };
      if (pointInPolygon(p, polygon)) inside++;
    }
  }
  return inside / (samplesPerAxis * samplesPerAxis);
}

/**
 * Decodes tldraw draw/highlight segments to shape-local points. A segment without `dim` is
 * 3D (x, y, pressure); mouse strokes carry `dim: 2`. Straight segments yield their two endpoints.
 */
export function decodeDrawSegments(
  segments: readonly TLDrawShapeSegment[],
  scaleX = 1,
  scaleY = 1,
): Point[] {
  const points: Point[] = [];
  for (const segment of segments) {
    for (const p of b64Vecs.decodePoints(segment.path, segment.dim)) {
      points.push({ x: p.x * scaleX, y: p.y * scaleY });
    }
  }
  return points;
}

/**
 * Closed if tldraw marked it closed, or the pen comes back within CLOSED_STROKE_RATIO of the bbox
 * diagonal of where it started: at its end, or anywhere in its last quarter, since a hand-drawn
 * circle often overshoots its start before the pen lifts.
 */
export function isStrokeClosed(
  points: readonly Point[],
  isClosedProp: boolean,
): boolean {
  if (isClosedProp) return true;
  const first = points[0];
  if (points.length < 3 || !first) return false;
  const b = boundsFromPoints(points);
  const reach = CLOSED_STROKE_RATIO * Math.hypot(b.w, b.h);
  const tail = points.slice(Math.floor(points.length * 0.75));
  return reach > 0 && tail.some((point) => distance(first, point) < reach);
}

export const TARGET_RELATIONS = [
  "circled",
  "crossed",
  "arrow-to",
  "arrow-from",
  "overlaps",
  "near",
] as const;
export type TargetRelation = (typeof TARGET_RELATIONS)[number];

/**
 * A shape a mark may refer to, in page space. `isContainer` marks frames and groups: a container
 * that wholly contains the mark is its surroundings, not its target, unless it is circled or arrowed.
 */
export type TargetCandidate = {
  id: string;
  bounds: Bounds;
  isContainer: boolean;
};

/**
 * A mark reduced to page-space geometry.
 * - `stroke`: draw/highlight shapes (points from `getStrokePagePoints`).
 * - `arrow`: terminals from `getArrowPageTerminals`; a bound terminal names its shape.
 * - `area`: notes, text, images and geo shapes. `encloses` is for unfilled geo outlines drawn
 *   around things: shapes they mostly contain count as circled.
 */
export type MarkGeometry =
  | {
      kind: "stroke";
      id: string;
      points: readonly Point[];
      isClosedProp: boolean;
    }
  | {
      kind: "arrow";
      id: string;
      start: Point;
      end: Point;
      startBinding: string | null;
      endBinding: string | null;
    }
  | { kind: "area"; id: string; bounds: Bounds; encloses: boolean };

export type TargetHit = {
  id: string;
  relation: TargetRelation;
  distance: number;
};

export function computeMarkTargets(
  mark: MarkGeometry,
  candidates: readonly TargetCandidate[],
): TargetHit[] {
  const others = candidates.filter((c) => c.id !== mark.id);
  const hits =
    mark.kind === "stroke"
      ? strokeTargets(mark.points, mark.isClosedProp, others)
      : mark.kind === "arrow"
        ? arrowTargets(mark, others)
        : areaTargets(mark.bounds, mark.encloses, others);
  return hits.slice(0, MAX_TARGETS_PER_MARK);
}

/** Fraction of `inner`'s area that lies inside `outer`; 0 for an empty `inner`. */
export function coveredFraction(outer: Bounds, inner: Bounds): number {
  const area = boundsArea(inner);
  return area > 0 ? intersectionArea(outer, inner) / area : 0;
}

function isAmbient(candidate: TargetCandidate, markBounds: Bounds): boolean {
  return candidate.isContainer && boundsContains(candidate.bounds, markBounds);
}

function strokeTargets(
  points: readonly Point[],
  isClosedProp: boolean,
  candidates: readonly TargetCandidate[],
): TargetHit[] {
  const strokeBounds = boundsFromPoints(points);
  const closed = isStrokeClosed(points, isClosedProp);
  if (closed) {
    const circled = candidates
      .map((c) => ({ c, fraction: enclosedFraction(points, c.bounds) }))
      .filter(({ fraction }) => fraction >= ENCLOSE_RATIO)
      .sort((a, b) => b.fraction - a.fraction)
      .map(({ c }): TargetHit => ({
        id: c.id,
        relation: "circled",
        distance: 0,
      }));
    if (circled.length > 0) return circled;
  }
  const first = points[0];
  const polyline = closed && first ? [...points, first] : points;
  const relevant = candidates.filter((c) => !isAmbient(c, strokeBounds));
  const crossed = relevant
    .filter((c) => polylineIntersectsBounds(polyline, c.bounds))
    .map((c): TargetHit => ({ id: c.id, relation: "crossed", distance: 0 }));
  if (crossed.length > 0) return crossed;
  return nearest(strokeBounds, relevant);
}

function arrowTargets(
  mark: Extract<MarkGeometry, { kind: "arrow" }>,
  candidates: readonly TargetCandidate[],
): TargetHit[] {
  const end = terminalTarget(mark.endBinding, mark.end, candidates);
  const start = terminalTarget(mark.startBinding, mark.start, candidates);
  const hits: TargetHit[] = [];
  if (end) hits.push({ id: end, relation: "arrow-to", distance: 0 });
  if (start && start !== end)
    hits.push({ id: start, relation: "arrow-from", distance: 0 });
  return hits;
}

function terminalTarget(
  binding: string | null,
  point: Point,
  candidates: readonly TargetCandidate[],
): string | null {
  if (binding) return binding;
  let best: TargetCandidate | null = null;
  for (const c of candidates) {
    if (
      !boundsContainPoint(expandBounds(c.bounds, ARROW_TERMINAL_MARGIN), point)
    )
      continue;
    if (!best || boundsArea(c.bounds) < boundsArea(best.bounds)) best = c;
  }
  return best ? best.id : null;
}

function areaTargets(
  bounds: Bounds,
  encloses: boolean,
  candidates: readonly TargetCandidate[],
): TargetHit[] {
  const relevant = candidates.filter((c) => !isAmbient(c, bounds));
  if (encloses) {
    const circled = relevant
      .filter((c) => boundsArea(c.bounds) < boundsArea(bounds))
      .map((c) => ({ c, fraction: coveredFraction(bounds, c.bounds) }))
      .filter(({ fraction }) => fraction >= ENCLOSE_RATIO)
      .sort((a, b) => b.fraction - a.fraction)
      .map(({ c }): TargetHit => ({
        id: c.id,
        relation: "circled",
        distance: 0,
      }));
    if (circled.length > 0) return circled;
  }
  const overlaps = relevant
    .map((c) => ({ c, area: intersectionArea(bounds, c.bounds) }))
    .filter(({ area }) => area > 0)
    .sort((a, b) => b.area - a.area)
    .map(({ c }): TargetHit => ({
      id: c.id,
      relation: "overlaps",
      distance: 0,
    }));
  if (overlaps.length > 0) return overlaps;
  return nearest(bounds, relevant);
}

function nearest(
  bounds: Bounds,
  candidates: readonly TargetCandidate[],
): TargetHit[] {
  let best: TargetHit | null = null;
  for (const c of candidates) {
    const d = boundsDistance(bounds, c.bounds);
    if (d <= NEAR_DISTANCE && (!best || d < best.distance)) {
      best = { id: c.id, relation: "near", distance: d };
    }
  }
  return best ? [best] : [];
}

/** 2D affine matrix; maps (x, y) to (a·x + c·y + e, b·x + d·y + f), like tldraw's `Mat`. */
export type Mat = {
  a: number;
  b: number;
  c: number;
  d: number;
  e: number;
  f: number;
};

function multiply(m: Mat, n: Mat): Mat {
  return {
    a: m.a * n.a + m.c * n.b,
    b: m.b * n.a + m.d * n.b,
    c: m.a * n.c + m.c * n.d,
    d: m.b * n.c + m.d * n.d,
    e: m.a * n.e + m.c * n.f + m.e,
    f: m.b * n.e + m.d * n.f + m.f,
  };
}

export function invertMat(m: Mat): Mat {
  const det = m.a * m.d - m.b * m.c;
  return {
    a: m.d / det,
    b: -m.b / det,
    c: -m.c / det,
    d: m.a / det,
    e: (m.c * m.f - m.d * m.e) / det,
    f: (m.b * m.e - m.a * m.f) / det,
  };
}

function localTransform(shape: TLShape): Mat {
  const cos = Math.cos(shape.rotation);
  const sin = Math.sin(shape.rotation);
  return { a: cos, b: sin, c: -sin, d: cos, e: shape.x, f: shape.y };
}

export function applyMat(m: Mat, p: Point): Point {
  return { x: m.a * p.x + m.c * p.y + m.e, y: m.b * p.x + m.d * p.y + m.f };
}

/** Read access to stored records, as the server has it without an editor. */
export type ShapeLookup = {
  getShape(id: TLShapeId): TLShape | undefined;
  getChildren(id: TLShapeId): readonly TLShape[];
  /** Arrow bindings whose `fromId` is this arrow. */
  getArrowBindings(arrowId: TLShapeId): readonly TLArrowBinding[];
};

export function getShapePageTransform(
  shape: TLShape,
  lookup: ShapeLookup,
): Mat {
  const parent = isShapeId(shape.parentId)
    ? lookup.getShape(shape.parentId)
    : undefined;
  const own = localTransform(shape);
  return parent ? multiply(getShapePageTransform(parent, lookup), own) : own;
}

export type ArrowTerminals = {
  start: Point;
  end: Point;
  startBinding: TLShapeId | null;
  endBinding: TLShapeId | null;
};

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

/**
 * Page-space terminals the way tldraw renders them: a bound terminal sits on its target at the
 * binding's anchor (the centre unless `isPrecise`); an unbound one is the stored `start`/`end`.
 */
export function getArrowPageTerminals(
  arrow: TLArrowShape,
  lookup: ShapeLookup,
): ArrowTerminals {
  const arrowTransform = getShapePageTransform(arrow, lookup);
  const bindings = lookup.getArrowBindings(arrow.id);
  const terminal = (which: "start" | "end") => {
    const binding = bindings.find((b) => b.props.terminal === which);
    const target = binding ? lookup.getShape(binding.toId) : undefined;
    if (!binding || !target || target.type === "arrow") {
      return { point: applyMat(arrowTransform, arrow.props[which]), id: null };
    }
    const anchor = binding.props.isPrecise
      ? {
          x: clamp01(binding.props.normalizedAnchor.x),
          y: clamp01(binding.props.normalizedAnchor.y),
        }
      : { x: 0.5, y: 0.5 };
    const lb = getShapeLocalBounds(target, lookup);
    const local = { x: lb.x + anchor.x * lb.w, y: lb.y + anchor.y * lb.h };
    return {
      point: applyMat(getShapePageTransform(target, lookup), local),
      id: target.id,
    };
  };
  const start = terminal("start");
  const end = terminal("end");
  return {
    start: start.point,
    end: end.point,
    startBinding: start.id,
    endBinding: end.id,
  };
}

const FONT_SIZE_PX = {
  s: 18,
  m: 24,
  l: 36,
  xl: 44,
} satisfies Record<TLDefaultSizeStyle, number>;
const LINE_HEIGHT = 1.35;
const CHAR_WIDTH_EM = 0.58;
const NOTE_SIZE = 200;

function estimateTextSize(shape: TLTextShape) {
  const fontSize = FONT_SIZE_PX[shape.props.size];
  const lines = plainTextFromRichText(shape.props.richText).split("\n");
  const charWidth = fontSize * CHAR_WIDTH_EM;
  if (shape.props.autoSize) {
    const longest = Math.max(1, ...lines.map((l) => l.length));
    return {
      w: longest * charWidth * shape.props.scale,
      h: lines.length * fontSize * LINE_HEIGHT * shape.props.scale,
    };
  }
  const perLine = Math.max(1, Math.floor(shape.props.w / charWidth));
  const wrapped = lines.reduce(
    (n, l) => n + Math.max(1, Math.ceil(l.length / perLine)),
    0,
  );
  return {
    w: shape.props.w * shape.props.scale,
    h: wrapped * fontSize * LINE_HEIGHT * shape.props.scale,
  };
}

function arrowLocalBounds(arrow: TLArrowShape, lookup: ShapeLookup): Bounds {
  const toLocal = invertMat(getShapePageTransform(arrow, lookup));
  const terminals = getArrowPageTerminals(arrow, lookup);
  const start = applyMat(toLocal, terminals.start);
  const end = applyMat(toLocal, terminals.end);
  const points = [start, end];
  const length = distance(start, end);
  if (arrow.props.kind === "arc" && length > 0) {
    const ux = (end.x - start.x) / length;
    const uy = (end.y - start.y) / length;
    const bend = arrow.props.bend;
    points.push({
      x: (start.x + end.x) / 2 - bend * uy,
      y: (start.y + end.y) / 2 + bend * ux,
    });
  }
  return boundsFromPoints(points);
}

/**
 * Bounds in the shape's own space (before its x/y/rotation). Exact for sized shapes, notes and
 * strokes; text is estimated from character counts; arrows span their rendered terminals and the
 * bend's midpoint.
 */
export function getShapeLocalBounds(
  shape: TLShape,
  lookup: ShapeLookup,
): Bounds {
  switch (shape.type) {
    case "geo":
      return {
        x: 0,
        y: 0,
        w: shape.props.w,
        h: shape.props.h + shape.props.growY,
      };
    case "note":
      return {
        x: 0,
        y: 0,
        w: NOTE_SIZE * shape.props.scale,
        h: (NOTE_SIZE + shape.props.growY) * shape.props.scale,
      };
    case "text": {
      const { w, h } = estimateTextSize(shape);
      return { x: 0, y: 0, w, h };
    }
    case "draw":
    case "highlight":
      return boundsFromPoints(
        decodeDrawSegments(
          shape.props.segments,
          shape.props.scaleX,
          shape.props.scaleY,
        ),
      );
    case "arrow":
      return arrowLocalBounds(shape, lookup);
    case "line":
      return boundsFromPoints(Object.values(shape.props.points));
    case "group": {
      const childBounds = lookup
        .getChildren(shape.id)
        .map((child) =>
          boundsFromPoints(
            boundsCorners(getShapeLocalBounds(child, lookup)).map((p) =>
              applyMat(localTransform(child), p),
            ),
          ),
        );
      return unionBounds(childBounds) ?? { x: 0, y: 0, w: 0, h: 0 };
    }
    case "frame":
    case "image":
    case "video":
    case "bookmark":
    case "embed":
    case "agent-card":
      return { x: 0, y: 0, w: shape.props.w, h: shape.props.h };
  }
}

/** Axis-aligned page bounds, accounting for parent frames/groups and rotation. */
export function getShapePageBounds(
  shape: TLShape,
  lookup: ShapeLookup,
): Bounds {
  const m = getShapePageTransform(shape, lookup);
  return boundsFromPoints(
    boundsCorners(getShapeLocalBounds(shape, lookup)).map((p) =>
      applyMat(m, p),
    ),
  );
}

export function getStrokePagePoints(
  shape: TLDrawShape | TLHighlightShape,
  lookup: ShapeLookup,
): Point[] {
  const m = getShapePageTransform(shape, lookup);
  return decodeDrawSegments(
    shape.props.segments,
    shape.props.scaleX,
    shape.props.scaleY,
  ).map((p) => applyMat(m, p));
}
