import { useEditor, useValue } from "tldraw";
import { AGENT_CARD_TYPE } from "@sidecanvas/shared/agent-card";
import { ENTRANCE_MS, getEntrances } from "./entrances";

const GHOST_GAP = 6;

/**
 * New agent shapes start as a faint ghost and firm up: a stylesheet rule fades the shape's own
 * elements in from the moment they mount, and, except for cards (which close their own outline),
 * a dashed sky frame closes around it.
 */
export function EntranceGhosts() {
  const editor = useEditor();
  const entrances = useValue("sidecanvas entrances", getEntrances, []);
  const fadeRules = [...entrances]
    .map(
      ([id, { delay }]) =>
        `[data-shape-id="${CSS.escape(id)}"]{animation:sc-ghost-in ${ENTRANCE_MS}ms cubic-bezier(0.16,1,0.3,1) ${delay}ms backwards}`,
    )
    .join("\n");

  const frames = useValue(
    "sidecanvas entrance frames",
    () => {
      const zoom = editor.getZoomLevel();
      return [...getEntrances()].flatMap(([id, { delay }]) => {
        const shape = editor.getShape(id);
        const bounds =
          shape &&
          shape.type !== AGENT_CARD_TYPE &&
          editor.getShapePageBounds(shape);
        if (!bounds) return [];
        const topLeft = editor.pageToViewport(bounds.point);
        return [
          {
            id,
            delay,
            x: topLeft.x,
            y: topLeft.y,
            w: bounds.w * zoom,
            h: bounds.h * zoom,
          },
        ];
      });
    },
    [editor],
  );

  return (
    <div className='sc-marks'>
      {fadeRules && <style>{fadeRules}</style>}
      {frames.map((frame) => {
        const width = frame.w + GHOST_GAP * 2;
        const height = frame.h + GHOST_GAP * 2;
        return (
          <svg
            key={frame.id}
            className='sc-entrance-frame'
            aria-hidden='true'
            width={width}
            height={height}
            style={{
              left: frame.x - GHOST_GAP,
              top: frame.y - GHOST_GAP,
              animationDelay: `${frame.delay}ms`,
            }}>
            <rect x={1} y={1} width={width - 2} height={height - 2} rx={10} />
          </svg>
        );
      })}
    </div>
  );
}
