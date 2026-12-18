import { ChevronDown, LocateFixed, MousePointer2, ScanEye } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import {
  clamp,
  type Editor,
  isShapeId,
  type TLShapeId,
  useEditor,
  usePassThroughWheelEvents,
  useValue,
  Vec,
} from "tldraw";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import type { AgentActivity } from "@sidecanvas/shared/api";
import type { Bounds } from "@sidecanvas/shared/geometry";
import { plural } from "@sidecanvas/shared/text";
import { getActivity, isBatchDone, setBubbleOnScreen } from "./activity";
import { getAgentState } from "./board-state";
import { freeEdgeY, placeBubble, tetherPath } from "./bubble-placement";
import { getFollowing, setFollowing } from "./follow";
import { HandTick } from "./hand-drawn";
import { IslandOutline } from "./island-outline";
import { type DoneMoment, getDoneMoment, receivedLine } from "./moments";
import { prefersReducedMotion } from "./theme";

const GLIDE_MS = 700;
/** Where the cursor waits while the agent works without a focus: just under the top island. */
const PARK = { dx: 150, y: 92 };
const EDGE = { left: 16, top: 16, right: 40, bottom: 112 };
/** The edge marker's tip, from the side of the screen it points past. */
const MARKER_INSET = 8;
/** How far the rotated cursor icon can reach from its tip, in any direction. */
const CURSOR_REACH = 24;
/** The tag hangs this far below the cursor tip. */
const TAG_DROP = 22;
const RECENT_NOTES = 5;
/** Shapes whose text the bubble must not hide. Strokes, arrows and frames can sit under it. */
const COVERABLE_TYPES: ReadonlySet<string> = new Set([
  "agent-card",
  "note",
  "text",
  "geo",
  "image",
]);
const PANEL_SELECTOR = [
  ".sc-island:not(.sc-agent-bubble)",
  ".tlui-menu-zone",
  ".tlui-share-zone",
  ".tlui-style-panel__wrapper",
  ".tlui-main-toolbar__inner",
  ".tlui-navigation-panel",
  '[class*="tl-watermark"]',
].join(", ");
/** MousePointer2's tip points up and to the left. */
const CURSOR_TIP_ANGLE = (-3 * Math.PI) / 4;

type Anchor = { key: string; shapeId: TLShapeId | null };

/** While "All N done" shows, the cursor stays on the last mark it finished. */
function readAnchor(editor: Editor): Anchor | null {
  const { state } = getAgentState(editor);
  const done = getDoneMoment();
  const focus = getActivity()?.focus ?? done?.focus ?? null;
  if (focus !== null && isShapeId(focus)) {
    const shape = editor.getShape(focus);
    if (
      shape &&
      editor.getAncestorPageId(shape) === editor.getCurrentPageId()
    ) {
      return { key: focus, shapeId: focus };
    }
  }
  return state === "working" || done ? { key: "park", shapeId: null } : null;
}

function parkPoint(width: number): Vec {
  return new Vec(width / 2 + PARK.dx, PARK.y);
}

function screenRect(
  editor: Editor,
  page: { minX: number; minY: number; maxX: number; maxY: number },
): Bounds {
  const min = editor.pageToViewport({ x: page.minX, y: page.minY });
  const max = editor.pageToViewport({ x: page.maxX, y: page.maxY });
  return { x: min.x, y: min.y, w: max.x - min.x, h: max.y - min.y };
}

type Target = { point: Vec; offscreen: boolean; toward: Vec | null };

/**
 * Where the cursor goes: the focus shape's right edge, a little above its bottom, kept on screen.
 * When the shape is entirely off screen the cursor waits right at the nearest side edge, tip
 * outward, and points at it.
 */
function targetFor(
  editor: Editor,
  anchor: Anchor,
  width: number,
  height: number,
): Target {
  const bounds = anchor.shapeId
    ? editor.getShapePageBounds(anchor.shapeId)
    : undefined;
  if (!bounds)
    return { point: parkPoint(width), offscreen: false, toward: null };
  const rect = screenRect(editor, bounds);
  const raw = new Vec(
    rect.x + rect.w + 4,
    rect.y + rect.h - Math.min(rect.h / 2, 28),
  );
  const offscreen =
    rect.x + rect.w < EDGE.left ||
    rect.x > width - EDGE.right ||
    rect.y + rect.h < EDGE.top ||
    rect.y > height - EDGE.bottom;
  const side = offscreen ? { left: MARKER_INSET, right: MARKER_INSET } : EDGE;
  const point = new Vec(
    clamp(raw.x, side.left, width - side.right),
    clamp(raw.y, EDGE.top, height - EDGE.bottom),
  );
  const toward = offscreen
    ? new Vec(rect.x + rect.w / 2, rect.y + rect.h / 2)
    : null;
  return { point, offscreen, toward };
}

/** The tag sits right of the cursor, or left of it when that would run off the screen. */
function tagOffset(x: number, tagWidth: number, viewportWidth: number): number {
  return x + 16 + tagWidth > viewportWidth - 8 ? -tagWidth - 6 : 16;
}

/** What the cursor covers with its tip at (x, y), turned any way, plus the tag hanging off it. */
function markerRect(
  x: number,
  y: number,
  tag: { left: number; w: number; h: number },
): Bounds {
  const left = Math.min(-CURSOR_REACH, tag.left);
  const right = Math.max(CURSOR_REACH, tag.left + tag.w);
  return {
    x: x + left,
    y: y - CURSOR_REACH,
    w: right - left,
    h: CURSOR_REACH + TAG_DROP + tag.h,
  };
}

function panelRects(container: HTMLElement): Bounds[] {
  const origin = container.getBoundingClientRect();
  return Array.from(container.querySelectorAll(PANEL_SELECTOR), (element) => {
    const rect = element.getBoundingClientRect();
    return {
      x: rect.left - origin.left,
      y: rect.top - origin.top,
      w: rect.width,
      h: rect.height,
    };
  });
}

function shapeRects(editor: Editor): Bounds[] {
  const viewport = editor.getViewportPageBounds();
  const rects: Bounds[] = [];
  for (const shape of editor.getCurrentPageShapes()) {
    if (!COVERABLE_TYPES.has(shape.type)) continue;
    const bounds = editor.getShapePageBounds(shape);
    if (bounds && viewport.collides(bounds))
      rects.push(screenRect(editor, bounds));
  }
  return rects;
}

function easeOutExpo(t: number): number {
  return t >= 1 ? 1 : 1 - 2 ** (-10 * t);
}

/**
 * The agent's cursor, labelled "agent", with a speech bubble for its step and thinking. It glides
 * between focus shapes and follows the camera; its bubble takes whichever side of it covers the
 * least, tied back to the tag by a drawn line. With the focus off screen it waits at the edge, in a
 * gap between cards, without its bubble (the Activity island then carries its step and thinking),
 * pointing the way, and its tag jumps there. It waits under the top island while working without a
 * focus, and leaves when the agent goes idle, after a short "All N done" when it finished a batch.
 * Hovering the cursor shows the latest thinking note in full; double-clicking it toggles follow.
 */
export function AgentPresence() {
  const editor = useEditor();
  const anchor = useValue("sidecanvas agent anchor", () => readAnchor(editor), [
    editor,
  ]);
  const snapshot = useValue("sidecanvas activity", getActivity, []);
  const { state, step } = useValue(
    "sidecanvas agent state",
    () => getAgentState(editor),
    [editor],
  );
  const done = useValue("sidecanvas done moment", getDoneMoment, []);
  const received = useValue(
    "sidecanvas send received",
    () => receivedLine(getActivity()),
    [],
  );
  const following = useValue("sidecanvas following", getFollowing, []);
  const [offscreen, setOffscreen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const cursorRef = useRef<SVGSVGElement>(null);
  const tagRef = useRef<HTMLElement>(null);
  const bubbleRef = useRef<HTMLDivElement>(null);
  const tetherRef = useRef<SVGPathElement>(null);
  const anchorRef = useRef(anchor);
  anchorRef.current = anchor;
  const visible = anchor !== null;
  usePassThroughWheelEvents(bubbleRef);

  useEffect(() => {
    if (!visible) return;
    const reduced = prefersReducedMotion();
    const container = editor.getContainer();
    let glide: { key: string; from: Vec; start: number } | null = null;
    let position: Vec | null = null;
    let side: number | null = null;
    let frame = requestAnimationFrame(function tick(now) {
      frame = requestAnimationFrame(tick);
      const current = anchorRef.current;
      const root = rootRef.current;
      const cursor = cursorRef.current;
      const tag = tagRef.current;
      const bubble = bubbleRef.current;
      const tether = tetherRef.current;
      if (!current || !root || !cursor || !tag || !bubble || !tether) return;
      // Read layout before writing styles, so a frame costs one layout pass.
      const size = { w: bubble.offsetWidth, h: bubble.offsetHeight };
      const tagSize = { w: tag.offsetWidth, h: tag.offsetHeight };
      const panels = panelRects(container);
      const shapes = shapeRects(editor);
      const { w, h } = editor.getViewportScreenBounds();
      const target = targetFor(editor, current, w, h);
      // At the edge, slide along it to the nearest spot where the marker hides no card or panel.
      const goal = target.offscreen
        ? new Vec(
            target.point.x,
            freeEdgeY({
              ideal: target.point.y,
              min: EDGE.top,
              max: h - EDGE.bottom,
              rectAt: (y) =>
                markerRect(target.point.x, y, {
                  left: tagOffset(target.point.x, tagSize.w, w),
                  ...tagSize,
                }),
              obstacles: [...shapes, ...panels],
            }),
          )
        : target.point;
      if (glide?.key !== current.key) {
        glide = {
          key: current.key,
          from: position ?? parkPoint(w),
          start: now,
        };
      }
      const progress = reduced
        ? 1
        : easeOutExpo((now - glide.start) / GLIDE_MS);
      const p = Vec.Lrp(glide.from, goal, progress);
      position = p;
      const tagLeft = tagOffset(p.x, tagSize.w, w);
      const placement = placeBubble({
        cursor: p,
        tag: markerRect(p.x, p.y, { left: tagLeft, ...tagSize }),
        size,
        viewport: { w, h },
        panels,
        shapes,
        previous: side,
      });
      side = placement.side;
      const angle = target.toward
        ? Math.atan2(target.toward.y - p.y, target.toward.x - p.x) -
          CURSOR_TIP_ANGLE
        : 0;
      root.style.transform = `translate(${p.x}px, ${p.y}px)`;
      cursor.style.transform = `rotate(${angle}rad)`;
      tag.style.left = `${tagLeft}px`;
      bubble.style.left = `${placement.x - p.x}px`;
      bubble.style.top = `${placement.y - p.y}px`;
      tether.setAttribute(
        "d",
        tetherPath(
          { x: tagLeft, y: TAG_DROP, w: tagSize.w, h: tagSize.h },
          { x: placement.x - p.x, y: placement.y - p.y, w: size.w, h: size.h },
        ),
      );
      setOffscreen(target.offscreen);
    });
    return () => cancelAnimationFrame(frame);
  }, [editor, visible]);

  useEffect(() => {
    setBubbleOnScreen(visible && !offscreen);
    return () => setBubbleOnScreen(false);
  }, [visible, offscreen]);

  const latestThought = snapshot?.thinking.at(-1)?.text ?? null;
  const showFocus = () => {
    const focus = anchorRef.current?.shapeId;
    const bounds = focus ? editor.getShapePageBounds(focus) : undefined;
    if (bounds) {
      editor.centerOnPoint(bounds.center, {
        animation: { duration: editor.options.animationMediumMs },
      });
    }
  };

  return (
    <div
      ref={rootRef}
      className='sc-ui sc-agent-presence'
      data-visible={visible}
      data-offscreen={offscreen}
      inert={!visible}
      data-testid='agent-presence'>
      <svg className='sc-agent-presence__tether' aria-hidden='true'>
        <path ref={tetherRef} />
      </svg>
      <Tooltip>
        <TooltipTrigger asChild>
          <span
            className='sc-agent-presence__hit'
            role='img'
            aria-label={following ? "agent, the camera follows it" : "agent"}
            onDoubleClick={() => setFollowing(!following)}
            data-testid='agent-cursor'>
            <MousePointer2
              ref={cursorRef}
              className='sc-agent-presence__cursor'
            />
            {!offscreen && (
              <span
                ref={(element) => {
                  tagRef.current = element;
                }}
                className='sc-agent-presence__tag'>
                agent
                {following && <ScanEye className='size-3' />}
              </span>
            )}
          </span>
        </TooltipTrigger>
        <TooltipContent
          side='top'
          align='start'
          className='flex max-w-80 flex-col gap-1'>
          {latestThought && (
            <span className='font-hand text-[13px] leading-normal text-balance'>
              {latestThought}
            </span>
          )}
          <span className={cn(latestThought && "opacity-70")}>
            {following
              ? "Double-click to stop following"
              : "Double-click to follow the agent"}
          </span>
        </TooltipContent>
      </Tooltip>
      {offscreen && (
        <button
          ref={(element) => {
            tagRef.current = element;
          }}
          type='button'
          className='sc-agent-presence__tag sc-agent-presence__tag--jump'
          aria-label='Show where the agent is working'
          title='Show where the agent is working'
          onClick={showFocus}>
          agent
          <LocateFixed className='size-3' aria-hidden='true' />
        </button>
      )}
      <div
        ref={bubbleRef}
        className='sc-island sc-island--sketched sc-agent-bubble'>
        <IslandOutline
          seedKey='island:bubble'
          className='sc-agent-bubble__outline'
        />
        <SpeechBubble
          snapshot={snapshot}
          state={state}
          step={step}
          received={received}
          done={done}
        />
      </div>
    </div>
  );
}

function stepLine(
  state: AgentActivity["state"],
  step: string | null,
  received: string | null,
): string {
  if (received) return received;
  if (step) return step;
  if (state === "working") return "Working on your marks";
  if (state === "listening") return "Listening for your next Send";
  return "Looking at this";
}

function doneLine(count: number): string {
  return count === 1 ? "Done" : `All ${count} done`;
}

function SpeechBubble({
  snapshot,
  state,
  step,
  received,
  done,
}: {
  snapshot: AgentActivity | null;
  state: AgentActivity["state"];
  step: string | null;
  received: string | null;
  done: DoneMoment | null;
}) {
  const [expanded, setExpanded] = useState(false);
  const notesId = useId();
  const notes = done
    ? []
    : (snapshot?.thinking.slice(-RECENT_NOTES).toReversed() ?? []);
  const [latest, ...earlier] = notes;
  const batchDone =
    done !== null || (snapshot !== null && isBatchDone(snapshot));
  const progress = batchDone ? "done" : state === "working" ? "working" : null;

  return (
    <>
      {done ? (
        <p
          className='flex items-center gap-1.5 font-hand text-[17px] leading-snug font-bold text-bubble-step'
          data-testid='batch-done'>
          <HandTick drawing={{ delay: 0 }} className='size-4 text-ok' />
          {doneLine(done.count)}
        </p>
      ) : (
        <p className='line-clamp-2 font-hand text-[17px] leading-snug font-bold text-bubble-step'>
          {stepLine(state, step, received)}
        </p>
      )}
      {latest && (
        <p className='mt-1.5 line-clamp-3 font-hand text-sm leading-normal text-thinking'>
          {latest.text}
        </p>
      )}
      {expanded && earlier.length > 0 && (
        <ol
          id={notesId}
          className='mt-2 flex max-h-40 flex-col gap-1.5 overflow-y-auto pr-1'>
          {earlier.map((note) => (
            <li
              key={`${note.at}-${note.text}`}
              className='line-clamp-3 font-hand text-[13px] leading-normal text-thinking/85'>
              {note.text}
            </li>
          ))}
        </ol>
      )}
      {earlier.length > 0 && (
        <button
          type='button'
          className='mt-1.5 inline-flex cursor-pointer items-center gap-1 rounded-sm text-xs font-medium text-muted-foreground outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/60'
          aria-expanded={expanded}
          aria-controls={notesId}
          onClick={() => setExpanded((open) => !open)}>
          <ChevronDown
            className={cn("size-3.5", expanded && "rotate-180")}
            aria-hidden='true'
          />
          {expanded ? "Show less" : plural(earlier.length, "earlier note")}
        </button>
      )}
      {progress && (
        <div
          className='sc-progress mt-2.5'
          data-state={progress}
          role='progressbar'
          aria-label={progress === "done" ? "Batch done" : "Working"}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={progress === "done" ? 100 : undefined}>
          <span />
        </div>
      )}
    </>
  );
}
