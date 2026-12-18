import * as z from "zod";
import type {
  BoardItem,
  BoardResponse,
  ParsedQuery,
} from "@sidecanvas/shared/api";
import type { Bounds } from "@sidecanvas/shared/geometry";
import type { BoardIndex } from "./board-index";
import { HttpError, notFoundIds } from "./errors";
import { buildBoardItem, compareOrder, type OrderKey, orderKey } from "./views";

const cursorSchema = z.tuple([z.number(), z.number(), z.string()]);

function encodeCursor(key: OrderKey): string {
  return Buffer.from(JSON.stringify([key.y, key.x, key.id])).toString(
    "base64url",
  );
}

function decodeCursor(cursor: string): OrderKey {
  try {
    const [y, x, id] = cursorSchema.parse(
      JSON.parse(Buffer.from(cursor, "base64url").toString("utf8")),
    );
    return { y, x, id };
  } catch {
    throw new HttpError(
      "bad_request",
      "cursor is not a value returned as nextCursor",
    );
  }
}

/** Closed-interval overlap, so zero-width shapes (straight lines) on the edge still count. */
function touches(a: Bounds, b: Bounds): boolean {
  return (
    a.x <= b.x + b.w && b.x <= a.x + a.w && a.y <= b.y + b.h && b.y <= a.y + a.h
  );
}

/**
 * GET /api/board. The page cursor is the sort key of the last item returned, so items added or
 * removed elsewhere on the board do not shift later pages.
 */
export function listBoard(
  index: BoardIndex,
  query: ParsedQuery<"board">,
): BoardResponse {
  let shapes = [...index.shapes.values()];
  if (query.ids) {
    const missing = query.ids.filter((id) => !index.shapeById(id));
    if (missing.length > 0) throw notFoundIds(missing);
    const wanted = new Set(query.ids);
    shapes = shapes.filter((s) => wanted.has(s.id));
  }
  const area = query.bounds;
  if (area) shapes = shapes.filter((s) => touches(index.pageBounds(s), area));
  const items: BoardItem[] = shapes
    .map((s) => buildBoardItem(index, s))
    .sort((a, b) => compareOrder(orderKey(a), orderKey(b)));
  const after = query.cursor === undefined ? null : decodeCursor(query.cursor);
  const start = after
    ? items.findIndex((item) => compareOrder(orderKey(item), after) > 0)
    : 0;
  const from = start === -1 ? items.length : start;
  const page = items.slice(from, from + query.limit);
  const last = page[page.length - 1];
  const hasMore = from + page.length < items.length;
  return {
    items: page,
    total: items.length,
    nextCursor: hasMore && last ? encodeCursor(orderKey(last)) : null,
  };
}
