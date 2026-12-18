import type { TLPageId, TLShape } from "@tldraw/tlschema";
import { getIndexAbove, type JsonObject } from "@tldraw/utils";
import type {
  AgentCardColor,
  TLAgentCardShape,
} from "@sidecanvas/shared/agent-card";
import type { CardsResponse } from "@sidecanvas/shared/api";
import { type Point, unionBounds } from "@sidecanvas/shared/geometry";
import { findFreeSpot } from "@sidecanvas/shared/layout";
import {
  buildAgentCardShape,
  buildConnector,
  indexAbove,
} from "@sidecanvas/shared/records";
import type { Board } from "./board";
import type { BoardIndex } from "./board-index";
import { notFoundIds } from "./errors";
import { obstacles } from "./find-space";
import { itemRef } from "./views";

/** tldraw arrows bind to anything except arrows and groups. */
export function canBindTo(shape: TLShape): boolean {
  return shape.type !== "arrow" && shape.type !== "group";
}

export function requireShape(index: BoardIndex, id: string): TLShape {
  const shape = index.shapeById(id);
  if (!shape) throw notFoundIds([id]);
  return shape;
}

/** Beside `anchor` without overlapping anything; beside the page's content without one. */
export function freeSpot(
  index: BoardIndex,
  pageId: TLPageId,
  anchor: TLShape | null,
  size: { w: number; h: number },
): Point {
  const occupied = obstacles(index, pageId, anchor);
  if (anchor) return findFreeSpot(index.pageBounds(anchor), size, occupied);
  const content = unionBounds(occupied);
  return content ? findFreeSpot(content, size, occupied) : { x: 0, y: 0 };
}

export type CardOptions = {
  text: string;
  h: number;
  width: number;
  color: AgentCardColor;
  meta: JsonObject;
  replyTo?: string;
  near?: string;
  at?: Point;
  /** Draw an arrow from the card to `replyTo`. */
  arrow: boolean;
};

/**
 * Stores an agent card placed like add_card: beside `replyTo` with an arrow to it, beside `near`,
 * at `at`, or beside the page's content.
 */
export function placeCard(board: Board, opts: CardOptions): CardsResponse {
  const index = board.index();
  const anchorId = opts.replyTo ?? opts.near;
  const anchor = anchorId === undefined ? null : requireShape(index, anchorId);
  const target = opts.replyTo === undefined ? null : anchor;
  const pageId = anchor ? index.pageOf(anchor) : index.firstPageId();
  const size = { w: opts.width, h: opts.h };
  const at = opts.at ?? freeSpot(index, pageId, anchor, size);
  const cardIndex = indexAbove(index.childrenOf(pageId));
  const built = buildAgentCardShape(
    { x: at.x, y: at.y, index: cardIndex, parentId: pageId },
    {
      text: opts.text,
      w: size.w,
      h: size.h,
      color: opts.color,
      replyTo: target?.id ?? null,
    },
  );
  const card: TLAgentCardShape = {
    ...built,
    meta: { ...built.meta, ...opts.meta },
  };
  const connector =
    target && opts.arrow && canBindTo(target)
      ? buildConnector({
          from: { id: card.id, bounds: { x: at.x, y: at.y, ...size } },
          to: { id: target.id, bounds: index.pageBounds(target) },
          index: getIndexAbove(cardIndex),
          parentId: pageId,
          props: { color: opts.color },
        })
      : null;
  board.commit({
    puts: connector ? [card, connector.arrow, ...connector.bindings] : [card],
  });
  const after = board.index();
  return {
    card: itemRef(after, card),
    arrow: connector && itemRef(after, connector.arrow),
  };
}
