import { Box, type Editor, isShapeId, type TLShapeId } from "tldraw";
import {
  API,
  type ScreenshotResultRequest,
  type ScreenshotTabRequest,
  type WireBounds,
} from "@sidecanvas/shared/api";
import { errorMessage } from "@sidecanvas/shared/text";
import { request } from "./server-api";

const MAX_PIXEL_RATIO = 2;

/** What a tab sends back for a rendered region: the same fields for screenshots and exports. */
export type Rendered = Omit<
  Extract<ScreenshotResultRequest, { ok: true }>,
  "requestId" | "ok"
>;

/**
 * Renders a region the server asked for and posts it to `route`, or posts the reason it could not.
 * The server matches the answer to its request by `requestId`.
 */
export async function answerTabRequest<M extends { requestId: string }>(
  editor: Editor | null,
  message: M,
  render: (editor: Editor, message: M) => Promise<Rendered>,
  route: typeof API.screenshotResult | typeof API.exportResult,
): Promise<void> {
  let result: ScreenshotResultRequest;
  try {
    if (!editor) throw new Error("The board tab is still loading.");
    result = {
      requestId: message.requestId,
      ok: true,
      ...(await render(editor, message)),
    };
  } catch (error) {
    result = {
      requestId: message.requestId,
      ok: false,
      error: errorMessage(error),
    };
  }

  try {
    await request(route, { json: result });
  } catch (error) {
    console.error(`sidecanvas: could not deliver to ${route.path}`, error);
  }
}

/** `region` grown by `padding`; throws when that leaves nothing to render. */
export function paddedRegion(region: Box, padding: number): Box {
  const padded = Box.ExpandBy(region, padding);
  if (!(Math.max(padded.w, padded.h) > 0))
    throw new Error("The requested region is empty.");
  return padded;
}

/** PNG of `region`, at up to MAX_PIXEL_RATIO pixels per page unit and `maxEdge` pixels long. */
export async function renderPng(
  editor: Editor,
  shapeIds: TLShapeId[],
  region: Box,
  options: { background: boolean; maxEdge: number },
): Promise<Rendered> {
  const { blob } = await editor.toImage(shapeIds, {
    format: "png",
    bounds: region,
    background: options.background,
    padding: 0,
    pixelRatio: Math.min(
      MAX_PIXEL_RATIO,
      options.maxEdge / Math.max(region.w, region.h),
    ),
  });
  const bytes = new Uint8Array(await blob.arrayBuffer());
  return {
    data: toBase64(bytes),
    ...readPngSize(bytes),
    bounds: roundBounds(region),
  };
}

export function toBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  let binary = "";
  for (let start = 0; start < bytes.length; start += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(start, start + chunkSize));
  }
  return btoa(binary);
}

export function roundBounds(box: Box): WireBounds {
  return {
    x: Math.round(box.x),
    y: Math.round(box.y),
    w: Math.round(box.w),
    h: Math.round(box.h),
  };
}

/** Width and height from the PNG IHDR chunk, which always starts at byte 16. */
function readPngSize(bytes: Uint8Array) {
  if (bytes.length < 24) throw new Error("The exported image is not a PNG.");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return { width: view.getUint32(16), height: view.getUint32(20) };
}

/** Answers `sidecanvas/screenshot`: every shape on the page, cropped to the requested region. */
export function answerScreenshotRequest(
  editor: Editor | null,
  message: ScreenshotTabRequest,
): Promise<void> {
  return answerTabRequest(editor, message, capture, API.screenshotResult);
}

async function capture(
  editor: Editor,
  message: ScreenshotTabRequest,
): Promise<Rendered> {
  const target = resolveTarget(editor, message);
  const region = paddedRegion(target.region, message.padding);
  const shapeIds = editor.getSortedChildIdsForParent(target.pageId);
  if (shapeIds.length === 0)
    throw new Error("There is nothing on that page to capture.");
  return renderPng(editor, shapeIds, region, message);
}

/**
 * ids: the union of their page bounds, on the page that holds the first of them. bounds: as given,
 * on the current page. Neither: everything on the current page.
 */
function resolveTarget(editor: Editor, message: ScreenshotTabRequest) {
  if (message.ids && message.ids.length > 0) {
    const ids = message.ids
      .filter(isShapeId)
      .filter((id) => editor.getShape(id) !== undefined);
    const pageId =
      ids[0] === undefined ? undefined : editor.getAncestorPageId(ids[0]);
    if (!pageId)
      throw new Error("None of the requested shapes are on the board.");
    const boxes = ids
      .filter((id) => editor.getAncestorPageId(id) === pageId)
      .map((id) => editor.getShapePageBounds(id))
      .filter((box) => box !== undefined);
    if (boxes.length === 0)
      throw new Error("The requested shapes have no bounds.");
    return { pageId, region: Box.Common(boxes) };
  }
  const pageId = editor.getCurrentPageId();
  if (message.bounds) {
    const { x, y, w, h } = message.bounds;
    return { pageId, region: new Box(x, y, w, h) };
  }
  const region = editor.getCurrentPageBounds();
  if (!region) throw new Error("The board is empty.");
  return { pageId, region };
}
