import { Box, type Editor, isShapeId, type TLShapeId } from "tldraw";
import { API } from "@sidecanvas/shared/api";
import type { ExportTabRequest } from "@sidecanvas/shared/export";
import {
  answerTabRequest,
  paddedRegion,
  type Rendered,
  renderPng,
  roundBounds,
  toBase64,
} from "./screenshot";

const SYNC_GRACE_MS = 1500;

/** Answers `sidecanvas/export` with a PNG or an SVG of the requested shapes or region. */
export function answerExportRequest(
  editor: Editor | null,
  message: ExportTabRequest,
): Promise<void> {
  return answerTabRequest(editor, message, render, API.exportResult);
}

/**
 * ids: exactly those shapes (and what they contain), cropped to their bounds. Otherwise every
 * shape on the current page, cropped to `bounds` or to the page content.
 */
async function render(
  editor: Editor,
  message: ExportTabRequest,
): Promise<Rendered> {
  let shapeIds: TLShapeId[];
  let region: Box;
  if (message.ids) {
    const wanted = message.ids.filter(isShapeId);
    await waitForShapes(editor, wanted);
    shapeIds = wanted.filter((id) => editor.getShape(id) !== undefined);
    const boxes = shapeIds
      .map((id) => editor.getShapePageBounds(id))
      .filter((box) => box !== undefined);
    if (boxes.length === 0)
      throw new Error("None of the requested shapes are on the board.");
    region = Box.Common(boxes);
  } else {
    shapeIds = [
      ...editor.getSortedChildIdsForParent(editor.getCurrentPageId()),
    ];
    const content = editor.getCurrentPageBounds();
    if (message.bounds) {
      const { x, y, w, h } = message.bounds;
      region = new Box(x, y, w, h);
    } else if (content) {
      region = content;
    } else {
      throw new Error("The board is empty.");
    }
  }
  if (shapeIds.length === 0)
    throw new Error("There is nothing to export there.");
  region = paddedRegion(region, message.padding);

  if (message.format === "png")
    return renderPng(editor, shapeIds, region, message);
  const svg = await editor.getSvgString(shapeIds, {
    bounds: region,
    background: message.background,
    padding: 0,
  });
  if (!svg) throw new Error("Nothing to export.");
  return {
    data: toBase64(new TextEncoder().encode(svg.svg)),
    width: Math.max(1, Math.round(svg.width)),
    height: Math.max(1, Math.round(svg.height)),
    bounds: roundBounds(region),
  };
}

/** The agent may export shapes it made a moment ago; give sync a moment to bring them in. */
async function waitForShapes(editor: Editor, ids: readonly TLShapeId[]) {
  const deadline = Date.now() + SYNC_GRACE_MS;
  while (
    ids.some((id) => editor.getShape(id) === undefined) &&
    Date.now() < deadline
  ) {
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}
