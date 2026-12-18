import type { JsonObject } from "@tldraw/utils";
import {
  estimateFileCardHeight,
  FILE_CARD_META_KEY,
  type fileCardRequestSchema,
  type fileCardResponseSchema,
} from "@sidecanvas/shared/file-card";
import type * as z from "zod";
import type { BoardApp } from "./board-api";
import { placeCard } from "./placement";
import { describeShape } from "./views";

type FileCardBody = z.output<typeof fileCardRequestSchema>;
type FileCardResult = z.output<typeof fileCardResponseSchema>;

/** The card text: readable in get_board, and the fallback rendering for tabs without the file view. */
function cardText(body: FileCardBody): string {
  const head = `**${body.path}:${body.start}-${body.end}**`;
  const parts = [head];
  if (body.note) parts.push(body.note);
  parts.push(body.code);
  return parts.join("\n\n");
}

function fileCardMeta(body: FileCardBody): JsonObject {
  const meta: JsonObject = {
    path: body.path,
    start: body.start,
    end: body.end,
    lang: body.lang,
    code: body.code,
    href: body.href,
  };
  if (body.note) meta.note = body.note;
  if (body.more) meta.more = true;
  return meta;
}

/**
 * POST /api/file-card: an agent card that shows a file's path, a snippet and an editor link,
 * placed like add_card. The snippet arrives as text (the CLI reads the file), so hosted boards
 * never touch the checkout. Recorded as `add_card`, which undo_reply also removes.
 */
export async function addFileCard(
  app: BoardApp,
  body: FileCardBody,
): Promise<FileCardResult> {
  return app.activity.track(
    "add_card",
    () =>
      placeCard(app.board, {
        text: cardText(body),
        h: estimateFileCardHeight(
          body.note,
          body.code.split("\n").length,
          body.width,
        ),
        width: body.width,
        color: body.color,
        meta: { [FILE_CARD_META_KEY]: fileCardMeta(body) },
        replyTo: body.replyTo,
        near: body.near,
        at: body.at,
        arrow: body.arrow,
      }),
    (result, _before, after) => {
      const card = after.shapeById(result.card.id);
      return {
        summary: card ? describeShape(after, card) : `card "${body.path}"`,
        shapeIds: [result.card.id, result.arrow?.id],
        marks: [body.replyTo, body.near],
      };
    },
  );
}
