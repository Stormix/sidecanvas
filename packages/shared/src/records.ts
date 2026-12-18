import {
  AssetRecordType,
  b64Vecs,
  createBindingId,
  createShapeId,
  DIM_2D,
  type TLArrowBinding,
  type TLArrowBindingProps,
  type TLArrowShape,
  type TLArrowShapeProps,
  type TLAssetId,
  type TLDrawShape,
  type TLDrawShapeProps,
  type TLFrameShape,
  type TLFrameShapeProps,
  type TLGeoShape,
  type TLGeoShapeProps,
  type TLImageAsset,
  type TLImageShape,
  type TLImageShapeProps,
  type TLLineShape,
  type TLLineShapeProps,
  type TLNoteShape,
  type TLNoteShapeProps,
  type TLParentId,
  type TLShapeId,
  type TLTextShape,
  type TLTextShapeProps,
  toRichText,
} from "@tldraw/tlschema";
import { getIndexAbove, getIndices, type IndexKey } from "@tldraw/utils";
import {
  AGENT_CARD_DEFAULT_PROPS,
  AGENT_CARD_TYPE,
  type AgentCardProps,
  estimateAgentCardHeight,
  type TLAgentCardShape,
} from "./agent-card";
import { DEFAULT_PAGE_ID } from "./constants";
import { type Bounds, boundsCenter, type Point } from "./geometry";
import { agentMeta } from "./marks";

/** Where a new shape goes. `x`/`y` are in the parent's space (page space when parented to a page). */
export type Placement = {
  x: number;
  y: number;
  index: IndexKey;
  parentId?: TLParentId;
  id?: TLShapeId;
  rotation?: number;
};

/** The default props of tldraw 5.7.0's `getDefaultProps()`, copied from each ShapeUtil. */
export function defaultNoteProps(): TLNoteShapeProps {
  return {
    color: "black",
    richText: toRichText(""),
    size: "m",
    font: "draw",
    align: "middle",
    verticalAlign: "middle",
    labelColor: "black",
    growY: 0,
    fontSizeAdjustment: 1,
    url: "",
    scale: 1,
    textLastEditedBy: null,
  };
}

export function defaultTextProps(): TLTextShapeProps {
  return {
    color: "black",
    size: "m",
    w: 8,
    font: "draw",
    textAlign: "start",
    autoSize: true,
    scale: 1,
    richText: toRichText(""),
  };
}

export function defaultGeoProps(): TLGeoShapeProps {
  return {
    w: 100,
    h: 100,
    geo: "rectangle",
    dash: "draw",
    growY: 0,
    url: "",
    scale: 1,
    flipX: false,
    flipY: false,
    color: "black",
    labelColor: "black",
    fill: "none",
    size: "m",
    font: "draw",
    align: "middle",
    verticalAlign: "middle",
    richText: toRichText(""),
  };
}

export function defaultArrowProps(): TLArrowShapeProps {
  return {
    kind: "arc",
    elbowMidPoint: 0.5,
    dash: "draw",
    size: "m",
    fill: "none",
    color: "black",
    labelColor: "black",
    bend: 0,
    start: { x: 0, y: 0 },
    end: { x: 2, y: 0 },
    arrowheadStart: "none",
    arrowheadEnd: "arrow",
    richText: toRichText(""),
    labelPosition: 0.5,
    font: "draw",
    scale: 1,
  };
}

export function defaultImageProps(): TLImageShapeProps {
  return {
    w: 100,
    h: 100,
    assetId: null,
    playing: true,
    url: "",
    crop: null,
    flipX: false,
    flipY: false,
    altText: "",
  };
}

export function defaultFrameProps(): TLFrameShapeProps {
  return { w: 160 * 2, h: 90 * 2, name: "", color: "black" };
}

export function defaultDrawProps(): TLDrawShapeProps {
  return {
    segments: [],
    color: "black",
    fill: "none",
    dash: "draw",
    size: "m",
    isComplete: false,
    isClosed: false,
    isPen: false,
    scale: 1,
    scaleX: 1,
    scaleY: 1,
  };
}

/** ArrowBindingUtil.getDefaultProps() in tldraw 5.7.0 (terminal has no default). */
export function defaultArrowBindingProps(
  terminal: TLArrowBindingProps["terminal"],
): TLArrowBindingProps {
  return {
    terminal,
    normalizedAnchor: { x: 0.5, y: 0.5 },
    isExact: false,
    isPrecise: false,
    snap: "none",
  };
}

function baseShape(p: Placement) {
  return {
    id: p.id ?? createShapeId(),
    typeName: "shape" as const,
    x: p.x,
    y: p.y,
    rotation: p.rotation ?? 0,
    index: p.index,
    parentId: p.parentId ?? DEFAULT_PAGE_ID,
    isLocked: false,
    opacity: 1,
    meta: agentMeta(),
  };
}

type TextOptions<P> = { text?: string; props?: Partial<Omit<P, "richText">> };

export function buildNoteShape(
  p: Placement,
  opts: TextOptions<TLNoteShapeProps> = {},
): TLNoteShape {
  return {
    ...baseShape(p),
    type: "note",
    props: {
      ...defaultNoteProps(),
      ...opts.props,
      richText: toRichText(opts.text ?? ""),
    },
  };
}

export function buildTextShape(
  p: Placement,
  opts: TextOptions<TLTextShapeProps> = {},
): TLTextShape {
  return {
    ...baseShape(p),
    type: "text",
    props: {
      ...defaultTextProps(),
      ...opts.props,
      richText: toRichText(opts.text ?? ""),
    },
  };
}

export function buildGeoShape(
  p: Placement,
  opts: TextOptions<TLGeoShapeProps> = {},
): TLGeoShape {
  return {
    ...baseShape(p),
    type: "geo",
    props: {
      ...defaultGeoProps(),
      ...opts.props,
      richText: toRichText(opts.text ?? ""),
    },
  };
}

export function buildFrameShape(
  p: Placement,
  props: Partial<TLFrameShapeProps> = {},
): TLFrameShape {
  return {
    ...baseShape(p),
    type: "frame",
    props: { ...defaultFrameProps(), ...props },
  };
}

export function buildImageShape(
  p: Placement,
  opts: {
    assetId: TLAssetId;
    w: number;
    h: number;
    props?: Partial<TLImageShapeProps>;
  },
): TLImageShape {
  return {
    ...baseShape(p),
    type: "image",
    props: {
      ...defaultImageProps(),
      ...opts.props,
      assetId: opts.assetId,
      w: opts.w,
      h: opts.h,
    },
  };
}

export function buildImageAsset(opts: {
  id?: TLAssetId;
  /** Server-relative URL such as `/assets/<file>`, so it survives port changes. */
  src: string;
  w: number;
  h: number;
  name: string;
  mimeType: string;
  fileSize?: number;
  isAnimated?: boolean;
}): TLImageAsset {
  const props: TLImageAsset["props"] = {
    w: opts.w,
    h: opts.h,
    name: opts.name,
    isAnimated: opts.isAnimated ?? false,
    mimeType: opts.mimeType,
    src: opts.src,
  };
  if (opts.fileSize !== undefined) props.fileSize = opts.fileSize;
  return {
    id: opts.id ?? AssetRecordType.createId(),
    typeName: "asset",
    type: "image",
    props,
    meta: {},
  };
}

/** `start`/`end` are relative to the arrow's own x/y. */
export function buildArrowShape(
  p: Placement,
  opts: TextOptions<TLArrowShapeProps> & { start: Point; end: Point },
): TLArrowShape {
  return {
    ...baseShape(p),
    type: "arrow",
    props: {
      ...defaultArrowProps(),
      ...opts.props,
      start: { x: opts.start.x, y: opts.start.y },
      end: { x: opts.end.x, y: opts.end.y },
      richText: toRichText(opts.text ?? ""),
    },
  };
}

export function buildArrowBinding(opts: {
  arrowId: TLShapeId;
  targetId: TLShapeId;
  terminal: TLArrowBindingProps["terminal"];
  props?: Partial<Omit<TLArrowBindingProps, "terminal">>;
}): TLArrowBinding {
  return {
    id: createBindingId(),
    typeName: "binding",
    type: "arrow",
    fromId: opts.arrowId,
    toId: opts.targetId,
    props: { ...defaultArrowBindingProps(opts.terminal), ...opts.props },
    meta: {},
  };
}

export type ConnectorEnd = { id: TLShapeId; bounds: Bounds };
export type Connector = {
  arrow: TLArrowShape;
  bindings: [TLArrowBinding, TLArrowBinding];
};

/**
 * An arrow bound at both ends, from centre to centre. tldraw recomputes bound terminals at render
 * time, so the stored start/end only seed the arrow's bounds. Both ends must be on the same page,
 * and `bounds` are page space, so the arrow must be parented to that page.
 */
export function buildConnector(opts: {
  from: ConnectorEnd;
  to: ConnectorEnd;
  index: IndexKey;
  parentId?: TLParentId;
  id?: TLShapeId;
  text?: string;
  props?: Partial<Omit<TLArrowShapeProps, "richText" | "start" | "end">>;
}): Connector {
  const a = boundsCenter(opts.from.bounds);
  const b = boundsCenter(opts.to.bounds);
  const placement: Placement = { x: a.x, y: a.y, index: opts.index };
  if (opts.parentId !== undefined) placement.parentId = opts.parentId;
  if (opts.id !== undefined) placement.id = opts.id;
  const arrowOpts: Parameters<typeof buildArrowShape>[1] = {
    start: { x: 0, y: 0 },
    end: { x: b.x - a.x, y: b.y - a.y },
  };
  if (opts.text !== undefined) arrowOpts.text = opts.text;
  if (opts.props !== undefined) arrowOpts.props = opts.props;
  const arrow = buildArrowShape(placement, arrowOpts);
  return {
    arrow,
    bindings: [
      buildArrowBinding({
        arrowId: arrow.id,
        targetId: opts.from.id,
        terminal: "start",
      }),
      buildArrowBinding({
        arrowId: arrow.id,
        targetId: opts.to.id,
        terminal: "end",
      }),
    ],
  };
}

/** A finished freehand stroke through `points` (shape-local), encoded as a 2D segment like a mouse stroke. */
export function buildDrawShape(
  p: Placement,
  opts: {
    points: readonly Point[];
    isClosed?: boolean;
    props?: Partial<Omit<TLDrawShapeProps, "segments">>;
  },
): TLDrawShape {
  const path = b64Vecs.encodePoints(
    opts.points.map((pt) => ({ x: pt.x, y: pt.y })),
    DIM_2D,
  );
  return {
    ...baseShape(p),
    type: "draw",
    props: {
      ...defaultDrawProps(),
      isComplete: true,
      isClosed: opts.isClosed ?? false,
      ...opts.props,
      segments: [{ type: "free", path, dim: DIM_2D }],
    },
  };
}

/** A straight two-point line from the shape's x/y to `end` (shape-local), like the line tool makes. */
export function buildLineShape(
  p: Placement,
  opts: {
    end: Point;
    props?: Partial<Omit<TLLineShapeProps, "points" | "spline">>;
  },
): TLLineShape {
  const [a = getIndexAbove(null), b = getIndexAbove(a)] = getIndices(2);
  return {
    ...baseShape(p),
    type: "line",
    props: {
      dash: "draw",
      size: "m",
      color: "black",
      scale: 1,
      ...opts.props,
      spline: "line",
      points: {
        [a]: { id: a, index: a, x: 0, y: 0 },
        [b]: { id: b, index: b, x: opts.end.x, y: opts.end.y },
      },
    },
  };
}

export function buildAgentCardShape(
  p: Placement,
  opts: { text: string } & Partial<Omit<AgentCardProps, "text">>,
): TLAgentCardShape {
  const w = opts.w ?? AGENT_CARD_DEFAULT_PROPS.w;
  return {
    ...baseShape(p),
    type: AGENT_CARD_TYPE,
    props: {
      w,
      h: opts.h ?? estimateAgentCardHeight(opts.text, w),
      text: opts.text,
      color: opts.color ?? AGENT_CARD_DEFAULT_PROPS.color,
      replyTo: opts.replyTo ?? null,
    },
  };
}

/** The index just above every given sibling, for stacking a new shape on top. */
export function indexAbove(siblings: Iterable<{ index: IndexKey }>): IndexKey {
  let top: IndexKey | null = null;
  for (const s of siblings) {
    if (top === null || s.index > top) top = s.index;
  }
  return getIndexAbove(top);
}
