import type { DIAGRAM_LAYOUTS } from "@sidecanvas/shared/diagram";
import type { Point } from "@sidecanvas/shared/geometry";

export type Size = { w: number; h: number };
/** Indices into the node list. */
export type LayoutEdge = { from: number; to: number };
export type GraphLayout = (typeof DIAGRAM_LAYOUTS)[number];
export type LayoutGaps = {
  /** Between neighbours in one layer (or one grid row). */
  node: number;
  /** Between layers. */
  rank: number;
};

const CROSSING_SWEEPS = 12;
const PLACEMENT_SWEEPS = 6;

function at<T>(list: readonly T[], i: number): T {
  const value = list[i];
  if (value === undefined) throw new RangeError(`no index ${i}`);
  return value;
}

/** Top-left positions for every node, with the layout's top-left corner at 0,0. */
export function layoutGraph(
  sizes: readonly Size[],
  edges: readonly LayoutEdge[],
  kind: GraphLayout,
  gaps: LayoutGaps,
): Point[] {
  const clean = cleanEdges(sizes.length, edges);
  const positions =
    kind === "grid"
      ? gridLayout(sizes, gaps)
      : kind === "tree"
        ? treeLayout(sizes, clean, gaps)
        : kind === "mindmap"
          ? mindmapLayout(sizes, clean, gaps)
          : layeredLayout(sizes, clean, kind === "flow-right", gaps);
  return normalize(positions);
}

function cleanEdges(n: number, edges: readonly LayoutEdge[]): LayoutEdge[] {
  const seen = new Set<string>();
  const result: LayoutEdge[] = [];
  for (const e of edges) {
    if (e.from === e.to || e.from >= n || e.to >= n) continue;
    const key = `${e.from}>${e.to}`;
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(e);
  }
  return result;
}

function normalize(points: Point[]): Point[] {
  if (points.length === 0) return points;
  const minX = Math.min(...points.map((p) => p.x));
  const minY = Math.min(...points.map((p) => p.y));
  return points.map((p) => ({ x: p.x - minX, y: p.y - minY }));
}

// Grid ---------------------------------------------------------------------------------------

export function gridLayout(
  sizes: readonly Size[],
  gaps: LayoutGaps,
  columns = Math.max(1, Math.ceil(Math.sqrt(sizes.length))),
): Point[] {
  const colW: number[] = [];
  const rowH: number[] = [];
  sizes.forEach((s, i) => {
    const c = i % columns;
    const r = Math.floor(i / columns);
    colW[c] = Math.max(colW[c] ?? 0, s.w);
    rowH[r] = Math.max(rowH[r] ?? 0, s.h);
  });
  const colX = offsets(colW, gaps.node);
  const rowY = offsets(rowH, gaps.node);
  return sizes.map((s, i) => {
    const c = i % columns;
    const r = Math.floor(i / columns);
    return {
      x: at(colX, c) + (at(colW, c) - s.w) / 2,
      y: at(rowY, r) + (at(rowH, r) - s.h) / 2,
    };
  });
}

/** Start of each band when bands of `lengths` follow each other with `gap` between them. */
function offsets(lengths: readonly number[], gap: number): number[] {
  const result: number[] = [];
  let next = 0;
  for (const length of lengths) {
    result.push(next);
    next += length + gap;
  }
  return result;
}

// Layered (Sugiyama-style) -------------------------------------------------------------------

/** Reverses DFS back edges so the graph is acyclic for ranking; arrows keep their direction. */
function acyclic(n: number, edges: readonly LayoutEdge[]): LayoutEdge[] {
  const out: number[][] = Array.from({ length: n }, () => []);
  for (const [i, e] of edges.entries()) at(out, e.from).push(i);
  const state = new Uint8Array(n);
  const reversed = new Set<number>();
  const visit = (start: number) => {
    const stack: { v: number; next: number }[] = [{ v: start, next: 0 }];
    state[start] = 1;
    while (stack.length > 0) {
      const top = at(stack, stack.length - 1);
      const list = at(out, top.v);
      if (top.next >= list.length) {
        state[top.v] = 2;
        stack.pop();
        continue;
      }
      const edgeIndex = at(list, top.next++);
      const edge = at(edges, edgeIndex);
      if (state[edge.to] === 1) reversed.add(edgeIndex);
      else if (state[edge.to] === 0) {
        state[edge.to] = 1;
        stack.push({ v: edge.to, next: 0 });
      }
    }
  };
  for (let v = 0; v < n; v++) if (state[v] === 0) visit(v);
  return edges.map((e, i) =>
    reversed.has(i) ? { from: e.to, to: e.from } : e,
  );
}

/** Longest-path ranks, then sources pulled down next to their nearest child. */
function rank(n: number, edges: readonly LayoutEdge[]): number[] {
  const preds: number[][] = Array.from({ length: n }, () => []);
  const succs: number[][] = Array.from({ length: n }, () => []);
  for (const e of edges) {
    at(preds, e.to).push(e.from);
    at(succs, e.from).push(e.to);
  }
  const indegree = preds.map((p) => p.length);
  const order: number[] = [];
  for (let v = 0; v < n; v++) if (indegree[v] === 0) order.push(v);
  const ranks = Array.from({ length: n }, () => 0);
  for (let head = 0; head < order.length; head++) {
    const v = at(order, head);
    for (const w of at(succs, v)) {
      ranks[w] = Math.max(at(ranks, w), at(ranks, v) + 1);
      indegree[w] = at(indegree, w) - 1;
      if (indegree[w] === 0) order.push(w);
    }
  }
  for (const v of order.toReversed()) {
    const children = at(succs, v);
    if (at(preds, v).length > 0 || children.length === 0) continue;
    ranks[v] = Math.min(...children.map((c) => at(ranks, c))) - 1;
  }
  return ranks;
}

type Layered = {
  layers: number[][];
  preds: number[][];
  succs: number[][];
  /** Cross-axis size per virtual node; dummies are 0. */
  cross: number[];
};

function countCrossings(
  upper: readonly number[],
  lower: readonly number[],
  succs: readonly number[][],
): number {
  const position = new Map<number, number>();
  lower.forEach((v, i) => position.set(v, i));
  const pairs: [number, number][] = [];
  for (const [i, v] of upper.entries()) {
    for (const w of at(succs, v)) {
      const j = position.get(w);
      if (j !== undefined) pairs.push([i, j]);
    }
  }
  let crossings = 0;
  for (const [a, [ai, aj]] of pairs.entries()) {
    for (let b = a + 1; b < pairs.length; b++) {
      const [bi, bj] = at(pairs, b);
      if ((ai - bi) * (aj - bj) < 0) crossings++;
    }
  }
  return crossings;
}

function totalCrossings(g: Layered, layers: readonly number[][]): number {
  let sum = 0;
  for (let r = 0; r + 1 < layers.length; r++)
    sum += countCrossings(at(layers, r), at(layers, r + 1), g.succs);
  return sum;
}

/** Barycenter sweeps down and up; keeps the ordering with the fewest crossings. */
function orderLayers(g: Layered): number[][] {
  const layers = g.layers.map((l) => [...l]);
  let best = layers.map((l) => [...l]);
  let bestCrossings = totalCrossings(g, best);
  for (let sweep = 0; sweep < CROSSING_SWEEPS && bestCrossings > 0; sweep++) {
    const down = sweep % 2 === 0;
    const range = down
      ? Array.from({ length: layers.length - 1 }, (_, i) => i + 1)
      : Array.from(
          { length: layers.length - 1 },
          (_, i) => layers.length - 2 - i,
        );
    for (const r of range) {
      const fixed = at(layers, down ? r - 1 : r + 1);
      const position = new Map<number, number>();
      fixed.forEach((v, i) => position.set(v, i));
      const keyed = at(layers, r).map((v, i) => {
        const neighbours = at(down ? g.preds : g.succs, v);
        const known = neighbours.flatMap((w) => position.get(w) ?? []);
        const key =
          known.length === 0
            ? i
            : known.reduce((a, b) => a + b, 0) / known.length;
        return { v, key, i };
      });
      keyed.sort((a, b) => a.key - b.key || a.i - b.i);
      layers[r] = keyed.map((k) => k.v);
    }
    const crossings = totalCrossings(g, layers);
    if (crossings < bestCrossings) {
      bestCrossings = crossings;
      best = structuredClone(layers);
    }
  }
  return best;
}

/**
 * Least-squares positions closest to `desired` that keep the layer's order and at least `sep[i]`
 * between centre i-1 and i (pool adjacent violators on the gap-adjusted targets).
 */
function placeInOrder(
  desired: readonly number[],
  sep: readonly number[],
): number[] {
  const offset: number[] = [];
  let acc = 0;
  for (const [i, gap] of sep.entries()) {
    acc += i === 0 ? 0 : gap;
    offset.push(acc);
  }
  const blocks: { sum: number; count: number }[] = [];
  for (const [i, d] of desired.entries()) {
    blocks.push({ sum: d - at(offset, i), count: 1 });
    while (blocks.length > 1) {
      const last = at(blocks, blocks.length - 1);
      const prev = at(blocks, blocks.length - 2);
      if (prev.sum / prev.count <= last.sum / last.count) break;
      prev.sum += last.sum;
      prev.count += last.count;
      blocks.pop();
    }
  }
  const result: number[] = [];
  for (const block of blocks) {
    const value = block.sum / block.count;
    for (let k = 0; k < block.count; k++)
      result.push(value + at(offset, result.length));
  }
  return result;
}

function layeredLayout(
  sizes: readonly Size[],
  edges: readonly LayoutEdge[],
  horizontal: boolean,
  gaps: LayoutGaps,
): Point[] {
  const n = sizes.length;
  const dag = acyclic(n, edges);
  const ranks = rank(n, dag);
  const minRank = Math.min(...ranks);
  const rankOf = ranks.map((r) => r - minRank);
  const crossOf = (s: Size) => (horizontal ? s.h : s.w);
  const mainOf = (s: Size) => (horizontal ? s.w : s.h);

  const g: Layered = {
    layers: [],
    preds: Array.from({ length: n }, () => []),
    succs: Array.from({ length: n }, () => []),
    cross: sizes.map(crossOf),
  };
  const nodeRank = [...rankOf];
  const link = (a: number, b: number) => {
    at(g.succs, a).push(b);
    at(g.preds, b).push(a);
  };
  for (const e of dag) {
    let from = e.from;
    for (let r = at(nodeRank, e.from) + 1; r < at(nodeRank, e.to); r++) {
      const dummy = g.cross.length;
      g.cross.push(0);
      g.preds.push([]);
      g.succs.push([]);
      nodeRank.push(r);
      link(from, dummy);
      from = dummy;
    }
    link(from, e.to);
  }
  const rankCount = Math.max(...nodeRank) + 1;
  g.layers = Array.from({ length: rankCount }, () => []);
  for (const [v, r] of nodeRank.entries()) at(g.layers, r).push(v);

  const layers = orderLayers(g);
  const sepBetween = (a: number, b: number) => {
    const real = a < n && b < n;
    const gap = real ? gaps.node : gaps.node / 2;
    return (at(g.cross, a) + at(g.cross, b)) / 2 + gap;
  };
  const centre = Array.from({ length: g.cross.length }, () => 0);
  const place = (layer: readonly number[], desired: readonly number[]) => {
    const placed = placeInOrder(
      desired,
      layer.map((v, i) => (i === 0 ? 0 : sepBetween(at(layer, i - 1), v))),
    );
    for (const [i, v] of layer.entries()) centre[v] = at(placed, i);
  };
  for (const layer of layers)
    place(
      layer,
      layer.map(() => 0),
    );
  const relax = (layer: readonly number[], neighbours: readonly number[][]) =>
    place(
      layer,
      layer.map((v) => {
        const list = at(neighbours, v);
        return list.length === 0
          ? at(centre, v)
          : list.reduce((sum, w) => sum + at(centre, w), 0) / list.length;
      }),
    );
  for (let sweep = 0; sweep < PLACEMENT_SWEEPS; sweep++) {
    for (let r = 1; r < layers.length; r++) relax(at(layers, r), g.preds);
    for (let r = layers.length - 2; r >= 0; r--) relax(at(layers, r), g.succs);
  }

  const bandSize = layers.map((layer) =>
    Math.max(0, ...layer.filter((v) => v < n).map((v) => mainOf(at(sizes, v)))),
  );
  const bandStart = offsets(bandSize, gaps.rank);
  return sizes.map((s, v) => {
    const r = at(rankOf, v);
    const main = at(bandStart, r) + (at(bandSize, r) - mainOf(s)) / 2;
    const cross = at(centre, v) - crossOf(s) / 2;
    return horizontal ? { x: main, y: cross } : { x: cross, y: main };
  });
}

// Trees --------------------------------------------------------------------------------------

/** BFS spanning forest: roots are nodes without incoming edges, in input order. */
export function spanningForest(n: number, edges: readonly LayoutEdge[]) {
  const children: number[][] = Array.from({ length: n }, () => []);
  const succs: number[][] = Array.from({ length: n }, () => []);
  const indegree = Array.from({ length: n }, () => 0);
  for (const e of edges) {
    at(succs, e.from).push(e.to);
    indegree[e.to] = at(indegree, e.to) + 1;
  }
  const depth = Array.from({ length: n }, () => -1);
  const roots: number[] = [];
  const grow = (root: number) => {
    roots.push(root);
    depth[root] = 0;
    const queue = [root];
    for (let head = 0; head < queue.length; head++) {
      const v = at(queue, head);
      for (const w of at(succs, v)) {
        if (at(depth, w) !== -1) continue;
        depth[w] = at(depth, v) + 1;
        at(children, v).push(w);
        queue.push(w);
      }
    }
  };
  for (let v = 0; v < n; v++) if (depth[v] === -1 && indegree[v] === 0) grow(v);
  for (let v = 0; v < n; v++) if (depth[v] === -1) grow(v);
  return { roots, children, depth };
}

type TreeAxes = { cross: (s: Size) => number; main: (s: Size) => number };

/** Tidy tree along the cross axis: each parent centred over its children. Returns centres. */
function tidyCross(
  roots: readonly number[],
  children: readonly number[][],
  sizes: readonly Size[],
  axes: TreeAxes,
  gap: number,
): number[] {
  const span = sizes.map(() => 0);
  const measure = (v: number): number => {
    const kids = at(children, v);
    const kidsSpan =
      kids.reduce((sum, k) => sum + measure(k), 0) +
      gap * Math.max(0, kids.length - 1);
    const value = Math.max(axes.cross(at(sizes, v)), kidsSpan);
    span[v] = value;
    return value;
  };
  const centre = sizes.map(() => 0);
  const place = (v: number, start: number) => {
    const kids = at(children, v);
    const total = at(span, v);
    if (kids.length === 0) {
      centre[v] = start + total / 2;
      return;
    }
    const kidsSpan =
      kids.reduce((sum, k) => sum + at(span, k), 0) + gap * (kids.length - 1);
    let next = start + (total - kidsSpan) / 2;
    for (const k of kids) {
      place(k, next);
      next += at(span, k) + gap;
    }
    const first = at(centre, at(kids, 0));
    const last = at(centre, at(kids, kids.length - 1));
    centre[v] = (first + last) / 2;
  };
  let next = 0;
  for (const root of roots) {
    measure(root);
    place(root, next);
    next += at(span, root) + gap;
  }
  return centre;
}

function depthBands(
  nodes: readonly number[],
  depth: readonly number[],
  sizes: readonly Size[],
  axes: TreeAxes,
  gap: number,
) {
  const size: number[] = [];
  for (const v of nodes) {
    const d = at(depth, v);
    size[d] = Math.max(size[d] ?? 0, axes.main(at(sizes, v)));
  }
  const filled = Array.from({ length: size.length }, (_, i) => size[i] ?? 0);
  return { start: offsets(filled, gap), size: filled };
}

export function treeLayout(
  sizes: readonly Size[],
  edges: readonly LayoutEdge[],
  gaps: LayoutGaps,
): Point[] {
  const { roots, children, depth } = spanningForest(sizes.length, edges);
  const axes: TreeAxes = { cross: (s) => s.w, main: (s) => s.h };
  const centre = tidyCross(roots, children, sizes, axes, gaps.node);
  const all = sizes.map((_, i) => i);
  const bands = depthBands(all, depth, sizes, axes, gaps.rank);
  return sizes.map((s, v) => ({
    x: at(centre, v) - s.w / 2,
    y: at(bands.start, at(depth, v)),
  }));
}

/** The first root in the middle, its branches split left and right, each a sideways tidy tree. */
function mindmapLayout(
  sizes: readonly Size[],
  edges: readonly LayoutEdge[],
  gaps: LayoutGaps,
): Point[] {
  const n = sizes.length;
  const forest = spanningForest(n, edges);
  const root = at(forest.roots, 0);
  const others = forest.roots.slice(1);
  const children = forest.children.map((c) => [...c]);
  const depth = [...forest.depth];
  // Other components hang off the root without arrows, so they stay on the map.
  at(children, root).push(...others);
  const bump = (v: number, by: number) => {
    depth[v] = at(depth, v) + by;
    for (const k of at(children, v)) bump(k, by);
  };
  for (const other of others) bump(other, 1);

  const axes: TreeAxes = { cross: (s) => s.h, main: (s) => s.w };
  const measureSpan = (v: number): number => {
    const kids = at(children, v);
    const kidsSpan =
      kids.reduce((sum, k) => sum + measureSpan(k), 0) +
      gaps.node * Math.max(0, kids.length - 1);
    return Math.max(axes.cross(at(sizes, v)), kidsSpan);
  };
  const right: number[] = [];
  const left: number[] = [];
  let rightSpan = 0;
  let leftSpan = 0;
  for (const k of at(children, root)) {
    const s = measureSpan(k);
    if (rightSpan <= leftSpan) {
      right.push(k);
      rightSpan += s + gaps.node;
    } else {
      left.push(k);
      leftSpan += s + gaps.node;
    }
  }

  const rootSize = at(sizes, root);
  const positions: Point[] = sizes.map(() => ({ x: 0, y: 0 }));
  positions[root] = { x: -rootSize.w / 2, y: -rootSize.h / 2 };
  for (const [side, dir] of [
    [right, 1],
    [left, -1],
  ] as const) {
    if (side.length === 0) continue;
    const centre = tidyCross(side, children, sizes, axes, gaps.node);
    const nodes: number[] = [];
    const collect = (v: number) => {
      nodes.push(v);
      for (const k of at(children, v)) collect(k);
    };
    for (const v of side) collect(v);
    const shifted = depth.map((d) => d - 1);
    const bands = depthBands(nodes, shifted, sizes, axes, gaps.rank);
    const values = nodes.map((v) => at(centre, v));
    const mid = (Math.min(...values) + Math.max(...values)) / 2;
    for (const v of nodes) {
      const s = at(sizes, v);
      const d = at(shifted, v);
      const bandStart = rootSize.w / 2 + gaps.rank + at(bands.start, d);
      const inBand = (at(bands.size, d) - s.w) / 2;
      const x = dir === 1 ? bandStart + inBand : -(bandStart + inBand) - s.w;
      positions[v] = { x, y: at(centre, v) - mid - s.h / 2 };
    }
  }
  return positions;
}
