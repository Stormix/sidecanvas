import {
  b64Vecs,
  createShapeId,
  DIM_2D,
  type TLArrowBinding,
  type TLDrawShape,
  type TLShape,
} from "@tldraw/tlschema";
import { getIndexAbove } from "@tldraw/utils";
import { describe, expect, it } from "vitest";
import {
  type Bounds,
  computeMarkTargets,
  decodeDrawSegments,
  enclosedFraction,
  getArrowPageTerminals,
  getShapePageBounds,
  getStrokePagePoints,
  isStrokeClosed,
  type Point,
  pointInPolygon,
  polylineIntersectsBounds,
  type ShapeLookup,
  type TargetCandidate,
} from "../geometry";
import {
  buildArrowBinding,
  buildArrowShape,
  buildDrawShape,
  buildFrameShape,
  buildGeoShape,
  buildNoteShape,
  defaultDrawProps,
} from "../records";

const index = getIndexAbove(null);

function circle(cx: number, cy: number, r: number, n = 48, sweep = 1): Point[] {
  return Array.from({ length: n + 1 }, (_, i) => {
    const t = (i / n) * Math.PI * 2 * sweep;
    return { x: cx + Math.cos(t) * r, y: cy + Math.sin(t) * r };
  });
}

/** A pen stroke as tldraw records it: a 3D segment (x, y, pressure) with no `dim`. */
function penStroke(points: readonly Point[], isClosed = false): TLDrawShape {
  const shape = buildDrawShape({ x: 0, y: 0, index }, { points: [] });
  return {
    ...shape,
    props: {
      ...defaultDrawProps(),
      isComplete: true,
      isPen: true,
      isClosed,
      segments: [
        {
          type: "free",
          path: b64Vecs.encodePoints(points.map((p) => ({ ...p, z: 0.7 }))),
        },
      ],
    },
  };
}

function lookupOf(
  shapes: readonly TLShape[],
  bindings: readonly TLArrowBinding[] = [],
): ShapeLookup {
  const byId = new Map(shapes.map((s) => [s.id, s]));
  return {
    getShape: (id) => byId.get(id),
    getChildren: (id) => shapes.filter((s) => s.parentId === id),
    getArrowBindings: (arrowId) => bindings.filter((b) => b.fromId === arrowId),
  };
}

function candidate(
  id: string,
  bounds: Bounds,
  isContainer = false,
): TargetCandidate {
  return { id, bounds, isContainer };
}

describe("draw segment decoding", () => {
  it("decodes 3D pen segments (no dim) and 2D mouse segments (dim 2)", () => {
    const pts = [
      { x: 0, y: 0 },
      { x: 10.5, y: -4 },
      { x: 30, y: 12 },
    ];
    const pen = decodeDrawSegments([
      {
        type: "free",
        path: b64Vecs.encodePoints(pts.map((p) => ({ ...p, z: 0.5 }))),
      },
    ]);
    const mouse = decodeDrawSegments([
      { type: "free", path: b64Vecs.encodePoints(pts, DIM_2D), dim: DIM_2D },
    ]);
    for (const decoded of [pen, mouse]) {
      expect(decoded).toHaveLength(3);
      decoded.forEach((p, i) => {
        expect(p.x).toBeCloseTo(pts[i]?.x ?? Number.NaN, 1);
        expect(p.y).toBeCloseTo(pts[i]?.y ?? Number.NaN, 1);
      });
    }
  });

  it("applies scaleX/scaleY like getPointsFromDrawSegments", () => {
    const path = b64Vecs.encodePoints([{ x: 10, y: 20 }], DIM_2D);
    expect(
      decodeDrawSegments([{ type: "free", path, dim: DIM_2D }], -1, 2),
    ).toEqual([{ x: -10, y: 40 }]);
  });

  it("matches the builder output", () => {
    const shape = buildDrawShape(
      { x: 5, y: 5, index },
      {
        points: [
          { x: 0, y: 0 },
          { x: 50, y: 50 },
        ],
      },
    );
    expect(getStrokePagePoints(shape, lookupOf([shape]))).toEqual([
      { x: 5, y: 5 },
      { x: 55, y: 55 },
    ]);
  });
});

describe("stroke classification", () => {
  it("treats a loop whose ends meet as closed and a line as open", () => {
    expect(isStrokeClosed(circle(0, 0, 100), false)).toBe(true);
    expect(isStrokeClosed(circle(0, 0, 100, 48, 0.75), false)).toBe(false);
    expect(
      isStrokeClosed(
        [
          { x: 0, y: 0 },
          { x: 100, y: 10 },
          { x: 200, y: 0 },
        ],
        false,
      ),
    ).toBe(false);
  });

  it("trusts tldraw isClosed", () => {
    expect(isStrokeClosed(circle(0, 0, 100, 48, 0.5), true)).toBe(true);
  });

  it("allows a gap under 12% of the diagonal", () => {
    const almost = circle(0, 0, 100, 48, 0.97);
    expect(isStrokeClosed(almost, false)).toBe(true);
  });
});

describe("primitives", () => {
  it("point in polygon and polyline/bounds crossing", () => {
    const square = [
      { x: 0, y: 0 },
      { x: 10, y: 0 },
      { x: 10, y: 10 },
      { x: 0, y: 10 },
    ];
    expect(pointInPolygon({ x: 5, y: 5 }, square)).toBe(true);
    expect(pointInPolygon({ x: 15, y: 5 }, square)).toBe(false);
    const box = { x: 0, y: 0, w: 10, h: 10 };
    expect(
      polylineIntersectsBounds(
        [
          { x: -5, y: 5 },
          { x: 15, y: 5 },
        ],
        box,
      ),
    ).toBe(true);
    expect(
      polylineIntersectsBounds(
        [
          { x: -5, y: -5 },
          { x: -5, y: 15 },
        ],
        box,
      ),
    ).toBe(false);
    expect(enclosedFraction(circle(5, 5, 100), box)).toBe(1);
  });
});

describe("mark targets", () => {
  const a = candidate("shape:a", { x: 0, y: 0, w: 100, h: 100 });
  const b = candidate("shape:b", { x: 300, y: 0, w: 100, h: 100 });
  const far = candidate("shape:far", { x: 5000, y: 5000, w: 10, h: 10 });

  it("a closed pen stroke circles what it encloses", () => {
    const stroke = penStroke(circle(50, 50, 90));
    const points = getStrokePagePoints(stroke, lookupOf([stroke]));
    const hits = computeMarkTargets(
      {
        kind: "stroke",
        id: stroke.id,
        points,
        isClosedProp: stroke.props.isClosed,
      },
      [a, b, far],
    );
    expect(hits).toEqual([{ id: "shape:a", relation: "circled", distance: 0 }]);
  });

  it("needs 60% of the bounds inside to count as circled", () => {
    const half = candidate("shape:half", { x: 50, y: 0, w: 200, h: 100 });
    const hits = computeMarkTargets(
      {
        kind: "stroke",
        id: "shape:s",
        points: circle(50, 50, 75),
        isClosedProp: false,
      },
      [a, half],
    );
    expect(hits.map((h) => [h.id, h.relation])).toEqual([
      ["shape:a", "circled"],
    ]);
  });

  it("an open stroke crosses out what it passes through", () => {
    const line = [
      { x: -20, y: 50 },
      { x: 120, y: 60 },
    ];
    const stroke = penStroke(line);
    const points = getStrokePagePoints(stroke, lookupOf([stroke]));
    const hits = computeMarkTargets(
      { kind: "stroke", id: stroke.id, points, isClosedProp: false },
      [a, b],
    );
    expect(hits).toEqual([{ id: "shape:a", relation: "crossed", distance: 0 }]);
  });

  it("a stroke inside a frame does not target the frame", () => {
    const frame = candidate(
      "shape:frame",
      { x: -500, y: -500, w: 2000, h: 2000 },
      true,
    );
    const hits = computeMarkTargets(
      {
        kind: "stroke",
        id: "shape:s",
        points: [
          { x: -20, y: 50 },
          { x: 120, y: 60 },
        ],
        isClosedProp: false,
      },
      [frame, a],
    );
    expect(hits.map((h) => h.id)).toEqual(["shape:a"]);
  });

  it("arrows target their bound ends", () => {
    const hits = computeMarkTargets(
      {
        kind: "arrow",
        id: "shape:arrow",
        start: { x: 50, y: 50 },
        end: { x: 350, y: 50 },
        startBinding: "shape:a",
        endBinding: "shape:b",
      },
      [a, b],
    );
    expect(hits).toEqual([
      { id: "shape:b", relation: "arrow-to", distance: 0 },
      { id: "shape:a", relation: "arrow-from", distance: 0 },
    ]);
  });

  it("unbound arrow ends hit the smallest shape under them", () => {
    const big = candidate("shape:big", { x: 250, y: -50, w: 400, h: 400 });
    const hits = computeMarkTargets(
      {
        kind: "arrow",
        id: "shape:arrow",
        start: { x: 1000, y: 1000 },
        end: { x: 350, y: 50 },
        startBinding: null,
        endBinding: null,
      },
      [big, b],
    );
    expect(hits).toEqual([
      { id: "shape:b", relation: "arrow-to", distance: 0 },
    ]);
  });

  it("notes overlap, else point at the nearest shape within 400px", () => {
    const overlapping = computeMarkTargets(
      {
        kind: "area",
        id: "shape:n",
        bounds: { x: 80, y: 80, w: 200, h: 200 },
        encloses: false,
      },
      [a, b],
    );
    expect(overlapping.map((h) => [h.id, h.relation])).toEqual([
      ["shape:a", "overlaps"],
    ]);
    const near = computeMarkTargets(
      {
        kind: "area",
        id: "shape:n",
        bounds: { x: 0, y: 300, w: 200, h: 200 },
        encloses: false,
      },
      [a, b, far],
    );
    expect(near).toEqual([{ id: "shape:a", relation: "near", distance: 200 }]);
    const alone = computeMarkTargets(
      {
        kind: "area",
        id: "shape:n",
        bounds: { x: 0, y: 1000, w: 200, h: 200 },
        encloses: false,
      },
      [a, b],
    );
    expect(alone).toEqual([]);
  });

  it("an unfilled outline drawn around shapes circles them", () => {
    const hits = computeMarkTargets(
      {
        kind: "area",
        id: "shape:box",
        bounds: { x: -10, y: -10, w: 450, h: 130 },
        encloses: true,
      },
      [a, b, far],
    );
    expect(hits.map((h) => [h.id, h.relation]).sort()).toEqual([
      ["shape:a", "circled"],
      ["shape:b", "circled"],
    ]);
  });

  it("never targets the mark itself", () => {
    const hits = computeMarkTargets(
      { kind: "area", id: "shape:a", bounds: a.bounds, encloses: false },
      [a],
    );
    expect(hits).toEqual([]);
  });
});

describe("page-space bounds from stored records", () => {
  it("composes parent frame transforms and rotation", () => {
    const frame = buildFrameShape(
      { x: 100, y: 100, index, rotation: Math.PI / 2 },
      { w: 400, h: 400 },
    );
    const child = buildGeoShape(
      { x: 10, y: 20, index, parentId: frame.id },
      { props: { w: 50, h: 30 } },
    );
    const b = getShapePageBounds(child, lookupOf([frame, child]));
    expect(b.x).toBeCloseTo(50);
    expect(b.y).toBeCloseTo(110);
    expect(b.w).toBeCloseTo(30);
    expect(b.h).toBeCloseTo(50);
  });

  it("notes are 200 x (200 + growY) times scale", () => {
    const note = buildNoteShape(
      { x: 0, y: 0, index },
      { props: { growY: 40, scale: 2 } },
    );
    expect(getShapePageBounds(note, lookupOf([note]))).toEqual({
      x: 0,
      y: 0,
      w: 400,
      h: 480,
    });
  });

  it("bound arrow terminals follow their targets, like tldraw renders them", () => {
    const left = buildGeoShape(
      { x: 0, y: 0, index },
      { props: { w: 100, h: 100 } },
    );
    const right = buildGeoShape(
      { x: 400, y: 0, index },
      { props: { w: 200, h: 100 } },
    );
    const arrow = buildArrowShape(
      { x: 0, y: 0, index },
      { start: { x: 0, y: 0 }, end: { x: 10, y: 10 } },
    );
    const bindings = [
      buildArrowBinding({
        arrowId: arrow.id,
        targetId: left.id,
        terminal: "start",
      }),
      buildArrowBinding({
        arrowId: arrow.id,
        targetId: right.id,
        terminal: "end",
        props: { isPrecise: true, normalizedAnchor: { x: 0, y: 0.25 } },
      }),
    ];
    const lookup = lookupOf([left, right, arrow], bindings);
    const terminals = getArrowPageTerminals(arrow, lookup);
    expect(terminals).toEqual({
      start: { x: 50, y: 50 },
      end: { x: 400, y: 25 },
      startBinding: left.id,
      endBinding: right.id,
    });
    const bounds = getShapePageBounds(arrow, lookup);
    expect(bounds.x).toBeCloseTo(50);
    expect(bounds.w).toBeCloseTo(350);
  });

  it("includes the bend of an arc arrow", () => {
    const arrow = buildArrowShape(
      { x: 0, y: 0, index },
      { start: { x: 0, y: 0 }, end: { x: 100, y: 0 }, props: { bend: 30 } },
    );
    const b = getShapePageBounds(arrow, lookupOf([arrow]));
    expect(b.h).toBeCloseTo(30);
  });

  it("ignores bindings to missing shapes", () => {
    const arrow = buildArrowShape(
      { x: 10, y: 10, index },
      { start: { x: 0, y: 0 }, end: { x: 100, y: 0 } },
    );
    const missing = createShapeId("gone");
    const binding = buildArrowBinding({
      arrowId: arrow.id,
      targetId: missing,
      terminal: "end",
    });
    expect(getArrowPageTerminals(arrow, lookupOf([arrow], [binding]))).toEqual({
      start: { x: 10, y: 10 },
      end: { x: 110, y: 10 },
      startBinding: null,
      endBinding: null,
    });
  });
});
