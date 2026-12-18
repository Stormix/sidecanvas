import { LAYOUT_GAP } from "./constants";
import {
  type Bounds,
  boundsOverlap,
  expandBounds,
  type Point,
} from "./geometry";

export const PLACEMENT_SIDES = ["right", "below", "left", "above"] as const;
export type PlacementSide = (typeof PLACEMENT_SIDES)[number];

export type PlacementOptions = {
  gap?: number;
  /** Sides to try, in order. Default: right, below, left, above. */
  sides?: readonly PlacementSide[];
  /** How many slots to slide along each side before giving up on it. */
  maxSteps?: number;
};

/**
 * Finds a top-left position for a `size` box next to `anchor` that overlaps nothing in `occupied`
 * (each obstacle padded by `gap`). Tries each side in order, sliding along it away from the anchor
 * in both directions; the first free slot wins. Falls back to the right of everything.
 */
export function findFreeSpot(
  anchor: Bounds,
  size: { w: number; h: number },
  occupied: readonly Bounds[],
  options: PlacementOptions = {},
): Point {
  const gap = options.gap ?? LAYOUT_GAP;
  const sides = options.sides ?? PLACEMENT_SIDES;
  const maxSteps = options.maxSteps ?? 12;
  const obstacles = occupied.map((b) => expandBounds(b, gap / 2));
  const isFree = (x: number, y: number) => {
    const box = expandBounds({ x, y, w: size.w, h: size.h }, gap / 2);
    return !obstacles.some((o) => boundsOverlap(o, box));
  };

  for (const side of sides) {
    for (const candidate of slotsOnSide(side, anchor, size, gap, maxSteps)) {
      if (isFree(candidate.x, candidate.y)) return candidate;
    }
  }

  const all = [anchor, ...occupied];
  const right = Math.max(...all.map((b) => b.x + b.w));
  return { x: right + gap, y: anchor.y };
}

function* slotsOnSide(
  side: PlacementSide,
  anchor: Bounds,
  size: { w: number; h: number },
  gap: number,
  maxSteps: number,
): Generator<Point> {
  const horizontal = side === "right" || side === "left";
  const base = {
    right: { x: anchor.x + anchor.w + gap, y: anchor.y },
    left: { x: anchor.x - gap - size.w, y: anchor.y },
    below: { x: anchor.x, y: anchor.y + anchor.h + gap },
    above: { x: anchor.x, y: anchor.y - gap - size.h },
  }[side];
  const stride = (horizontal ? size.h : size.w) + gap;
  yield base;
  for (let step = 1; step <= maxSteps; step++) {
    for (const dir of [1, -1]) {
      const offset = step * stride * dir;
      yield horizontal
        ? { x: base.x, y: base.y + offset }
        : { x: base.x + offset, y: base.y };
    }
  }
}

/** Lays boxes out left to right from `origin`, wrapping into rows no wider than `maxRowWidth`. */
export function layoutRow(
  origin: { x: number; y: number },
  sizes: readonly { w: number; h: number }[],
  options: { gap?: number; maxRowWidth?: number } = {},
): { x: number; y: number }[] {
  const gap = options.gap ?? LAYOUT_GAP;
  const maxRowWidth = options.maxRowWidth ?? Number.POSITIVE_INFINITY;
  const positions: { x: number; y: number }[] = [];
  let x = origin.x;
  let y = origin.y;
  let rowHeight = 0;
  for (const size of sizes) {
    if (x > origin.x && x - origin.x + size.w > maxRowWidth) {
      x = origin.x;
      y += rowHeight + gap;
      rowHeight = 0;
    }
    positions.push({ x, y });
    x += size.w + gap;
    rowHeight = Math.max(rowHeight, size.h);
  }
  return positions;
}
