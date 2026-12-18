import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { type Editor, useEditor, useValue } from "tldraw";
import { roughArrow, seedFromId } from "./rough-outline";
import { SEND_KBD_KEYS } from "./send";

const NOTE_TOOL = '[data-testid="tools.note"]';
const TOOLBAR = ".tlui-main-toolbar";
/** Panels the arrow must not run under; without a clear path it is left out. */
const OBSTACLES = ".sc-bottom-left, .tlui-style-panel__wrapper";
const TAIL_GAP = 16;
const TIP_GAP = 10;
const MIN_LENGTH = 60;
const SAMPLES = 24;

type Point = { x: number; y: number };
type ArrowPoints = { from: Point; via: Point; to: Point };

function quadraticAt({ from, via, to }: ArrowPoints, t: number): Point {
  const u = 1 - t;
  return {
    x: u * u * from.x + 2 * u * t * via.x + t * t * to.x,
    y: u * u * from.y + 2 * u * t * via.y + t * t * to.y,
  };
}

/**
 * From under the hint's text to just above the note tool, bowed like a quick pen stroke, in the
 * hint's own coordinates; null when the tool is missing, too close, or a panel is in the way.
 */
function measureArrow(
  editor: Editor,
  root: HTMLElement,
  text: HTMLElement,
): ArrowPoints | null {
  const container = editor.getContainer();
  const tool = container.querySelector(NOTE_TOOL);
  if (!tool) return null;
  const origin = root.getBoundingClientRect();
  const textRect = text.getBoundingClientRect();
  const toolRect = tool.getBoundingClientRect();
  const from = {
    x: textRect.left + textRect.width / 2 - origin.left,
    y: textRect.bottom + TAIL_GAP - origin.top,
  };
  const to = {
    x: toolRect.left + toolRect.width / 2 - origin.left,
    y: toolRect.top - TIP_GAP - origin.top,
  };
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  if (dy < MIN_LENGTH) return null;
  const length = Math.hypot(dx, dy);
  const bow = Math.min(90, length * 0.22);
  const points = {
    from,
    via: {
      x: (from.x + to.x) / 2 - (dy / length) * bow,
      y: (from.y + to.y) / 2 + (dx / length) * bow,
    },
    to,
  };
  const obstacles = Array.from(
    container.querySelectorAll(OBSTACLES),
    (element) => element.getBoundingClientRect(),
  );
  for (let i = 0; i <= SAMPLES; i++) {
    const p = quadraticAt(points, i / SAMPLES);
    const x = p.x + origin.left;
    const y = p.y + origin.top;
    const blocked = obstacles.some(
      (rect) =>
        x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom,
    );
    if (blocked) return null;
  }
  return points;
}

/** First-run guidance in the middle of an empty page; it goes away with the first shape. */
export function EmptyBoardHint() {
  const editor = useEditor();
  const empty = useValue(
    "sidecanvas page empty",
    () => !editor.getIsReadonly() && editor.getCurrentPageShapeIds().size === 0,
    [editor],
  );
  return empty ? <HintContent editor={editor} /> : null;
}

/** The hint in handwriting, with a drawn arrow to the note tool when there is a clear path. */
function HintContent({ editor }: { editor: Editor }) {
  const rootRef = useRef<HTMLDivElement>(null);
  const textRef = useRef<HTMLDivElement>(null);
  const [arrow, setArrow] = useState<ArrowPoints | null>(null);

  useLayoutEffect(() => {
    const root = rootRef.current;
    const text = textRef.current;
    if (!root || !text) return;
    const measure = () => setArrow(measureArrow(editor, root, text));
    const observer = new ResizeObserver(measure);
    const panels = editor
      .getContainer()
      .querySelectorAll(`${TOOLBAR}, ${OBSTACLES}`);
    for (const element of [root, text, ...panels]) observer.observe(element);
    measure();
    return () => observer.disconnect();
  }, [editor]);

  const paths = useMemo(
    () =>
      arrow
        ? roughArrow(arrow.from, arrow.via, arrow.to, seedFromId("hint:arrow"))
        : [],
    [arrow],
  );

  return (
    <div
      ref={rootRef}
      className='sc-ui pointer-events-none absolute inset-0 grid place-items-center p-6'>
      <div
        ref={textRef}
        className='flex max-w-[22rem] flex-col items-center gap-2 text-center'
        data-testid='empty-hint'>
        <p className='font-hand text-[22px] leading-tight font-bold text-foreground'>
          Leave a mark for the agent
        </p>
        <p className='font-hand text-base leading-snug text-muted-foreground'>
          Drop a note, circle anything, then press {SEND_KBD_KEYS.join("+")}.
        </p>
      </div>
      {paths.length > 0 && (
        <svg className='sc-hint-arrow' aria-hidden='true'>
          {paths.map((d) => (
            <path
              key={d}
              className='sc-hint-arrow__stroke'
              d={d}
              pathLength={1}
            />
          ))}
        </svg>
      )}
    </div>
  );
}
