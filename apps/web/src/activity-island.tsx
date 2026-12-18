import { ChevronDown, ScanEye } from "lucide-react";
import { type ComponentProps, useEffect, useId, useRef, useState } from "react";
import {
  type Editor,
  useEditor,
  usePassThroughWheelEvents,
  useValue,
} from "tldraw";
import { Button } from "@/components/ui/button";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import type {
  ActivityAction,
  AgentActivity,
  QueueItem,
} from "@sidecanvas/shared/api";
import { plural } from "@sidecanvas/shared/text";
import {
  existingShapeIds,
  formatElapsed,
  getActivity,
  isBubbleOnScreen,
  zoomToShapes,
} from "./activity";
import { getAgentState, type LiveAgentState } from "./board-state";
import { getFollowing, setFollowing } from "./follow";
import { HandRing, HandTick } from "./hand-drawn";
import { IslandOutline } from "./island-outline";
import {
  getPinDrawing,
  getTickDrawing,
  isStatusFresh,
  markStatusSeen,
  receivedLine,
} from "./moments";
import { useStoredOpen } from "./stored-flag";

/** Rows the timeline shows by default, the step in progress included. */
const VISIBLE_STATIONS = 3;
function useNow(ticking: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!ticking) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [ticking]);
  return now;
}

type CollapsedSummary = { tool: string | null; text: string };

function collapsedSummary(
  snapshot: AgentActivity | null,
  agent: LiveAgentState,
  received: string | null,
): CollapsedSummary {
  const lastAction = snapshot?.actions.at(-1);
  const fromAction = lastAction
    ? { tool: lastAction.tool, text: lastAction.summary }
    : null;
  if (received) return { tool: null, text: received };
  if (agent.state === "working") {
    if (agent.step) return { tool: null, text: agent.step };
    return fromAction ?? { tool: null, text: "Working" };
  }
  const queue = snapshot?.queue ?? [];
  if (queue.length > 0) {
    const done = queue.filter((item) => item.status === "done").length;
    return { tool: null, text: `${done} of ${queue.length} marks done` };
  }
  if (fromAction) return fromAction;
  return {
    tool: null,
    text:
      agent.state === "listening"
        ? "Listening for your next Send"
        : "Nothing yet",
  };
}

/**
 * Bottom-left island: the agent's latest tool calls as stations on an inked line (click one to jump
 * to its shapes), then one row with the sent marks as pins and the thinking toggle, and the mark in
 * progress. Older steps, the notes and the island itself collapse. While the agent works with its
 * bubble out of sight, the island shows the latest thinking note in the bubble's place.
 */
export function ActivityIsland() {
  const editor = useEditor();
  const snapshot = useValue("sidecanvas activity", getActivity, []);
  const agent = useValue(
    "sidecanvas agent state",
    () => getAgentState(editor),
    [editor],
  );
  const [open, setOpen] = useStoredOpen("sidecanvas:activity-open");
  const [showEarlier, setShowEarlier] = useState(false);
  const islandRef = useRef<HTMLElement>(null);
  usePassThroughWheelEvents(islandRef);
  const startedAt = snapshot?.startedAt ?? null;
  const now = useNow(startedAt !== null);
  const bubbleShown = useValue("sidecanvas bubble shown", isBubbleOnScreen, []);
  const received = useValue(
    "sidecanvas send received",
    () => receivedLine(getActivity()),
    [],
  );
  const latestThought =
    agent.state === "working" && !bubbleShown
      ? (snapshot?.thinking.at(-1)?.text ?? null)
      : null;

  const elapsed = startedAt === null ? null : formatElapsed(startedAt, now);
  const batch = snapshot?.batch ?? null;
  const summary = open ? null : collapsedSummary(snapshot, agent, received);
  const hidden = firstRecentIndex(
    snapshot?.actions ?? [],
    agent.state === "working",
  );

  return (
    <Collapsible open={open} onOpenChange={setOpen} asChild>
      <section
        ref={islandRef}
        className='sc-ui sc-island sc-island--sketched pointer-events-auto relative flex min-h-0 w-[300px] max-w-[calc(100vw-16px)] flex-col font-sans text-[13px] text-foreground'
        aria-label='Agent activity'
        data-testid='activity'>
        <IslandOutline seedKey='island:activity' />
        <div className='flex items-center gap-2 py-1.5 pr-2 pl-3.5'>
          <h2 className='font-semibold'>Activity</h2>
          {elapsed && (
            <span className='text-xs text-muted-foreground tabular-nums'>
              <span className='sr-only'>Working for </span>
              {elapsed}
            </span>
          )}
          {batch !== null && (
            <span className='rounded-full bg-muted px-1.5 py-px text-[11px] font-medium text-muted-foreground tabular-nums'>
              Batch {batch}
            </span>
          )}
          <div className='ml-auto flex items-center gap-1'>
            {open && hidden > 0 && (
              <button
                type='button'
                className='inline-flex cursor-pointer items-center gap-1 rounded-sm px-1 text-xs text-muted-foreground outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/60'
                aria-expanded={showEarlier}
                aria-label={
                  showEarlier
                    ? "Hide earlier steps"
                    : `Show ${plural(hidden, "earlier step")}`
                }
                onClick={() => setShowEarlier((shown) => !shown)}>
                <ChevronDown
                  className={cn("size-3.5", !showEarlier && "rotate-180")}
                  aria-hidden='true'
                />
                {showEarlier ? "Hide earlier" : `${hidden} earlier`}
              </button>
            )}
            <FollowToggle />
            <CollapsibleTrigger asChild>
              <Button
                variant='ghost'
                size='icon-xs'
                aria-label={open ? "Collapse activity" : "Expand activity"}>
                <ChevronDown
                  className={cn(!open && "rotate-180")}
                  aria-hidden='true'
                />
              </Button>
            </CollapsibleTrigger>
          </div>
        </div>
        {summary && (
          <div className='-mt-1 flex flex-col gap-1 px-3.5 pb-2.5'>
            <p className='flex min-w-0 items-baseline gap-1.5 text-xs text-muted-foreground'>
              {summary.tool && (
                <code className='shrink-0 font-mono text-agent-ink'>
                  {summary.tool}
                </code>
              )}
              <span className='truncate'>{summary.text}</span>
            </p>
            {latestThought && <LatestThought text={latestThought} />}
          </div>
        )}
        <CollapsibleContent className='sc-scroll flex min-h-0 flex-col gap-2 pb-2.5'>
          <Timeline
            editor={editor}
            snapshot={snapshot}
            agent={agent}
            hidden={hidden}
            showEarlier={showEarlier}
          />
          <MarksAndThinking
            editor={editor}
            queue={snapshot?.queue ?? []}
            notes={snapshot?.thinking ?? []}
            latestThought={latestThought}
          />
        </CollapsibleContent>
      </section>
    </Collapsible>
  );
}

/** Pans the board to whatever the agent works on, until the human moves the camera. */
function FollowToggle() {
  const following = useValue("sidecanvas following", getFollowing, []);
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          variant='ghost'
          size='icon-xs'
          className='sc-follow-toggle'
          aria-label='Follow the agent'
          aria-pressed={following}
          data-testid='follow-agent'
          onClick={() => setFollowing(!following)}>
          <ScanEye aria-hidden='true' />
        </Button>
      </TooltipTrigger>
      <TooltipContent side='top'>
        {following
          ? "Following the agent. Pan or zoom to stop."
          : "Follow the agent: the board pans to whatever it works on"}
      </TooltipContent>
    </Tooltip>
  );
}

function LatestThought({ text }: { text: string }) {
  return (
    <p
      className='line-clamp-2 font-hand text-[13px] leading-normal text-thinking'
      title={text}>
      {text}
    </p>
  );
}

/** Where the default view starts: the last few actions, all from the newest batch. */
function firstRecentIndex(
  actions: readonly ActivityAction[],
  working: boolean,
): number {
  const newestBatch = actions.at(-1)?.batch;
  let first = Math.max(
    0,
    actions.length - (VISIBLE_STATIONS - (working ? 1 : 0)),
  );
  while (first < actions.length && actions[first]?.batch !== newestBatch)
    first++;
  return first;
}

/** The stations; the first `hidden` actions stay folded unless `showEarlier`. */
function Timeline({
  editor,
  snapshot,
  agent,
  hidden,
  showEarlier,
}: {
  editor: Editor;
  snapshot: AgentActivity | null;
  agent: LiveAgentState;
  hidden: number;
  showEarlier: boolean;
}) {
  const actions = snapshot?.actions ?? [];
  const working = agent.state === "working";
  const viewportRef = useRef<HTMLDivElement>(null);
  const reachable = useValue(
    "sidecanvas timeline targets",
    () =>
      new Set(
        actions.filter(
          (action) => existingShapeIds(editor, action.shapeIds).length > 0,
        ),
      ),
    [editor, actions],
  );
  const shown = showEarlier ? actions : actions.slice(hidden);
  // The header's badge already names the batch; group labels only help once several are listed.
  const spansBatches = new Set(shown.map((action) => action.batch)).size > 1;
  const lastId = actions.at(-1)?.id;

  useEffect(() => {
    const viewport = viewportRef.current;
    if (showEarlier && lastId !== undefined && viewport)
      viewport.scrollTop = viewport.scrollHeight;
  }, [showEarlier, lastId]);

  if (actions.length === 0 && !working) {
    return (
      <p className='px-3.5 text-xs leading-relaxed text-muted-foreground'>
        Each step the agent takes lands here. Click one to jump to what it
        touched.
      </p>
    );
  }

  return (
    <div
      ref={viewportRef}
      className={cn(
        "min-h-0",
        showEarlier && "sc-scroll max-h-[min(12rem,30vh)]",
      )}>
      <ol className='sc-timeline mx-3.5' aria-label='Agent steps'>
        {shown.map((action, index) => (
          <Station
            key={action.id}
            action={action}
            batchLabel={
              spansBatches &&
              action.batch !== null &&
              action.batch !== shown[index - 1]?.batch
                ? `Batch ${action.batch}`
                : null
            }
            onJump={
              reachable.has(action)
                ? () => zoomToShapes(editor, action.shapeIds)
                : null
            }
          />
        ))}
        {working && (
          <li className='sc-station' data-state='current'>
            <span className='sc-station__row'>
              <span className='sc-station__dot' aria-hidden='true' />
              <span className='line-clamp-2 min-w-0 text-muted-foreground'>
                {agent.step ?? "Working…"}
              </span>
            </span>
          </li>
        )}
      </ol>
    </div>
  );
}

function Station({
  action,
  batchLabel,
  onJump,
}: {
  action: ActivityAction;
  batchLabel: string | null;
  onJump: (() => void) | null;
}) {
  const time = new Date(action.at).toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
  });
  const content = (
    <>
      <span className='sc-station__dot' aria-hidden='true' />
      <span className='line-clamp-2 min-w-0 text-foreground/80'>
        <code className='mr-1.5 font-mono text-xs text-agent-ink'>
          {action.tool}
        </code>
        {action.summary}
      </span>
    </>
  );
  const described = `${action.tool} ${action.summary}, ${time}`;
  return (
    <li className='sc-station' data-state='done'>
      {batchLabel && <span className='sc-station__batch'>{batchLabel}</span>}
      {onJump ? (
        <button
          type='button'
          className='sc-station__row sc-station__row--button'
          title={`${described}. Show it on the board.`}
          onClick={onJump}>
          {content}
        </button>
      ) : (
        <span className='sc-station__row' title={described}>
          {content}
        </span>
      )}
    </li>
  );
}

/** A sent mark in the queue: its ring draws in on Send, and its tick is written when it is done. */
function QueuePin({
  item,
  onFocus,
  ...props
}: {
  item: QueueItem;
} & ComponentProps<"button">) {
  const pinDrawing = useValue(
    "sidecanvas pin drawing",
    () => getPinDrawing(item.markId),
    [item],
  );
  const tickDrawing = useValue(
    "sidecanvas tick drawing",
    () => getTickDrawing(item.markId),
    [item],
  );
  const fresh = useValue(
    "sidecanvas pin fresh",
    () => isStatusFresh(item.markId),
    [item],
  );
  const onSeen = () => markStatusSeen(item.markId);
  return (
    <button
      {...props}
      type='button'
      className='sc-queue-pin'
      data-status={item.status}
      data-fresh={fresh}
      aria-label={`Mark ${item.order}, ${item.status}: ${item.summary}`}
      onPointerEnter={onSeen}
      onFocus={(event) => {
        onSeen();
        onFocus?.(event);
      }}>
      {item.status === "done" ? (
        <HandTick drawing={tickDrawing} className='size-3.5' />
      ) : (
        <>
          <HandRing seedKey={item.markId} drawing={pinDrawing} />
          {item.order}
        </>
      )}
    </button>
  );
}

/**
 * One row with the sent marks as numbered pins (click one to jump to it) and the thinking toggle,
 * then the mark in progress, spelled out.
 */
function MarksAndThinking({
  editor,
  queue,
  notes,
  latestThought,
}: {
  editor: Editor;
  queue: QueueItem[];
  notes: AgentActivity["thinking"];
  latestThought: string | null;
}) {
  const headingId = useId();
  const [thinkingOpen, setThinkingOpen] = useState(false);
  const done = queue.filter((item) => item.status === "done").length;
  const current =
    queue.find((item) => item.status === "working") ??
    queue.find((item) => item.status === "queued");

  return (
    <Collapsible
      open={thinkingOpen}
      onOpenChange={setThinkingOpen}
      className='flex min-h-0 flex-col gap-2'>
      <div className='flex min-w-0 items-center gap-2 px-3.5'>
        <section
          aria-labelledby={headingId}
          className='flex min-w-0 flex-1 items-center gap-2'>
          <h3 id={headingId} className='shrink-0 font-semibold'>
            Marks
          </h3>
          {queue.length === 0 ? (
            <span className='truncate text-xs text-muted-foreground'>
              none sent yet
            </span>
          ) : (
            <>
              <ol className='sc-scroll-x flex min-w-0 items-center gap-1 p-0.5'>
                {queue.map((item) => (
                  <li key={item.markId} className='shrink-0'>
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <QueuePin
                          item={item}
                          onClick={() => zoomToShapes(editor, [item.markId])}
                        />
                      </TooltipTrigger>
                      <TooltipContent
                        side='top'
                        className='flex flex-col gap-0.5'>
                        <span>{item.summary}</span>
                        <span className='opacity-70'>{item.status}</span>
                      </TooltipContent>
                    </Tooltip>
                  </li>
                ))}
              </ol>
              <span className='shrink-0 text-xs text-muted-foreground tabular-nums'>
                {done}/{queue.length} done
              </span>
            </>
          )}
        </section>
        {notes.length > 0 && (
          <CollapsibleTrigger asChild>
            <button
              type='button'
              className='ml-auto flex shrink-0 cursor-pointer items-center gap-1 rounded-sm px-1 text-xs text-muted-foreground outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/60'>
              <span className='font-semibold text-foreground'>Thinking</span>
              <span className='tabular-nums'>{notes.length}</span>
              <ChevronDown
                className={cn("size-3.5", thinkingOpen && "rotate-180")}
                aria-hidden='true'
              />
            </button>
          </CollapsibleTrigger>
        )}
      </div>
      {current && (
        <p
          className='-mt-1 flex min-w-0 items-baseline gap-1.5 px-3.5 text-xs text-muted-foreground'
          title={`Mark ${current.order}, ${current.status}: ${current.summary}`}>
          <span className='shrink-0 font-medium text-agent-ink tabular-nums'>
            {current.status === "working" ? "Now" : "Next"} {current.order}
          </span>
          <span className='truncate'>{current.summary}</span>
        </p>
      )}
      {latestThought && !thinkingOpen && (
        <div className='px-3.5'>
          <LatestThought text={latestThought} />
        </div>
      )}
      <CollapsibleContent>
        <div className='sc-scroll max-h-[min(10rem,20vh)]'>
          <ol className='flex flex-col gap-2 px-3.5'>
            {notes.toReversed().map((note) => (
              <li
                key={`${note.at}-${note.text}`}
                className='font-hand text-[13px] leading-normal text-thinking'>
                {note.text}
              </li>
            ))}
          </ol>
        </div>
      </CollapsibleContent>
    </Collapsible>
  );
}
