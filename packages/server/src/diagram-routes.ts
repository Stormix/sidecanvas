import { API } from "@sidecanvas/shared/api";
import { truncateText } from "@sidecanvas/shared/describe";
import { plural } from "@sidecanvas/shared/text";
import { arrangeShapes } from "./arrange";
import type { RouteHandler } from "./board-api";
import { buildDiagram } from "./diagram";
import { requireShape } from "./placement";
import { findSpace } from "./find-space";
import { parseWith } from "./http";

/** Spread into board-api.ts `handlers`. */
export const diagramHandlers = {
  diagram: async (app, request) => {
    const body = parseWith(API.diagram.body, await request.json());
    return app.activity.track(
      "diagram",
      () => buildDiagram(app.board, body),
      (result) => {
        const nodeIds = Object.values(result.nodes);
        const what = `diagram of ${plural(nodeIds.length, "node")}`;
        return {
          summary: body.title
            ? `${what} in "${truncateText(body.title, 24)}"`
            : what,
          shapeIds: [result.frame?.id, ...nodeIds, ...result.arrows],
          marks: [body.near],
        };
      },
    );
  },
  arrange: async (app, request) => {
    const body = parseWith(API.arrange.body, await request.json());
    return app.activity.track(
      "arrange",
      () => arrangeShapes(app.board, body),
      (result) => {
        const ids = result.moved.map((ref) => ref.id);
        return {
          summary: `arranged ${plural(ids.length, "shape")} as a ${body.as}`,
          shapeIds: ids,
          marks: ids,
        };
      },
    );
  },
  findSpace: async (app, request) => {
    const body = parseWith(API.findSpace.body, await request.json());
    const index = app.board.index();
    const anchor =
      body.near === undefined ? null : requireShape(index, body.near);
    const size = { w: body.w, h: body.h };
    const spot = findSpace(index, {
      pageId: anchor ? index.pageOf(anchor) : index.firstPageId(),
      size,
      anchor,
      side: body.side,
      gap: body.gap,
    });
    return { x: Math.round(spot.x), y: Math.round(spot.y), ...size };
  },
} satisfies {
  diagram: RouteHandler<"diagram">;
  arrange: RouteHandler<"arrange">;
  findSpace: RouteHandler<"findSpace">;
};
