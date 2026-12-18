import { createShapeId, type TLEmbedShape } from "@tldraw/tlschema";
import { API, type ApiResponse } from "@sidecanvas/shared/api";
import {
  EMBED_META_KEY,
  embedMetaJson,
  type EmbedTarget,
  type ParsedEmbedRequest,
  parseEmbedTarget,
  readEmbedMeta,
} from "@sidecanvas/shared/embed";
import { agentMeta } from "@sidecanvas/shared/marks";
import { indexAbove } from "@sidecanvas/shared/records";
import type { BoardApp, RouteHandler } from "./board-api";
import { HttpError } from "./errors";
import { parseWith } from "./http";
import { freeSpot, requireShape } from "./placement";
import { itemRef } from "./views";

/** Hosted rooms run with pid 0 (`apps/hosted/src/room.ts`); they accept only https embeds. */
export function isHostedApp(app: Pick<BoardApp, "pid">): boolean {
  return app.pid === 0;
}

function titleOf(body: ParsedEmbedRequest, target: EmbedTarget): string {
  if (body.title) return body.title;
  if (target.kind === "repo") return target.path;
  return new URL(target.url).host;
}

function addEmbed(
  app: BoardApp,
  body: ParsedEmbedRequest,
  target: EmbedTarget,
): ApiResponse<"embed"> {
  const index = app.board.index();
  const anchor =
    body.near === undefined ? null : requireShape(index, body.near);
  const pageId = anchor ? index.pageOf(anchor) : index.firstPageId();
  const size = { w: body.w, h: body.h };
  const at = body.at ?? freeSpot(index, pageId, anchor, size);
  const shape: TLEmbedShape = {
    id: createShapeId(),
    typeName: "shape",
    type: "embed",
    x: at.x,
    y: at.y,
    rotation: 0,
    index: indexAbove(index.childrenOf(pageId)),
    parentId: pageId,
    isLocked: false,
    opacity: 1,
    meta: {
      ...agentMeta(),
      [EMBED_META_KEY]: embedMetaJson({
        rev: 0,
        title: titleOf(body, target),
      }),
    },
    props: { w: body.w, h: body.h, url: target.url },
  };
  app.board.commit({ puts: [shape] });
  return {
    embed: itemRef(app.board.index(), shape),
    url: target.url,
    source: target.kind,
  };
}

/** Bumps `meta.embed.rev`; every tab remounts the frame when it changes. */
function refreshEmbed(app: BoardApp, id: string): ApiResponse<"embedRefresh"> {
  const index = app.board.index();
  const shape = requireShape(index, id);
  if (shape.type !== "embed")
    throw new HttpError(
      "bad_request",
      `${id} is a ${shape.type}, not an embed`,
      { ids: [id] },
    );
  const current = readEmbedMeta(shape.meta);
  const rev = current.rev + 1;
  app.board.commit({
    puts: [
      {
        ...shape,
        meta: {
          ...shape.meta,
          [EMBED_META_KEY]: embedMetaJson({ ...current, rev }),
        },
      },
    ],
  });
  const stored = app.board.index().shapeById(id) ?? shape;
  return { embed: itemRef(app.board.index(), stored), rev };
}

/** Spread into `handlers` in board-api.ts. */
export const embedHandlers = {
  embed: async (app, request) => {
    const body = parseWith(API.embed.body, await request.json());
    const target = parseEmbedTarget(body.url, !isHostedApp(app));
    if (typeof target === "string") throw new HttpError("bad_request", target);
    return app.activity.track(
      "embed",
      () => addEmbed(app, body, target),
      (result) => ({
        summary: `embed "${titleOf(body, target)}"`,
        shapeIds: [result.embed.id],
        marks: [body.near],
      }),
    );
  },
  embedRefresh: async (app, request) => {
    const body = parseWith(API.embedRefresh.body, await request.json());
    return app.activity.track(
      "embed_refresh",
      () => refreshEmbed(app, body.id),
      (result, before) => {
        const shape = before.shapeById(body.id);
        const title = shape ? readEmbedMeta(shape.meta).title : undefined;
        return {
          summary: title ? `reloaded embed "${title}"` : "reloaded embed",
          shapeIds: [result.embed.id],
          marks: [],
        };
      },
    );
  },
} satisfies {
  embed: RouteHandler<"embed">;
  embedRefresh: RouteHandler<"embedRefresh">;
};
