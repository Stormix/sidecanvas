import { atom, type Editor, react } from "tldraw";
import type { AgentActivity } from "@sidecanvas/shared/api";
import { readShapeMeta } from "@sidecanvas/shared/marks";
import { plural } from "@sidecanvas/shared/text";
import { getActivity, isBatchDone } from "./activity";

/** Pins and ticks drawn in one burst start this far apart. */
const DRAW_STAGGER_MS = 40;
const MAX_STAGGERED = 8;
/** Changes this close together count as one burst. */
export const BURST_WINDOW_MS = 50;
/** Longer than the slowest stroke plus its delay; after that a remount (pan, zoom) shows it drawn. */
export const DRAWING_MS = 800;
/** How long "All N done" stays in the bubble before the cursor settles. */
const DONE_MOMENT_MS = 2000;
const NOTICE_MS = 2200;

export type Drawing = { delay: number };

/** The delay of the `order`th stroke drawn in one burst. */
export function staggerDelay(order: number): number {
  return Math.min(order, MAX_STAGGERED - 1) * DRAW_STAGGER_MS;
}
type DrawingMap = ReadonlyMap<string, Drawing>;

const pinsDrawing = atom<DrawingMap>("sidecanvas pins drawing", new Map());
const ticksDrawing = atom<DrawingMap>("sidecanvas ticks drawing", new Map());
const freshStatus = atom<ReadonlySet<string>>(
  "sidecanvas fresh status",
  new Set(),
);

/** Marks whose queue pin is drawing itself in right now, with their stagger delay. */
export function getPinDrawing(markId: string): Drawing | undefined {
  return pinsDrawing.get().get(markId);
}

/** Marks whose check is being ticked off right now, with their stagger delay. */
export function getTickDrawing(markId: string): Drawing | undefined {
  return ticksDrawing.get().get(markId);
}

/** True when the mark's queue status moved on since the human last hovered or focused its pin. */
export function isStatusFresh(markId: string): boolean {
  return freshStatus.get().has(markId);
}

export function markStatusSeen(markId: string): void {
  if (!freshStatus.get().has(markId)) return;
  freshStatus.update((marks) => {
    const next = new Set(marks);
    next.delete(markId);
    return next;
  });
}

/**
 * Pins draw in when a mark goes from draft to open (a Send from any tab), ticks when it becomes
 * resolved. Marks changed in one burst stagger, so a batch reads as written one after another.
 * Also watches the activity for status changes in the queue and the moment a batch is finished.
 */
export function registerMoments(editor: Editor): () => void {
  const bursts = new Map<
    typeof pinsDrawing,
    { start: number; count: number }
  >();
  const timers = new Set<ReturnType<typeof setTimeout>>();

  const draw = (target: typeof pinsDrawing, id: string) => {
    const now = performance.now();
    const burst = bursts.get(target);
    const current =
      burst && now - burst.start <= BURST_WINDOW_MS
        ? burst
        : { start: now, count: 0 };
    const delay = staggerDelay(current.count);
    bursts.set(target, { start: current.start, count: current.count + 1 });
    target.update((map) => new Map(map).set(id, { delay }));
    const timer = setTimeout(() => {
      timers.delete(timer);
      target.update((map) => {
        const next = new Map(map);
        next.delete(id);
        return next;
      });
    }, delay + DRAWING_MS);
    timers.add(timer);
  };

  const stop = editor.sideEffects.registerAfterChangeHandler(
    "shape",
    (prev, next) => {
      const before = readShapeMeta(prev.meta).mark?.status;
      const after = readShapeMeta(next.meta);
      if (
        after.author !== "human" ||
        !after.mark ||
        before === after.mark.status
      )
        return;
      if (before === "draft" && after.mark.status === "open")
        draw(pinsDrawing, next.id);
      if (after.mark.status === "resolved") draw(ticksDrawing, next.id);
    },
  );

  let previous = getActivity();
  const stopDone = react("sidecanvas batch done", () => {
    const next = getActivity();
    if (next !== null && next !== previous) {
      trackStatusChanges(previous, next);
      trackBatchDone(previous, next);
    }
    previous = next;
  });

  return () => {
    stop();
    stopDone();
    for (const timer of timers) clearTimeout(timer);
    pinsDrawing.set(new Map());
    ticksDrawing.set(new Map());
    freshStatus.set(new Set());
  };
}

/** Marks stay fresh until seen, or until they leave the queue. Marks new to the queue start seen. */
function trackStatusChanges(
  previous: AgentActivity | null,
  next: AgentActivity,
): void {
  const before = new Map(
    previous?.queue.map((item) => [item.markId, item.status]),
  );
  const fresh = freshStatus.get();
  freshStatus.set(
    new Set(
      next.queue
        .filter((item) => {
          const status = before.get(item.markId);
          return (
            fresh.has(item.markId) ||
            (status !== undefined && status !== item.status)
          );
        })
        .map((item) => item.markId),
    ),
  );
}

/** The last Send from this tab that made a batch. */
export type SentBatch = { batch: number; marks: number; at: number };

const lastSend = atom<SentBatch | null>("sidecanvas last send", null);

export function noteBatch(batch: number, markCount: number): void {
  lastSend.set({ batch, marks: markCount, at: Date.now() });
}

export function getLastSend(): SentBatch | null {
  return lastSend.get();
}

const READ_TOOLS: ReadonlySet<string> = new Set([
  "wait_for_marks",
  "read_marks",
]);

/** True once the agent has taken this tab's last Send off the board. */
export function isSendReceived(
  sent: SentBatch,
  snapshot: AgentActivity | null,
): boolean {
  return (
    snapshot !== null && snapshot.batch !== null && snapshot.batch >= sent.batch
  );
}

/**
 * "Got it, N marks", from the moment the agent takes this tab's last Send until it names a step or
 * writes anything for that batch.
 */
export function receivedLine(snapshot: AgentActivity | null): string | null {
  const sent = lastSend.get();
  if (!sent || !snapshot || !isSendReceived(sent, snapshot)) return null;
  if (
    snapshot.state !== "working" ||
    snapshot.step !== null ||
    isBatchDone(snapshot)
  )
    return null;
  const wrote = snapshot.actions.some(
    (action) =>
      action.batch !== null &&
      action.batch >= sent.batch &&
      !READ_TOOLS.has(action.tool),
  );
  if (wrote) return null;
  return sent.marks > 0 ? `Got it, ${plural(sent.marks, "mark")}` : "Got it";
}

/** "All N done", for a couple of seconds after the agent finishes a batch while this tab watched. */
export type DoneMoment = { batch: number; count: number; focus: string | null };

const doneMoment = atom<DoneMoment | null>("sidecanvas done moment", null);
let doneTimer: ReturnType<typeof setTimeout> | undefined;

export function getDoneMoment(): DoneMoment | null {
  return doneMoment.get();
}

function trackBatchDone(
  previous: AgentActivity | null,
  next: AgentActivity,
): void {
  if (previous === null || next.batch === null || !isBatchDone(next)) return;
  const before = previous.queue.filter((item) => item.batch === next.batch);
  const finishedNow = before.some((item) => item.status !== "done");
  const agentAtWork = previous.state === "working" || next.state === "working";
  if (!finishedNow || !agentAtWork) return;
  const count = next.queue.filter((item) => item.batch === next.batch).length;
  doneMoment.set({
    batch: next.batch,
    count,
    focus: next.focus ?? previous.focus,
  });
  clearTimeout(doneTimer);
  doneTimer = setTimeout(() => doneMoment.set(null), DONE_MOMENT_MS);
}

/** A short handwritten line under the top island, such as "Stopped following the agent". */
type Notice = { id: number; text: string };

const notice = atom<Notice | null>("sidecanvas notice", null);
let noticeTimer: ReturnType<typeof setTimeout> | undefined;
let noticeId = 0;

export function getNotice(): Notice | null {
  return notice.get();
}

export function showNotice(text: string): void {
  notice.set({ id: ++noticeId, text });
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => notice.set(null), NOTICE_MS);
}
