import type { TLPageId, TLShape } from "@tldraw/tlschema";
import {
  type Bounds,
  boundsOverlap,
  expandBounds,
  type Point,
  unionBounds,
} from "@sidecanvas/shared/geometry";
import { LAYOUT_GAP } from "@sidecanvas/shared/constants";
import {
  findFreeSpot,
  PLACEMENT_SIDES,
  type PlacementSide,
} from "@sidecanvas/shared/layout";
import type { BoardIndex } from "./board-index";

export type SpaceQuery = {
  pageId: TLPageId;
  size: { w: number; h: number };
  /** Place beside this shape; without it, beside all content on the page. */
  anchor?: TLShape | null;
  /** Try this exact top-left first. */
  at?: Point;
  side?: PlacementSide;
  gap?: number;
  /** Shapes that don't count as obstacles (the ones being moved). */
  ignore?: ReadonlySet<string>;
};

/** Page bounds of everything a new box must not overlap: all but arrows and the anchor's containers. */
export function obstacles(
  index: BoardIndex,
  pageId: TLPageId,
  anchor: TLShape | null | undefined,
  ignore: ReadonlySet<string> = new Set(),
): Bounds[] {
  const containers = new Set<string>(
    anchor ? index.ancestors(anchor).map((a) => a.id) : [],
  );
  return index
    .shapesOnPage(pageId)
    .filter(
      (s) => s.type !== "arrow" && !containers.has(s.id) && !ignore.has(s.id),
    )
    .map((s) => index.pageBounds(s));
}

export function isFreeAt(
  box: Bounds,
  occupied: readonly Bounds[],
  gap: number,
): boolean {
  const padded = expandBounds(box, gap / 2);
  return !occupied.some((o) => boundsOverlap(expandBounds(o, gap / 2), padded));
}

/** A top-left for a `size` box that overlaps nothing on the page (see `findFreeSpot`). */
export function findSpace(index: BoardIndex, query: SpaceQuery): Point {
  const gap = query.gap ?? LAYOUT_GAP;
  const occupied = obstacles(index, query.pageId, query.anchor, query.ignore);
  const sides = query.side
    ? [query.side, ...PLACEMENT_SIDES.filter((s) => s !== query.side)]
    : PLACEMENT_SIDES;
  const at = query.at;
  if (at) {
    const box = { ...at, ...query.size };
    if (isFreeAt(box, occupied, gap)) return at;
    // The free slot closest to the requested spot: just past whatever is in the way, or beside
    // the requested box on any side.
    const { w, h } = query.size;
    const blocking = occupied.filter((o) => !isFreeAt(box, [o], gap));
    const candidates = blocking
      .flatMap((o) => [
        { x: at.x, y: o.y + o.h + gap },
        { x: o.x + o.w + gap, y: at.y },
        { x: at.x, y: o.y - gap - h },
        { x: o.x - gap - w, y: at.y },
      ])
      .filter((p) => isFreeAt({ ...p, w, h }, occupied, gap));
    for (const side of sides)
      candidates.push(
        findFreeSpot(box, query.size, occupied, { gap, sides: [side] }),
      );
    const distance = (p: Point) => Math.hypot(p.x - at.x, p.y - at.y);
    return candidates.reduce((best, p) =>
      distance(p) < distance(best) ? p : best,
    );
  }
  if (query.anchor) {
    return findFreeSpot(index.pageBounds(query.anchor), query.size, occupied, {
      gap,
      sides,
    });
  }
  const content = unionBounds(occupied);
  if (!content) return { x: 0, y: 0 };
  return findFreeSpot(content, query.size, occupied, { gap, sides });
}
