import { describe, expect, it } from "vitest";
import { LAYOUT_GAP } from "../constants";
import { type Bounds, boundsOverlap, expandBounds } from "../geometry";
import { findFreeSpot, layoutRow } from "../layout";

const size = { w: 320, h: 120 };
const anchor: Bounds = { x: 0, y: 0, w: 200, h: 200 };

function placed(spot: { x: number; y: number }): Bounds {
  return { x: spot.x, y: spot.y, ...size };
}

function clearOf(
  box: Bounds,
  occupied: readonly Bounds[],
  gap = LAYOUT_GAP,
): boolean {
  return occupied.every(
    (o) => !boundsOverlap(expandBounds(o, gap / 2), expandBounds(box, gap / 2)),
  );
}

describe("findFreeSpot", () => {
  it("goes to the right of the anchor with a gap when the board is empty", () => {
    expect(findFreeSpot(anchor, size, [anchor])).toEqual({
      x: 200 + LAYOUT_GAP,
      y: 0,
    });
  });

  it("slides along the right side past obstacles", () => {
    const blocker: Bounds = { x: 240, y: 0, w: 300, h: 100 };
    const spot = findFreeSpot(anchor, size, [anchor, blocker]);
    expect(spot.x).toBe(200 + LAYOUT_GAP);
    expect(clearOf(placed(spot), [anchor, blocker])).toBe(true);
  });

  it("falls back to below, then left, when the right side is walled off", () => {
    const wall: Bounds = { x: 400, y: -10_000, w: 1000, h: 20_000 };
    const below = findFreeSpot(anchor, size, [anchor, wall]);
    expect(below).toEqual({ x: 0, y: 200 + LAYOUT_GAP });
    const floor: Bounds = { x: -10_000, y: 220, w: 20_000, h: 1000 };
    const left = findFreeSpot(anchor, size, [anchor, wall, floor]);
    expect(left).toEqual({ x: -LAYOUT_GAP - size.w, y: 0 });
  });

  it("respects the requested sides and gap", () => {
    const spot = findFreeSpot(anchor, size, [anchor], {
      sides: ["below"],
      gap: 10,
    });
    expect(spot).toEqual({ x: 0, y: 210 });
  });

  it("never overlaps anything on a crowded board", () => {
    const occupied: Bounds[] = [anchor];
    for (let i = 0; i < 25; i++) {
      const spot = findFreeSpot(anchor, size, occupied);
      const box = placed(spot);
      expect(clearOf(box, occupied)).toBe(true);
      occupied.push(box);
    }
  });

  it("goes right of everything when every side is full", () => {
    const huge: Bounds = { x: -50_000, y: -50_000, w: 100_000, h: 100_000 };
    const spot = findFreeSpot(anchor, size, [huge], { maxSteps: 2 });
    expect(spot).toEqual({ x: 50_000 + LAYOUT_GAP, y: 0 });
  });
});

describe("layoutRow", () => {
  it("lays boxes left to right and wraps", () => {
    const sizes = [
      { w: 100, h: 50 },
      { w: 100, h: 80 },
      { w: 100, h: 50 },
    ];
    expect(
      layoutRow({ x: 0, y: 0 }, sizes, { gap: 10, maxRowWidth: 220 }),
    ).toEqual([
      { x: 0, y: 0 },
      { x: 110, y: 0 },
      { x: 0, y: 90 },
    ]);
  });
});
