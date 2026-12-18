import { type TLShapeId, useEditor, useValue } from "tldraw";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import type { QueueItem } from "@sidecanvas/shared/api";
import { type MarkMeta, readShapeMeta } from "@sidecanvas/shared/marks";
import { getActivity, queueByMark } from "./activity";
import { HandRing, HandTick } from "./hand-drawn";
import { getPinDrawing, getTickDrawing } from "./moments";

type MarkOverlayItem = {
  id: TLShapeId;
  mark: MarkMeta;
  /** Viewport (container) coordinates of the shape's page bounds. */
  x: number;
  y: number;
  w: number;
  h: number;
};

const OUTLINE_GAP = 4;

/**
 * Screen-space decorations for the human's marks on the current page: a dashed outline while
 * draft, a numbered queue pin once sent, and a check badge (resolution on hover) once resolved.
 * A pin draws its ring in when the mark is sent, and the badge writes its tick when it resolves.
 */
export function MarkOverlay() {
  const editor = useEditor();
  const items = useValue(
    "sidecanvas mark overlay",
    () => {
      const viewport = editor.getViewportPageBounds();
      const zoom = editor.getZoomLevel();
      const result: MarkOverlayItem[] = [];
      for (const shape of editor.getCurrentPageShapes()) {
        const meta = readShapeMeta(shape.meta);
        if (meta.author !== "human" || !meta.mark) continue;
        const bounds = editor.getShapePageBounds(shape);
        if (!bounds || !viewport.collides(bounds)) continue;
        const topLeft = editor.pageToViewport(bounds.point);
        result.push({
          id: shape.id,
          mark: meta.mark,
          x: topLeft.x,
          y: topLeft.y,
          w: bounds.w * zoom,
          h: bounds.h * zoom,
        });
      }
      return result;
    },
    [editor],
  );
  const queue = useValue(
    "sidecanvas queue by mark",
    () => queueByMark(getActivity()),
    [],
  );

  return (
    <div className='sc-marks'>
      {items.map((item) => (
        <MarkDecoration key={item.id} item={item} queued={queue.get(item.id)} />
      ))}
    </div>
  );
}

function pinLabel(queued: QueueItem | undefined): string {
  if (!queued) return "Sent to the agent, waiting for a reply";
  if (queued.status === "queued")
    return `Mark ${queued.order}: sent, waiting for the agent`;
  return `Mark ${queued.order}: the agent is working on it`;
}

function MarkDecoration({
  item,
  queued,
}: {
  item: MarkOverlayItem;
  queued: QueueItem | undefined;
}) {
  const { id, mark, x, y, w, h } = item;
  const pinDrawing = useValue(
    "sidecanvas pin drawing",
    () => getPinDrawing(id),
    [id],
  );
  const tickDrawing = useValue(
    "sidecanvas tick drawing",
    () => getTickDrawing(id),
    [id],
  );
  switch (mark.status) {
    case "draft":
      return (
        <div
          className='sc-mark-outline'
          data-testid='mark-draft'
          style={{
            left: x - OUTLINE_GAP,
            top: y - OUTLINE_GAP,
            width: w + OUTLINE_GAP * 2,
            height: h + OUTLINE_GAP * 2,
          }}
        />
      );
    case "open":
      return (
        <span
          className='sc-mark-pin'
          data-testid='mark-pin'
          data-drawing={pinDrawing !== undefined}
          data-status={
            queued?.status === "queued" || !queued ? "queued" : "working"
          }
          style={{ left: x, top: y }}
          role='img'
          aria-label={pinLabel(queued)}>
          <HandRing seedKey={id} drawing={pinDrawing} />
          {queued?.order}
        </span>
      );
    case "resolved": {
      const by = mark.resolvedBy === "human" ? "you" : "the agent";
      const resolution = mark.resolution ?? "Resolved";
      return (
        <Tooltip>
          <TooltipTrigger asChild>
            <span
              className='sc-mark-badge'
              data-drawing={tickDrawing !== undefined}
              data-testid='mark-resolved'
              style={{ left: x, top: y }}
              role='img'
              aria-label={`Resolved by ${by}: ${resolution}`}>
              <HandTick drawing={tickDrawing} className='size-3.5' />
            </span>
          </TooltipTrigger>
          <TooltipContent side='bottom'>
            <span className='font-medium'>Resolved by {by}.</span> {resolution}
          </TooltipContent>
        </Tooltip>
      );
    }
  }
}
