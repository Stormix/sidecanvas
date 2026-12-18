import { clamp } from "tldraw";
import {
  type Bounds,
  intersectionArea,
  type Point,
} from "@sidecanvas/shared/geometry";

/** Around the cursor tip, in order of preference; the first one hangs below the "agent" tag. */
const SIDES = [
  (p: Point, _w: number, _h: number) => ({ x: p.x + 26, y: p.y + 50 }),
  (p: Point, _w: number, _h: number) => ({ x: p.x + 90, y: p.y - 6 }),
  (p: Point, w: number, _h: number) => ({ x: p.x - 14 - w, y: p.y + 24 }),
  (p: Point, _w: number, h: number) => ({ x: p.x + 26, y: p.y - 14 - h }),
  (p: Point, w: number, h: number) => ({ x: p.x - 14 - w, y: p.y - 14 - h }),
] as const;

const VIEWPORT_GAP = 12;
/** Covering a panel hurts more than covering a card; covering the cursor or tag hurts most. */
const PANEL_WEIGHT = 4;
const TAG_WEIGHT = 8;
/** Per pixel the bubble has to be pushed back into the viewport, away from where it should sit. */
const SHIFT_COST = 60;
const RANK_COST = 300;
/** A new side has to be this much better before the bubble jumps there. */
const SWITCH_RATIO = 1.25;
const SWITCH_MARGIN = 600;

export type Placement = { side: number; x: number; y: number };

/**
 * Picks the side of the cursor where the bubble covers the least: panels, then cards and notes,
 * then the cursor and its tag. Sticks with the previous side unless another is clearly better, so
 * the bubble does not flutter while the camera or cursor moves.
 */
export function placeBubble(options: {
  cursor: Point;
  tag: Bounds;
  size: { w: number; h: number };
  viewport: { w: number; h: number };
  panels: readonly Bounds[];
  shapes: readonly Bounds[];
  previous: number | null;
}): Placement {
  const { cursor, tag, size, viewport, panels, shapes, previous } = options;
  const scored = SIDES.map((side, rank) => {
    const raw = side(cursor, size.w, size.h);
    const x = clamp(raw.x, VIEWPORT_GAP, viewport.w - VIEWPORT_GAP - size.w);
    const y = clamp(raw.y, VIEWPORT_GAP, viewport.h - VIEWPORT_GAP - size.h);
    const rect = { x, y, w: size.w, h: size.h };
    let cost =
      (Math.abs(x - raw.x) + Math.abs(y - raw.y)) * SHIFT_COST +
      rank * RANK_COST;
    for (const panel of panels)
      cost += intersectionArea(rect, panel) * PANEL_WEIGHT;
    for (const shape of shapes) cost += intersectionArea(rect, shape);
    cost += intersectionArea(rect, tag) * TAG_WEIGHT;
    return { side: rank, x, y, cost };
  });
  const best = scored.reduce((a, b) => (b.cost < a.cost ? b : a));
  const kept = previous === null ? undefined : scored[previous];
  const pick =
    kept && kept.cost <= best.cost * SWITCH_RATIO + SWITCH_MARGIN ? kept : best;
  return { side: pick.side, x: pick.x, y: pick.y };
}

const EDGE_STEP = 4;

/**
 * The y along a screen edge closest to `ideal` where the marker (`rectAt(y)`) covers no obstacle,
 * or `ideal` when every slot between `min` and `max` is taken.
 */
export function freeEdgeY(options: {
  ideal: number;
  min: number;
  max: number;
  rectAt: (y: number) => Bounds;
  obstacles: readonly Bounds[];
}): number {
  const { ideal, min, max, rectAt, obstacles } = options;
  const free = (y: number) =>
    obstacles.every((obstacle) => intersectionArea(rectAt(y), obstacle) === 0);
  const reach = Math.max(ideal - min, max - ideal);
  for (let offset = 0; offset <= reach; offset += EDGE_STEP) {
    for (const y of [ideal - offset, ideal + offset]) {
      if (y >= min && y <= max && free(y)) return y;
    }
  }
  return ideal;
}

function nearestPoint(rect: Bounds, to: Point): Point {
  return {
    x: clamp(to.x, rect.x, rect.x + rect.w),
    y: clamp(to.y, rect.y, rect.y + rect.h),
  };
}

const TETHER_MIN = 14;

/**
 * A slightly bowed line from the tag to the bubble, like a speech-bubble tail drawn by hand, or ''
 * when the two already touch.
 */
export function tetherPath(tag: Bounds, bubble: Bounds): string {
  const tagCentre = { x: tag.x + tag.w / 2, y: tag.y + tag.h / 2 };
  const bubbleCentre = {
    x: bubble.x + bubble.w / 2,
    y: bubble.y + bubble.h / 2,
  };
  const from = nearestPoint(tag, bubbleCentre);
  const to = nearestPoint(bubble, tagCentre);
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const length = Math.hypot(dx, dy);
  if (length < TETHER_MIN) return "";
  const bow = Math.min(10, length * 0.15);
  const cx = (from.x + to.x) / 2 - (dy / length) * bow;
  const cy = (from.y + to.y) / 2 + (dx / length) * bow;
  return `M${from.x} ${from.y} Q${cx} ${cy} ${to.x} ${to.y}`;
}
