import { type ReactNode, useEffect, useMemo, useRef } from "react";
import {
  HTMLContainer,
  useEditor,
  useIsEditing,
  useSvgExportContext,
  useValue,
} from "tldraw";
import { cn } from "@/lib/utils";
import {
  AGENT_CARD_METRICS,
  AGENT_CARD_TYPE,
  type TLAgentCardShape,
} from "@sidecanvas/shared/agent-card";
import { getEntrance } from "./entrances";
import { roughRoundedRect, seedFromId } from "./rough-outline";

export const CARD_RADIUS = 14;
const OUTLINE_INSET = 1.5;

/**
 * Handlers for a control inside a shape: tldraw ignores its presses instead of starting a select,
 * drag or brush.
 */
export function useStopCanvas() {
  const editor = useEditor();
  return {
    onPointerDown: editor.markEventAsHandled,
    onPointerUp: editor.markEventAsHandled,
    onTouchStart: editor.markEventAsHandled,
    onTouchEnd: editor.markEventAsHandled,
  };
}

/** True when this tab may answer and tick: not a viewer link and not a readonly editor. */
export function useCanInteract(): boolean {
  const editor = useEditor();
  const isExporting = useSvgExportContext() !== null;
  const readonly = useValue(
    "sidecanvas card readonly",
    () => editor.getIsReadonly(),
    [editor],
  );
  return !readonly && !isExporting;
}

/**
 * The agent card's frame: the tint, the hand-drawn outline, the entrance, a header and a body
 * whose height the card follows. Double-click enters a read mode where the body takes the pointer.
 */
export function CardShell({
  shape,
  icon,
  label,
  aside,
  resolved,
  onClipped,
  className,
  children,
}: {
  shape: TLAgentCardShape;
  icon: ReactNode;
  label: string;
  aside?: ReactNode;
  resolved: boolean;
  onClipped?: (clipped: boolean) => void;
  className?: string;
  children: ReactNode;
}) {
  const editor = useEditor();
  const isEditing = useIsEditing(shape.id);
  const isExporting = useSvgExportContext() !== null;
  const isResizing = useValue(
    "sidecanvas card resizing",
    () => editor.isIn("select.resizing"),
    [editor],
  );
  const entrance = useValue(
    "sidecanvas card entrance",
    () => getEntrance(shape.id),
    [shape.id],
  );
  const contentRef = useRef<HTMLDivElement>(null);
  const { w, h } = shape.props;
  const outline = useMemo(
    () =>
      roughRoundedRect(w, h, {
        seed: seedFromId(shape.id),
        radius: CARD_RADIUS,
        inset: OUTLINE_INSET,
      }),
    [shape.id, w, h],
  );

  // Height is written only from ResizeObserver callbacks (they also fire once on observe). Writing
  // during React's commit could land inside the sync client's remote merge and never reach the server.
  useEffect(() => {
    const content = contentRef.current;
    if (!content || isExporting || isResizing) return;
    const { headerHeight, padding, minHeight, maxHeight } = AGENT_CARD_METRICS;
    const fitHeight = () => {
      // tldraw culls off-screen shapes with display:none, which measures as zero height.
      if (content.getClientRects().length === 0) return;
      const natural = Math.ceil(
        headerHeight + padding * 2 + content.offsetHeight,
      );
      const target = Math.min(maxHeight, Math.max(minHeight, natural));
      onClipped?.(natural > maxHeight);
      if (editor.getIsReadonly() || Math.abs(h - target) < 1) return;
      editor.run(
        () =>
          editor.updateShape({
            id: shape.id,
            type: AGENT_CARD_TYPE,
            props: { h: target },
          }),
        { history: "ignore", ignoreShapeLock: true },
      );
    };
    const observer = new ResizeObserver(fitHeight);
    observer.observe(content);
    return () => observer.disconnect();
  }, [editor, shape.id, h, isExporting, isResizing, onClipped]);

  return (
    <HTMLContainer
      className={cn(
        "sc-card",
        `sc-card--${shape.props.color}`,
        className,
        resolved && "sc-icard--resolved",
        isEditing && "sc-card--reading",
        entrance && !isExporting && "sc-card--entering",
      )}
      style={{
        width: w,
        height: h,
        borderRadius: CARD_RADIUS,
        padding: AGENT_CARD_METRICS.padding,
        pointerEvents: isEditing ? "all" : "none",
        animationDelay: entrance ? `${entrance.delay}ms` : undefined,
      }}>
      <svg className='sc-card__outline' width={w} height={h} aria-hidden='true'>
        {outline.map((d) => (
          <path key={d} d={d} />
        ))}
      </svg>
      <div
        className='sc-card__header'
        style={{ height: AGENT_CARD_METRICS.headerHeight }}>
        {icon}
        <span>{label}</span>
        {aside && <span className='sc-icard__aside'>{aside}</span>}
      </div>
      <div
        className='sc-card__body'
        onPointerDown={isEditing ? editor.markEventAsHandled : undefined}>
        <div ref={contentRef}>{children}</div>
      </div>
    </HTMLContainer>
  );
}
