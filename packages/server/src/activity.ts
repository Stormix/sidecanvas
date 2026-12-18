import type { TLShape } from "@tldraw/tlschema";
import type {
  ActivityAction,
  ActivityTabMessage,
  ActivityTool,
  AgentActivity,
  BatchView,
  QueueItem,
  ThinkingNote,
} from "@sidecanvas/shared/api";
import {
  ACTIVITY_PUSH_DELAY_MS,
  MAX_ACTIVITY_ACTIONS,
  MAX_THINKING_NOTES,
} from "@sidecanvas/shared/constants";
import { type AgentState, readShapeMeta } from "@sidecanvas/shared/marks";
import { plural } from "@sidecanvas/shared/text";
import type { Board } from "./board";
import type { BoardIndex } from "./board-index";
import { describeShape } from "./views";

/** What a route reports about one successful request; ids may be missing (an optional arrow). */
export type ActionDraft = {
  summary: string;
  shapeIds: readonly (string | null | undefined)[];
  /** Candidate mark ids; only those that were sent human marks before the request are kept. */
  marks: readonly (string | null | undefined)[];
  /** The batch this request handed to the agent. */
  handedOut?: number;
};

const READ_TOOLS: ReadonlySet<ActivityTool> = new Set([
  "wait_for_marks",
  "read_marks",
]);

type Live = Omit<AgentActivity, "rev">;

function presentIds(ids: readonly (string | null | undefined)[]): string[] {
  return [...new Set(ids.filter((id): id is string => typeof id === "string"))];
}

function isSentMark(shape: TLShape | undefined): boolean {
  if (!shape) return false;
  const meta = readShapeMeta(shape.meta);
  return (
    meta.author === "human" &&
    meta.mark !== undefined &&
    meta.mark.status !== "draft"
  );
}

/** `moved card "x"` for one shape, `moved 3 shapes` for several. Marks read as in the queue. */
export function shapesSummary(
  verb: string,
  ids: readonly string[],
  index: BoardIndex,
  noun = "shape",
): string {
  const only =
    ids.length === 1 && ids[0] !== undefined
      ? index.shapeById(ids[0])
      : undefined;
  return only
    ? `${verb} ${describeShape(index, only)}`
    : `${verb} ${plural(ids.length, noun)}`;
}

/** `2 marks in batch 5`, `3 marks and 1 removal in batches 4, 5`, or `no open marks`. */
export function batchesSummary(batches: readonly BatchView[]): string {
  if (batches.length === 0) return "no open marks";
  const numbers = batches.map((b) => b.batch).join(", ");
  const marks = batches.reduce((sum, b) => sum + b.marks.length, 0);
  const removed = batches.reduce((sum, b) => sum + b.removed.length, 0);
  const answers = batches.reduce((sum, b) => sum + (b.answers?.length ?? 0), 0);
  const what =
    marks === 0 && removed === 0 && answers > 0
      ? plural(answers, "answer")
      : removed > 0
        ? `${plural(marks, "mark")} and ${plural(removed, "removal")}`
        : plural(marks, "mark");
  return `${what} in ${batches.length === 1 ? "batch" : "batches"} ${numbers}`;
}

/**
 * The in-memory AgentActivity: thinking, actions, focus and the mark queue, with state and step
 * mirrored from the document meta. Every change bumps `rev` and schedules a push to the tabs.
 */
export class Activity {
  private focus: string | null = null;
  private batch: number | null = null;
  private startedAt: string | null = null;
  private seenAt: string | null = null;
  private thinking: ThinkingNote[] = [];
  private actions: ActivityAction[] = [];
  /** Open marks the agent has focused or written about. */
  private readonly working = new Set<string>();
  private lastActionId = 0;
  private lastState: AgentState;
  private lastKey: string;
  private refreshQueued = false;
  private pushTimer: NodeJS.Timeout | null = null;
  private closed = false;

  // Hosted rooms can wake with their old sockets still connected.
  constructor(
    private readonly board: Board,
    private rev = 0,
  ) {
    this.lastState = board.docMeta.agent.state;
    this.lastKey = JSON.stringify(this.live());
  }

  snapshot(): AgentActivity {
    this.refresh();
    return { rev: this.rev, ...this.live() };
  }

  /** Coalesces refreshes after board changes into one per tick. */
  scheduleRefresh(): void {
    if (this.refreshQueued || this.closed) return;
    this.refreshQueued = true;
    queueMicrotask(() => {
      this.refreshQueued = false;
      this.refresh();
    });
  }

  seen(): void {
    this.seenAt = new Date().toISOString();
    this.scheduleRefresh();
  }

  think(text: string): void {
    this.thinking = [
      ...this.thinking,
      { at: new Date().toISOString(), text },
    ].slice(-MAX_THINKING_NOTES);
    this.scheduleRefresh();
  }

  setFocus(id: string | null): void {
    this.focus = id;
    if (id !== null) this.working.add(id);
    this.scheduleRefresh();
  }

  /** Records one successful agent request. `before` is the board as the request found it. */
  record(tool: ActivityTool, draft: ActionDraft, before: BoardIndex): void {
    if (draft.handedOut !== undefined) this.handOut(draft.handedOut);
    const shapeIds = presentIds(draft.shapeIds);
    const markIds = presentIds(draft.marks).filter((id) =>
      isSentMark(before.shapeById(id)),
    );
    const newest = this.actions.at(-1);
    const repeatsDelivery =
      tool === "wait_for_marks" &&
      newest?.tool === tool &&
      newest.batch === this.batch &&
      newest.summary === draft.summary;
    if (!repeatsDelivery) {
      const action: ActivityAction = {
        id: String(++this.lastActionId),
        at: new Date().toISOString(),
        batch: this.batch,
        tool,
        summary: draft.summary,
        shapeIds,
        markIds,
      };
      this.actions = [...this.actions, action].slice(-MAX_ACTIVITY_ACTIONS);
    }
    if (!READ_TOOLS.has(tool)) {
      if (tool !== "resolve_marks")
        for (const id of markIds) this.working.add(id);
      const target = markIds[0] ?? shapeIds[0];
      if (tool !== "delete_shapes" && target !== undefined) this.focus = target;
    }
    this.scheduleRefresh();
  }

  /** Wraps a write: runs it, then records what it did. Failed requests throw before recording. */
  async track<T>(
    tool: ActivityTool,
    run: () => T | Promise<T>,
    describe: (result: T, before: BoardIndex, after: BoardIndex) => ActionDraft,
  ): Promise<T> {
    const before = this.board.index();
    const result = await run();
    this.record(tool, describe(result, before, this.board.index()), before);
    return result;
  }

  close(): void {
    this.closed = true;
    if (this.pushTimer) clearTimeout(this.pushTimer);
  }

  /** Keeps actions of the previous and the new batch when the agent receives a newer batch. */
  private handOut(batch: number): void {
    const previous = this.batch;
    if (previous !== null && batch <= previous) return;
    if (previous !== null) {
      this.actions = this.actions.filter(
        (a) => a.batch !== null && a.batch >= previous,
      );
    }
    this.batch = batch;
  }

  private refresh(): void {
    const state = this.board.docMeta.agent.state;
    if (state !== this.lastState) {
      if (state === "idle") this.focus = null;
      this.startedAt = state === "working" ? new Date().toISOString() : null;
      this.lastState = state;
    }
    const live = this.live();
    const key = JSON.stringify(live);
    if (key === this.lastKey) return;
    this.lastKey = key;
    this.rev++;
    this.schedulePush();
  }

  /** Builds everything but `rev`, dropping a focus whose shape is gone. */
  private live(): Live {
    const index = this.board.index();
    if (this.focus !== null && !index.shapeById(this.focus)) this.focus = null;
    const { agent } = this.board.docMeta;
    return {
      state: agent.state,
      step: agent.text,
      focus: this.focus,
      batch: this.batch,
      startedAt: this.startedAt,
      seenAt: this.seenAt,
      thinking: this.thinking,
      actions: this.actions,
      queue: this.queue(index),
    };
  }

  /**
   * Every kept batch with a mark not yet done, plus the newest batch. A mark counts in the batch
   * it was last sent in; drafts and deleted marks drop out.
   */
  private queue(index: BoardIndex): QueueItem[] {
    const batches = this.board.docMeta.batches;
    const newest = batches.at(-1)?.batch;
    const open = new Set<string>();
    const kept: Omit<QueueItem, "order">[] = [];
    for (const record of batches) {
      const entries: Omit<QueueItem, "order">[] = [];
      for (const id of record.marks) {
        const shape = index.shapeById(id);
        if (!shape) continue;
        const meta = readShapeMeta(shape.meta);
        const mark = meta.author === "human" ? meta.mark : undefined;
        if (!mark || mark.batch !== record.batch || mark.status === "draft")
          continue;
        if (mark.status === "open") open.add(id);
        const status =
          mark.status === "resolved"
            ? "done"
            : this.working.has(id)
              ? "working"
              : "queued";
        entries.push({
          markId: id,
          batch: record.batch,
          status,
          summary: describeShape(index, shape),
        });
      }
      if (record.batch === newest || entries.some((e) => e.status !== "done"))
        kept.push(...entries);
    }
    for (const id of this.working) if (!open.has(id)) this.working.delete(id);
    return kept.map(({ markId, batch, status, summary }, i) => ({
      markId,
      batch,
      status,
      summary,
      order: i + 1,
    }));
  }

  /** Pushes the snapshot as it stands ACTIVITY_PUSH_DELAY_MS after the first unpushed change. */
  private schedulePush(): void {
    if (this.closed || this.pushTimer) return;
    this.pushTimer = setTimeout(() => {
      this.pushTimer = null;
      const message: ActivityTabMessage = {
        type: "sidecanvas/activity",
        activity: this.snapshot(),
      };
      for (const sessionId of this.board.connectedSessionIds()) {
        this.board.room.sendCustomMessage(sessionId, message);
      }
    }, ACTIVITY_PUSH_DELAY_MS);
    this.pushTimer.unref?.();
  }
}
