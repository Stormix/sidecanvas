import type { TLRecord, TLShape } from "@tldraw/tlschema";
import {
  type AgentStatusResponse,
  type MarksResponse,
  type ParsedBody,
  type ParsedQuery,
  type ResolveResponse,
  type SendResponse,
  WAIT_TIMEOUT_HINT,
  type WaitResponse,
} from "@sidecanvas/shared/api";
import {
  LISTENING_GRACE_MS,
  SEND_SYNC_GRACE_MS,
} from "@sidecanvas/shared/constants";
import {
  type AgentStatus,
  type BatchRecord,
  draftFingerprint,
  isMarkKind,
  openMark,
  readShapeMeta,
  resolvedMark,
  type SidecanvasDocMeta,
  withMark,
} from "@sidecanvas/shared/marks";
import { type Activity, batchesSummary } from "./activity";
import type { Board } from "./board";
import type { BoardIndex } from "./board-index";
import { HttpError, notFoundIds } from "./errors";
import {
  batchHasOpenMarks,
  buildBatchView,
  compareOrder,
  orderKey,
  roundBounds,
} from "./views";

/** Fires the end-of-grace recheck safely after the grace window, whatever the timer jitter. */
const GRACE_TIMER_SLACK_MS = 50;

type Waiter = {
  /** Deliver the first kept batch above this number. */
  cursor: number;
  /** Started without a cursor, so its delivery advances `delivered`. */
  resumes: boolean;
  finish: (response: WaitResponse) => void;
};

/** The agent-chosen part of the status; `listening` is derived from open waits on top of it. */
type BaseStatus = {
  state: "working" | "idle";
  text: string | null;
  seq: number;
};

/**
 * The state a status body implies when it names none: working when it sets a step or focus or adds
 * thinking, idle when it only clears the step, otherwise unchanged.
 */
function impliedState(
  body: ParsedBody<"agentStatus">,
  text: string | null | undefined,
): BaseStatus["state"] | undefined {
  if (body.state) return body.state;
  if (
    (text !== undefined && text !== null) ||
    body.thinking !== undefined ||
    body.focus
  ) {
    return "working";
  }
  return text === null && body.focus === undefined ? "idle" : undefined;
}

function isDraftMark(shape: TLShape): boolean {
  const meta = readShapeMeta(shape.meta);
  return (
    meta.author === "human" &&
    meta.mark?.status === "draft" &&
    isMarkKind(shape.type)
  );
}

/** Send, wait, read and resolve: the batch log and everything that moves its cursors. */
export class MarkQueue {
  private readonly waiters = new Set<Waiter>();
  private base: BaseStatus = { state: "idle", text: null, seq: 0 };
  /** Orders status events; a wait that starts after the agent said "working" supersedes it. */
  private seq = 0;
  private lastWaitStartSeq = 0;
  private lastWaitEndedAt = Number.NEGATIVE_INFINITY;
  private graceTimer: NodeJS.Timeout | null = null;
  private closed = false;

  constructor(
    private readonly board: Board,
    private readonly activity: Activity,
  ) {}

  get waiterCount(): number {
    return this.waiters.size + this.watcherCount;
  }

  async send(
    body: ParsedBody<"send">,
    untrusted = false,
    checkAccess?: () => void,
  ): Promise<SendResponse> {
    await this.awaitSynced(body);
    checkAccess?.();
    const index = this.board.index();
    const meta = this.board.docMeta;
    const drafts = [...index.shapes.values()]
      .filter(isDraftMark)
      .map((shape) => ({
        shape,
        key: orderKey({
          id: shape.id,
          bounds: roundBounds(index.pageBounds(shape)),
        }),
      }))
      .sort((a, b) => compareOrder(a.key, b.key))
      .map(({ shape }) => shape);
    if (drafts.length === 0 && meta.pendingRemoved.length === 0) {
      return { batch: null, marks: [], removed: 0, cursor: meta.cursor };
    }
    const batch = meta.cursor + 1;
    const record: BatchRecord = {
      batch,
      sentAt: new Date().toISOString(),
      marks: drafts.map((shape) => shape.id),
      removed: meta.pendingRemoved,
    };
    if (untrusted) record.untrusted = true;
    const puts: TLRecord[] = [];
    for (const shape of drafts)
      puts.push({ ...shape, meta: withMark(shape.meta, openMark(batch)) });
    this.board.commit({
      puts,
      docMeta: {
        ...meta,
        cursor: batch,
        pendingRemoved: [],
        batches: [...meta.batches, record],
      },
    });
    this.wakeWaiters();
    return {
      batch,
      marks: record.marks,
      removed: record.removed.length,
      cursor: batch,
    };
  }

  marks(query: ParsedQuery<"marks">): MarksResponse {
    const index = this.board.index();
    const meta = this.board.docMeta;
    if (query.batch !== undefined) {
      const wanted = query.batch;
      const record = meta.batches.find((b) => b.batch === wanted);
      if (!record)
        throw new HttpError(
          "not_found",
          `batch ${wanted} does not exist or was pruned`,
        );
      this.setDelivered(Math.max(meta.delivered, wanted));
      return this.handOutRead(index, {
        cursor: meta.cursor,
        batches: [buildBatchView(index, record, { onlyOpen: false })],
      });
    }
    const records = meta.batches.filter(
      (b) => b.batch > meta.delivered || batchHasOpenMarks(index, b),
    );
    this.setDelivered(meta.cursor);
    return this.handOutRead(index, {
      cursor: meta.cursor,
      batches: records.map((record) =>
        buildBatchView(index, record, { onlyOpen: true }),
      ),
    });
  }

  /** Both transports share delivery, cursor handling and cancellation. */
  wait(
    query: ParsedQuery<"wait">,
    finish: (value: WaitResponse) => void,
  ): () => void {
    const meta = this.board.docMeta;
    const resumes = query.cursor === undefined;
    const cursor = Math.min(query.cursor ?? meta.delivered, meta.cursor);
    this.lastWaitStartSeq = ++this.seq;

    const ready = this.nextBatchAfter(cursor);
    if (ready) {
      this.lastWaitEndedAt = Date.now();
      this.scheduleGraceEnd();
      finish(this.deliver(ready, resumes));
      return () => {};
    }

    let done = false;
    const timeout = setTimeout(
      () =>
        waiter.finish({ status: "timeout", cursor, hint: WAIT_TIMEOUT_HINT }),
      query.timeout_s * 1000,
    );
    const cleanup = () => {
      if (done) return;
      done = true;
      clearTimeout(timeout);
      this.waiters.delete(waiter);
      this.lastWaitEndedAt = Date.now();
      this.scheduleGraceEnd();
      this.publishStatus();
    };
    const waiter: Waiter = {
      cursor,
      resumes,
      finish: (response) => {
        if (done) return;
        cleanup();
        finish(response);
      },
    };
    this.waiters.add(waiter);
    this.publishStatus();
    return cleanup;
  }

  resolve(body: ParsedBody<"resolve">): ResolveResponse {
    const index = this.board.index();
    const resolved: string[] = [];
    const skipped: ResolveResponse["skipped"] = [];
    const puts: TLRecord[] = [];
    for (const id of new Set(body.ids)) {
      const shape = index.shapeById(id);
      if (!shape) {
        skipped.push({ id, reason: "not_found" });
        continue;
      }
      const meta = readShapeMeta(shape.meta);
      if (meta.author !== "human" || !meta.mark) {
        skipped.push({ id, reason: "not_a_mark" });
        continue;
      }
      if (meta.mark.status === "draft") {
        skipped.push({ id, reason: "draft" });
        continue;
      }
      puts.push({
        ...shape,
        meta: withMark(
          shape.meta,
          resolvedMark(meta.mark, body.resolution, "agent"),
        ),
      });
      resolved.push(id);
    }
    this.board.commit({ puts });
    return { resolved, skipped };
  }

  setAgentStatus(body: ParsedBody<"agentStatus">): AgentStatusResponse {
    if (body.focus && !this.board.index().shapeById(body.focus))
      throw notFoundIds([body.focus]);
    const text =
      body.text === undefined ? undefined : body.text?.trim() || null;
    const state = impliedState(body, text);
    const nextText = text === undefined ? this.base.text : text;
    this.base = state
      ? { state, text: nextText, seq: ++this.seq }
      : { ...this.base, text: nextText };
    if (this.base.state === "idle") this.activity.setFocus(null);
    else if (body.focus !== undefined) this.activity.setFocus(body.focus);
    if (body.thinking !== undefined) this.activity.think(body.thinking);
    this.publishStatus();
    return { agent: this.agentStatus() };
  }

  agentStatus(): AgentStatus {
    return this.board.docMeta.agent;
  }

  /** Ends every open wait with a timeout, so clients re-poll and rediscover the server. */
  close(): void {
    this.closed = true;
    if (this.graceTimer) clearTimeout(this.graceTimer);
    const cursor = this.board.docMeta.cursor;
    for (const waiter of this.waiters) {
      waiter.finish({
        status: "timeout",
        cursor: Math.min(waiter.cursor, cursor),
        hint: WAIT_TIMEOUT_HINT,
      });
    }
  }

  /** The HTTP request can arrive before the last WebSocket update for an existing note. */
  private async awaitSynced(body: ParsedBody<"send">): Promise<void> {
    const { draftIds, draftFingerprint: expected } = body;
    if (draftIds.length === 0) return;
    const ready = () => {
      const index = this.board.index();
      const shapes = draftIds.map((id) => index.shapeById(id));
      return shapes.every(Boolean) && draftFingerprint(shapes) === expected;
    };
    if (ready()) return;
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        unsubscribe();
        reject(
          new HttpError(
            "sync_conflict",
            "The board is still syncing or a draft changed. Check your marks and send again.",
          ),
        );
      }, SEND_SYNC_GRACE_MS);
      const unsubscribe = this.board.onClientChange(() => {
        if (!ready()) return;
        clearTimeout(timer);
        unsubscribe();
        resolve();
      });
    });
  }

  /** Replay one retained batch to a watching socket without consuming other watchers' cursors. */
  nextForWatch(cursor: number): WaitResponse | undefined {
    const record = this.nextBatchAfter(cursor);
    return record && this.deliver(record, false);
  }

  setWatchers(count: number): void {
    if (count > this.watcherCount) this.lastWaitStartSeq = ++this.seq;
    this.watcherCount = count;
    this.publishStatus();
  }
  private watcherCount = 0;

  private nextBatchAfter(cursor: number): BatchRecord | undefined {
    return this.board.docMeta.batches.find((b) => b.batch > cursor);
  }

  private deliver(record: BatchRecord, resumes: boolean): WaitResponse {
    const index = this.board.index();
    const meta = this.board.docMeta;
    const pending = meta.batches.filter((b) => b.batch > record.batch).length;
    this.base = { state: "working", text: null, seq: ++this.seq };
    const docMeta: SidecanvasDocMeta = resumes
      ? { ...meta, delivered: Math.max(meta.delivered, record.batch) }
      : meta;
    this.publishStatus(docMeta);
    const batch = buildBatchView(index, record, { onlyOpen: false });
    const markIds = batch.marks.map((mark) => mark.id);
    this.activity.record(
      "wait_for_marks",
      {
        summary: batchesSummary([batch]),
        shapeIds: markIds,
        marks: markIds,
        handedOut: record.batch,
      },
      index,
    );
    return { status: "batch", cursor: record.batch, batch, pending };
  }

  private handOutRead(
    index: BoardIndex,
    response: MarksResponse,
  ): MarksResponse {
    const markIds = response.batches.flatMap((b) =>
      b.marks.map((mark) => mark.id),
    );
    this.activity.record(
      "read_marks",
      {
        summary: batchesSummary(response.batches),
        shapeIds: markIds,
        marks: markIds,
        handedOut: response.batches.at(-1)?.batch,
      },
      index,
    );
    return response;
  }

  /** Public for routes that open a batch themselves (an ask answer). */
  wakeWaiters(): void {
    for (const waiter of this.waiters) {
      const record = this.nextBatchAfter(waiter.cursor);
      if (record) waiter.finish(this.deliver(record, waiter.resumes));
    }
  }

  private setDelivered(delivered: number): void {
    const meta = this.board.docMeta;
    if (meta.delivered !== delivered)
      this.board.commit({ docMeta: { ...meta, delivered } });
  }

  private effectiveStatus(): Pick<AgentStatus, "state" | "text"> {
    if (
      this.base.state === "working" &&
      this.base.seq > this.lastWaitStartSeq
    ) {
      return { state: "working", text: this.base.text };
    }
    if (
      this.waiterCount > 0 ||
      Date.now() - this.lastWaitEndedAt < LISTENING_GRACE_MS
    ) {
      return { state: "listening", text: null };
    }
    return {
      state: "idle",
      text: this.base.state === "idle" ? this.base.text : null,
    };
  }

  /** Mirrors the effective status into the document meta (so the tab's header follows) when it changed. */
  private publishStatus(meta: SidecanvasDocMeta = this.board.docMeta): void {
    if (this.closed) return;
    const next = this.effectiveStatus();
    const current = meta.agent;
    const changed = current.state !== next.state || current.text !== next.text;
    if (!changed && meta === this.board.docMeta) return;
    const agent = changed
      ? { ...next, updatedAt: new Date().toISOString() }
      : current;
    this.board.commit({ docMeta: { ...meta, agent } });
  }

  private scheduleGraceEnd(): void {
    if (this.graceTimer) clearTimeout(this.graceTimer);
    this.graceTimer = setTimeout(() => {
      this.graceTimer = null;
      this.publishStatus();
    }, LISTENING_GRACE_MS + GRACE_TIMER_SLACK_MS);
    this.graceTimer.unref?.();
  }
}
