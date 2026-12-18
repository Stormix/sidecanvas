import {
  AssetRecordType,
  type TLArrowShape,
  type TLDefaultColorStyle,
  type TLParentId,
  type TLRecord,
  type TLShape,
  toRichText,
} from "@tldraw/tlschema";
import {
  getIndexAbove,
  getIndexBetween,
  getIndicesAbove,
  type IndexKey,
} from "@tldraw/utils";
import {
  AGENT_CARD_COLORS,
  isAgentCardColor,
  estimateAgentCardHeight,
} from "@sidecanvas/shared/agent-card";
import type {
  CardsResponse,
  ConnectResponse,
  DeleteShapesResponse,
  DrawResponse,
  ImagesResponse,
  MoveShapesResponse,
  ParsedBody,
  PatchShapesResponse,
  SectionsResponse,
} from "@sidecanvas/shared/api";
import { itemKind } from "@sidecanvas/shared/describe";
import {
  applyMat,
  boundsCorners,
  boundsFromPoints,
  expandBounds,
  getArrowPageTerminals,
  getShapeLocalBounds,
  getShapePageTransform,
  invertMat,
  type Mat,
  type Point,
  unionBounds,
} from "@sidecanvas/shared/geometry";
import { LAYOUT_GAP } from "@sidecanvas/shared/constants";
import { readShapeMeta } from "@sidecanvas/shared/marks";
import {
  buildConnector,
  buildFrameShape,
  buildImageAsset,
  buildImageShape,
  buildTextShape,
  indexAbove,
} from "@sidecanvas/shared/records";
import type { AssetStore, ImageSource } from "./assets";
import type { Board } from "./board";
import type { BoardIndex } from "./board-index";
import { buildDrawItems } from "./drawing";
import { HttpError, notFoundIds } from "./errors";
import { canBindTo, freeSpot, placeCard, requireShape } from "./placement";
import { itemRef, roundBounds } from "./views";

const DEFAULT_IMAGE_MAX_WIDTH = 640;
const CAPTION_GAP = 8;
const IDENTITY: Mat = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };

type ShapeUpdate = ParsedBody<"updateShapes">["updates"][number];

function requireShapes(index: BoardIndex, ids: readonly string[]): TLShape[] {
  const unique = [...new Set(ids)];
  const missing = unique.filter((id) => !index.shapeById(id));
  if (missing.length > 0) throw notFoundIds(missing);
  return unique.flatMap((id) => index.shapeById(id) ?? []);
}

/** All-or-nothing: without `force`, any human-authored shape in the set blocks the whole request. */
function requireAgentAuthored(
  shapes: readonly TLShape[],
  force: boolean,
): void {
  if (force) return;
  const human = shapes
    .filter((s) => readShapeMeta(s.meta).author !== "agent")
    .map((s) => s.id);
  if (human.length > 0) {
    throw new HttpError(
      "protected_shape",
      `these shapes are the human's; pass force: true to change them: ${human.join(", ")}`,
      { ids: human },
    );
  }
}

function normalizeAngle(radians: number): number {
  const full = Math.PI * 2;
  return ((radians % full) + full) % full;
}

function linear(m: Mat): Mat {
  return { ...m, e: 0, f: 0 };
}

/** The agent's write operations. Each validates everything, then commits once. */
export class BoardEditor {
  constructor(
    private readonly board: Board,
    private readonly assets: Pick<AssetStore, "store"> &
      Partial<Pick<AssetStore, "readPath" | "fetchUrl">>,
  ) {}

  addCard(body: ParsedBody<"cards">): CardsResponse {
    return placeCard(this.board, {
      text: body.text,
      h: estimateAgentCardHeight(body.text, body.width),
      width: body.width,
      color: body.color,
      meta: {},
      replyTo: body.replyTo,
      near: body.near,
      at: body.at,
      arrow: body.arrow,
    });
  }

  async addImage(body: ParsedBody<"images">): Promise<ImagesResponse> {
    const anchorId = body.replyTo ?? body.near;
    if (anchorId !== undefined) requireShape(this.board.index(), anchorId);
    const source = await this.readImageSource(body);
    const stored = await this.assets.store(source.bytes);
    const index = this.board.index();
    const anchor =
      anchorId === undefined ? null : requireShape(index, anchorId);
    const pageId = anchor ? index.pageOf(anchor) : index.firstPageId();

    const w = body.width ?? Math.min(DEFAULT_IMAGE_MAX_WIDTH, stored.width);
    const h = Math.max(1, Math.round((w * stored.height) / stored.width));
    const captionProps = {
      autoSize: false,
      w,
      textAlign: "middle",
      font: "sans",
      size: "s",
      color: "blue",
    } as const;
    const captionHeight =
      body.caption === undefined
        ? 0
        : CAPTION_GAP +
          getShapeLocalBounds(
            buildTextShape(
              { x: 0, y: 0, index: getIndexAbove(null) },
              { text: body.caption, props: captionProps },
            ),
            index,
          ).h;
    const at =
      body.at ?? freeSpot(index, pageId, anchor, { w, h: h + captionHeight });

    const assetId = AssetRecordType.createId(stored.hash);
    const puts: TLRecord[] = [];
    if (!index.assets.has(assetId)) {
      puts.push(
        buildImageAsset({
          id: assetId,
          src: stored.src,
          w: stored.width,
          h: stored.height,
          name: body.name ?? source.name,
          mimeType: stored.mimeType,
          fileSize: stored.size,
          isAnimated: stored.isAnimated,
        }),
      );
    }
    const imageIndex = indexAbove(index.childrenOf(pageId));
    const image = buildImageShape(
      { x: at.x, y: at.y, index: imageIndex, parentId: pageId },
      { assetId, w, h, props: { altText: body.caption ?? "" } },
    );
    puts.push(image);
    let topIndex = imageIndex;
    let caption: TLShape | null = null;
    if (body.caption !== undefined) {
      topIndex = getIndexAbove(topIndex);
      caption = buildTextShape(
        {
          x: at.x,
          y: at.y + h + CAPTION_GAP,
          index: topIndex,
          parentId: pageId,
        },
        { text: body.caption, props: captionProps },
      );
      puts.push(caption);
    }
    let arrow: TLShape | null = null;
    if (
      body.replyTo !== undefined &&
      anchor &&
      body.arrow &&
      canBindTo(anchor)
    ) {
      const connector = buildConnector({
        from: { id: image.id, bounds: { x: at.x, y: at.y, w, h } },
        to: { id: anchor.id, bounds: index.pageBounds(anchor) },
        index: getIndexAbove(topIndex),
        parentId: pageId,
        props: { color: "blue" },
      });
      arrow = connector.arrow;
      puts.push(arrow, ...connector.bindings);
    }
    this.board.commit({ puts });
    const after = this.board.index();
    return {
      image: itemRef(after, image),
      asset: {
        id: assetId,
        src: stored.src,
        mimeType: stored.mimeType,
        w: stored.width,
        h: stored.height,
      },
      caption: caption && itemRef(after, caption),
      arrow: arrow && itemRef(after, arrow),
    };
  }

  connect(body: ParsedBody<"connect">): ConnectResponse {
    const index = this.board.index();
    const from = requireShape(index, body.from);
    const to = requireShape(index, body.to);
    const pageId = index.pageOf(from);
    if (index.pageOf(to) !== pageId) {
      throw new HttpError("bad_request", "from and to are on different pages");
    }
    const unbindable = [from, to].filter((s) => !canBindTo(s)).map((s) => s.id);
    if (unbindable.length > 0) {
      throw new HttpError(
        "bad_request",
        "arrows cannot attach to arrows or groups",
        {
          ids: unbindable,
        },
      );
    }
    const { arrow, bindings } = buildConnector({
      from: { id: from.id, bounds: index.pageBounds(from) },
      to: { id: to.id, bounds: index.pageBounds(to) },
      index: indexAbove(index.childrenOf(pageId)),
      parentId: pageId,
      text: body.label,
      props: { color: body.color },
    });
    this.board.commit({ puts: [arrow, ...bindings] });
    return { arrow: itemRef(this.board.index(), arrow) };
  }

  updateShapes(body: ParsedBody<"updateShapes">): PatchShapesResponse {
    const index = this.board.index();
    const shapes = requireShapes(
      index,
      body.updates.map((u) => u.id),
    );
    requireAgentAuthored(shapes, body.force);
    const working = new Map<string, TLShape>(shapes.map((s) => [s.id, s]));
    const problems: string[] = [];
    const badIds: string[] = [];
    for (const update of body.updates) {
      const current = working.get(update.id);
      if (!current) continue;
      const next = applyUpdate(current, update);
      if (typeof next === "string") {
        problems.push(`${update.id}: ${next}`);
        badIds.push(update.id);
      } else {
        working.set(update.id, next);
      }
    }
    if (problems.length > 0) {
      throw new HttpError("invalid_record", problems.join("; "), {
        ids: [...new Set(badIds)],
      });
    }
    const updated = [...working.values()];
    this.board.commit({ puts: updated });
    const after = this.board.index();
    return { updated: updated.map((s) => itemRef(after, s)) };
  }

  moveShapes(body: ParsedBody<"moveShapes">): MoveShapesResponse {
    const index = this.board.index();
    const shapes = requireShapes(index, body.ids);
    requireAgentAuthored(shapes, body.force);
    const delta = moveDelta(index, shapes, body);
    const selected = new Set<string>(shapes.map((s) => s.id));
    const roots = shapes.filter(
      (s) => !index.ancestors(s).some((a) => selected.has(a.id)),
    );
    const moved = new Map<string, TLShape>();
    for (const shape of roots) {
      const parent = index.shapeById(shape.parentId);
      const toLocal = parent
        ? linear(invertMat(getShapePageTransform(parent, index)))
        : IDENTITY;
      const local = applyMat(toLocal, delta);
      moved.set(shape.id, {
        ...shape,
        x: shape.x + local.x,
        y: shape.y + local.y,
      });
    }
    this.board.commit({ puts: [...moved.values()] });
    const after = this.board.index();
    return {
      moved: shapes.map((s) => itemRef(after, moved.get(s.id) ?? s)),
    };
  }

  deleteShapes(body: ParsedBody<"deleteShapes">): DeleteShapesResponse {
    const index = this.board.index();
    const doomed = new Map<string, TLShape>();
    for (const shape of requireShapes(index, body.ids)) {
      doomed.set(shape.id, shape);
      for (const child of index.descendants(shape.id))
        doomed.set(child.id, child);
    }
    requireAgentAuthored([...doomed.values()], body.force);

    for (const binding of index.bindings) {
      if (!doomed.has(binding.toId) || doomed.has(binding.fromId)) continue;
      const arrow = index.getShape(binding.fromId);
      if (arrow && readShapeMeta(arrow.meta).author === "agent")
        doomed.set(arrow.id, arrow);
    }
    for (const group of emptiedGroups(index, doomed))
      doomed.set(group.id, group);

    const bindingIds = index.bindings
      .filter((b) => doomed.has(b.fromId) || doomed.has(b.toId))
      .map((b) => b.id);
    const frozenArrows = new Map<string, TLArrowShape>();
    for (const binding of index.bindings) {
      if (!doomed.has(binding.toId) || doomed.has(binding.fromId)) continue;
      const arrow =
        frozenArrows.get(binding.fromId) ?? index.getShape(binding.fromId);
      if (arrow?.type !== "arrow") continue;
      frozenArrows.set(
        arrow.id,
        freezeTerminal(index, arrow, binding.props.terminal),
      );
    }
    this.board.commit({
      puts: [...frozenArrows.values()],
      deletes: [...doomed.keys(), ...bindingIds],
    });
    return { deleted: [...doomed.keys()] };
  }

  addSection(body: ParsedBody<"sections">): SectionsResponse {
    const index = this.board.index();
    const members = new Map<string, TLShape>();
    for (const shape of requireShapes(index, body.ids)) {
      const lifted = outermostGroup(index, shape);
      members.set(lifted.id, lifted);
    }
    const roots = [...members.values()].filter(
      (s) => !index.ancestors(s).some((a) => members.has(a.id)),
    );
    const first = roots[0];
    if (!first) throw new HttpError("bad_request", "nothing to group");
    const pageId = index.pageOf(first);
    if (roots.some((s) => index.pageOf(s) !== pageId)) {
      throw new HttpError("bad_request", "the shapes are on different pages");
    }
    const parentId: TLParentId = roots.every(
      (s) => s.parentId === first.parentId,
    )
      ? first.parentId
      : pageId;
    const parent = index.shapeById(parentId);
    const parentMatrix = parent
      ? getShapePageTransform(parent, index)
      : IDENTITY;
    const toParent = invertMat(parentMatrix);

    const inParent = roots.map((s) =>
      boundsFromPoints(
        boundsCorners(getShapeLocalBounds(s, index)).map((p) =>
          applyMat(toParent, applyMat(getShapePageTransform(s, index), p)),
        ),
      ),
    );
    const area = unionBounds(inParent);
    if (!area) throw new HttpError("bad_request", "nothing to group");
    const box = expandBounds(area, body.padding);

    const frame = buildFrameShape(
      {
        x: box.x,
        y: box.y,
        index: frameIndexBelow(index, parentId, roots),
        parentId,
      },
      { name: body.title, w: Math.max(1, box.w), h: Math.max(1, box.h) },
    );
    const parentRotation = Math.atan2(parentMatrix.b, parentMatrix.a);
    const ordered = [...roots].sort((a, b) =>
      a.index < b.index ? -1 : a.index > b.index ? 1 : 0,
    );
    const childIndices = getIndicesAbove(null, ordered.length);
    const children: TLShape[] = [];
    for (const [i, shape] of ordered.entries()) {
      const m = getShapePageTransform(shape, index);
      const origin = applyMat(toParent, { x: m.e, y: m.f });
      children.push({
        ...shape,
        parentId: frame.id,
        x: origin.x - box.x,
        y: origin.y - box.y,
        rotation: normalizeAngle(Math.atan2(m.b, m.a) - parentRotation),
        index: childIndices[i] ?? getIndexAbove(null),
      });
    }
    this.board.commit({ puts: [frame, ...children] });
    return { frame: itemRef(this.board.index(), frame) };
  }

  /** Real tldraw shapes in one commit, on the first page, optionally inside a new titled frame. */
  draw(body: ParsedBody<"draw">): DrawResponse {
    const index = this.board.index();
    const pageId = index.firstPageId();
    const top = indexAbove(index.childrenOf(pageId));
    const shapes = buildDrawItems(
      body.shapes,
      pageId,
      getIndicesAbove(
        body.group === undefined ? top : null,
        body.shapes.length,
      ),
    );
    const area = unionBounds(
      shapes.map((s) => {
        const local = getShapeLocalBounds(s, index);
        return { ...local, x: local.x + s.x, y: local.y + s.y };
      }),
    );
    if (!area) throw new HttpError("bad_request", "nothing to draw");
    const ids = shapes.map((s) => s.id);
    if (body.group === undefined) {
      this.board.commit({ puts: shapes });
      return { ids, bounds: roundBounds(area), frame: null };
    }
    const box = expandBounds(area, LAYOUT_GAP);
    const frame = buildFrameShape(
      { x: box.x, y: box.y, index: top, parentId: pageId },
      { name: body.group, w: box.w, h: box.h },
    );
    const children = shapes.map((s) => ({
      ...s,
      parentId: frame.id,
      x: s.x - box.x,
      y: s.y - box.y,
    }));
    this.board.commit({ puts: [frame, ...children] });
    return {
      ids,
      bounds: roundBounds(area),
      frame: itemRef(this.board.index(), frame),
    };
  }

  private async readImageSource(
    body: ParsedBody<"images">,
  ): Promise<ImageSource> {
    if (body.path !== undefined && this.assets.readPath)
      return this.assets.readPath(body.path);
    if (body.url !== undefined && this.assets.fetchUrl)
      return this.assets.fetchUrl(body.url);
    if (body.data !== undefined)
      return { bytes: Buffer.from(body.data, "base64"), name: "image" };
    throw new HttpError(
      "bad_request",
      "send the image as base64 data on a hosted board",
    );
  }
}

function moveDelta(
  index: BoardIndex,
  shapes: readonly TLShape[],
  body: ParsedBody<"moveShapes">,
): Point {
  if ("by" in body) return body.by;
  const area = unionBounds(shapes.map((s) => index.pageBounds(s)));
  if (!area) throw new HttpError("bad_request", "nothing to move");
  return { x: body.to.x - area.x, y: body.to.y - area.y };
}

/** Groups left with no children once `doomed` is gone, innermost first. */
function emptiedGroups(
  index: BoardIndex,
  doomed: ReadonlyMap<string, TLShape>,
): TLShape[] {
  const gone = new Set(doomed.keys());
  const result: TLShape[] = [];
  let changed = true;
  while (changed) {
    changed = false;
    for (const shape of [...gone].flatMap((id) => index.shapeById(id) ?? [])) {
      const parent = index.shapeById(shape.parentId);
      if (parent?.type !== "group" || gone.has(parent.id)) continue;
      if (index.getChildren(parent.id).every((child) => gone.has(child.id))) {
        gone.add(parent.id);
        result.push(parent);
        changed = true;
      }
    }
  }
  return result;
}

/** Pins an arrow end where it renders now, as tldraw does when the shape it was bound to goes away. */
function freezeTerminal(
  index: BoardIndex,
  arrow: TLArrowShape,
  terminal: "start" | "end",
): TLArrowShape {
  const pagePoint = getArrowPageTerminals(arrow, index)[terminal];
  const local = applyMat(
    invertMat(getShapePageTransform(arrow, index)),
    pagePoint,
  );
  return {
    ...arrow,
    props: { ...arrow.props, [terminal]: { x: local.x, y: local.y } },
  };
}

function outermostGroup(index: BoardIndex, shape: TLShape): TLShape {
  let result = shape;
  for (const ancestor of index.ancestors(shape)) {
    if (ancestor.type !== "group") break;
    result = ancestor;
  }
  return result;
}

/** Directly beneath the lowest member, so the frame covers nothing that used to show above it. */
function frameIndexBelow(
  index: BoardIndex,
  parentId: TLParentId,
  roots: readonly TLShape[],
): IndexKey {
  const siblings = index.childrenOf(parentId);
  const memberIds = new Set<string>(roots.map((r) => r.id));
  const position = siblings.findIndex((s) => memberIds.has(s.id));
  if (position === -1) return indexAbove(siblings);
  return getIndexBetween(
    siblings[position - 1]?.index ?? null,
    siblings[position]?.index ?? null,
  );
}

function withProps<S extends TLShape>(shape: S, patch: Partial<S["props"]>): S {
  return { ...shape, props: { ...shape.props, ...patch } };
}

function withText(shape: TLShape, text: string): TLShape | string {
  switch (shape.type) {
    case "note":
    case "text":
    case "geo":
    case "arrow":
      return withProps(shape, { richText: toRichText(text) });
    case "agent-card":
      return withProps(shape, {
        text,
        h: estimateAgentCardHeight(text, shape.props.w),
      });
    case "frame":
      return withProps(shape, { name: text });
    default:
      return `${itemKind(shape)} shapes have no text`;
  }
}

function withColor(
  shape: TLShape,
  color: TLDefaultColorStyle,
): TLShape | string {
  switch (shape.type) {
    case "agent-card":
      return isAgentCardColor(color)
        ? withProps(shape, { color })
        : `cards accept only ${AGENT_CARD_COLORS.join(", ")}`;
    case "note":
    case "text":
    case "geo":
    case "arrow":
    case "draw":
    case "highlight":
    case "line":
    case "frame":
      return withProps(shape, { color });
    default:
      return `${itemKind(shape)} shapes have no color`;
  }
}

function withSize(
  shape: TLShape,
  w: number | undefined,
  h: number | undefined,
): TLShape | string {
  switch (shape.type) {
    case "geo":
      return withProps(shape, {
        w: w ?? shape.props.w,
        h: h ?? shape.props.h + shape.props.growY,
        growY: 0,
      });
    case "agent-card": {
      const width = w ?? shape.props.w;
      const height =
        h ??
        (w === undefined
          ? shape.props.h
          : estimateAgentCardHeight(shape.props.text, width));
      return withProps(shape, { w: width, h: height });
    }
    case "frame":
    case "image":
    case "video":
    case "bookmark":
    case "embed":
      return withProps(shape, { w: w ?? shape.props.w, h: h ?? shape.props.h });
    case "text":
      if (h !== undefined)
        return "text height follows its content; pass w only";
      return w === undefined ? shape : withProps(shape, { w, autoSize: false });
    case "note":
      return "notes have a fixed size";
    default:
      return `${itemKind(shape)} shapes cannot be resized this way`;
  }
}

/** Text, then color, then size; the first property the shape kind lacks is the error. */
function applyUpdate(shape: TLShape, update: ShapeUpdate): TLShape | string {
  let next = shape;
  if (update.text !== undefined) {
    const result = withText(next, update.text);
    if (typeof result === "string") return result;
    next = result;
  }
  if (update.color !== undefined) {
    const result = withColor(next, update.color);
    if (typeof result === "string") return result;
    next = result;
  }
  if (update.w !== undefined || update.h !== undefined) {
    const result = withSize(next, update.w, update.h);
    if (typeof result === "string") return result;
    next = result;
  }
  return next;
}
