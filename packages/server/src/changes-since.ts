import type { TLShape } from "@tldraw/tlschema";
import { isEqual } from "@tldraw/utils";
import {
  CHANGE_TEXT_LENGTH,
  type ChangesResponse,
  type ChangeView,
  MAX_CHANGE_ENTRIES,
  type ShapeChange,
} from "@sidecanvas/shared/changes-since";
import {
  getShapeText,
  itemKind,
  summarizeShape,
  truncateText,
} from "@sidecanvas/shared/describe";
import { readShapeMeta } from "@sidecanvas/shared/marks";
import type { Board } from "./board";
import type { BoardIndex } from "./board-index";

/** tldraw's TLSyncRoom runs every client push under this transaction id. */
const CLIENT_PUSH_TXN_ID = "TLSyncRoom.txn";

/** One shape the human changed: its state before the first change and after the last. */
type Entry = {
  seq: number;
  id: string;
  before: TLShape;
  after: TLShape | null;
};

const MOVE_FIELDS = ["x", "y", "rotation", "parentId"] as const;
const SIZE_PROPS = new Set(["w", "h", "scale", "scaleX", "scaleY"]);
const COLOR_PROPS = new Set(["color", "labelColor"]);
const STYLE_PROPS = new Set([
  "dash",
  "fill",
  "size",
  "font",
  "align",
  "verticalAlign",
  "textAlign",
]);
/** Props tabs rewrite on their own: label growth, font fitting, last editor. */
const AUTO_PROPS = new Set(["growY", "fontSizeAdjustment", "textLastEditedBy"]);
const ARROW_TERMINAL_PROPS = new Set(["start", "end"]);

/** A human shape that has been sent: changes to it are news to the agent. */
function isSentMark(shape: TLShape): boolean {
  const meta = readShapeMeta(shape.meta);
  return (
    meta.author === "human" &&
    meta.mark !== undefined &&
    meta.mark.status !== "draft"
  );
}

function isAgentShape(shape: TLShape): boolean {
  return readShapeMeta(shape.meta).author === "agent";
}

function isReportable(shape: TLShape): boolean {
  return isAgentShape(shape) || isSentMark(shape);
}

/** What changed between two versions of one shape, ignoring what tabs adjust by themselves. */
function classify(
  before: TLShape,
  after: TLShape | null,
  bound: boolean,
): ShapeChange[] {
  if (after === null) return ["deleted"];
  const found = new Set<ShapeChange>();
  const agent = isAgentShape(before);
  const arrowFollows = before.type === "arrow" && bound;
  if (
    agent &&
    !arrowFollows &&
    MOVE_FIELDS.some((field) => !isEqual(before[field], after[field]))
  )
    found.add("moved");
  if (before.opacity !== after.opacity) found.add("restyled");
  const prev = before.props as Record<string, unknown>;
  const next = after.props as Record<string, unknown>;
  for (const key of new Set([...Object.keys(prev), ...Object.keys(next)])) {
    if (isEqual(prev[key], next[key]) || AUTO_PROPS.has(key)) continue;
    // Tabs refit card heights and auto-sized text widths after rendering them.
    if (before.type === "agent-card" && key === "h") continue;
    if (before.type === "text" && key === "w" && next.autoSize === true)
      continue;
    if (ARROW_TERMINAL_PROPS.has(key) && before.type === "arrow") {
      if (!arrowFollows) found.add("moved");
    } else if (SIZE_PROPS.has(key)) found.add("resized");
    else if (COLOR_PROPS.has(key)) found.add("recolored");
    else if (STYLE_PROPS.has(key)) found.add("restyled");
    else found.add("edited");
  }
  if (before.type !== after.type) found.add("edited");
  if (!agent) {
    // A sent mark: only its content and the human resolving it are news.
    const human = new Set<ShapeChange>();
    if (found.size > 0 && [...found].some((c) => c !== "moved"))
      human.add("edited");
    const was = readShapeMeta(before.meta).mark;
    const now = readShapeMeta(after.meta).mark;
    if (
      was?.status !== "resolved" &&
      now?.status === "resolved" &&
      now.resolvedBy === "human"
    )
      human.add("resolved");
    return [...human];
  }
  return [...found];
}

function joinVerbs(verbs: readonly string[]): string {
  if (verbs.length <= 1) return verbs.join("");
  return `${verbs.slice(0, -1).join(", ")} and ${verbs.at(-1)}`;
}

function summaryFor(
  before: TLShape,
  after: TLShape | null,
  changes: readonly ShapeChange[],
): string {
  const owner = isAgentShape(before) ? "my" : "your";
  const what = summarizeShape(before, CHANGE_TEXT_LENGTH);
  let line = `you ${joinVerbs(changes)} ${owner} ${what}`;
  if (after && changes.includes("edited")) {
    const was = getShapeText(before);
    const now = getShapeText(after);
    if (now !== was)
      line += now
        ? ` (now "${truncateText(now, CHANGE_TEXT_LENGTH)}")`
        : " (now empty)";
  }
  return line;
}

/**
 * Records what the human changes after the fact: agent shapes they moved, resized, recolored,
 * edited or deleted, and their own sent marks they edited, resolved or deleted. It follows the
 * storage change feed: client pushes are recorded, the server's own commits only refresh the
 * shadow copy.
 *
 * Kept in memory, like the activity log. Cursors start at the start time in milliseconds, so a
 * cursor from before a restart (or a hosted room waking up) reads as truncated.
 */
export class ChangeTracker {
  private readonly shadow = new Map<string, TLShape>();
  private entries: Entry[] = [];
  /** The newest entry per shape. */
  private readonly latest = new Map<string, Entry>();
  private seq: number;
  /** The highest cursor handed out; entries newer than it can still absorb further changes. */
  private issued: number;
  /** Where "since the agent's last turn" starts. */
  private turn: number;
  /** Cursors below this may miss changes. */
  private keptFrom: number;
  private clock: number;

  constructor(private readonly board: Board) {
    const start = Date.now();
    this.seq = start;
    this.issued = start;
    this.turn = start;
    this.keptFrom = start;
    this.clock = board.storage.getClock();
    this.resync();
    board.storage.onChange(({ id }) => this.onStorageChange(id));
  }

  /** Changes after `cursor`, or since the last turn (which then moves to now). */
  since(cursor?: number): ChangesResponse {
    const from = cursor === undefined ? this.turn : Math.min(cursor, this.seq);
    const firsts = new Map<string, Entry>();
    const lasts = new Map<string, Entry>();
    for (const entry of this.entries) {
      if (entry.seq <= from) continue;
      if (!firsts.has(entry.id)) firsts.set(entry.id, entry);
      lasts.set(entry.id, entry);
    }
    const index = firsts.size > 0 ? this.board.index() : null;
    const changes: ChangeView[] = [];
    for (const [id, first] of firsts) {
      const after = lasts.get(id)?.after ?? null;
      const view = this.view(index, first.before, after);
      if (view) changes.push(view);
    }
    const now = this.seq;
    this.issued = now;
    if (cursor === undefined) this.turn = now;
    const response: ChangesResponse = { cursor: now, from, changes };
    if (from < this.keptFrom) response.truncated = true;
    return response;
  }

  private view(
    index: BoardIndex | null,
    before: TLShape,
    after: TLShape | null,
  ): ChangeView | null {
    const bound =
      before.type === "arrow" &&
      (index?.bindingsTouching(before.id).some((b) => b.fromId === before.id) ??
        false);
    const changes = classify(before, after, bound);
    if (changes.length === 0) return null;
    return {
      id: before.id,
      kind: itemKind(before),
      author: isAgentShape(before) ? "agent" : "human",
      changes,
      summary: summaryFor(before, after, changes),
    };
  }

  /** Applies the change feed since the last look. Only tab pushes are recorded. */
  private onStorageChange(txnId: string | undefined): void {
    const feed = this.board.storage.transaction((txn) => ({
      changes: txn.getChangesSince(this.clock),
      clock: txn.getClock(),
    })).result;
    this.clock = feed.clock;
    const changes = feed.changes;
    if (!changes) return;
    if (changes.wipeAll) {
      this.resync();
      return;
    }
    const fromTab = txnId === CLIENT_PUSH_TXN_ID;
    for (const value of Object.values(changes.diff.puts)) {
      const record = Array.isArray(value) ? value[1] : value;
      if (record.typeName !== "shape") continue;
      const previous = this.shadow.get(record.id);
      if (fromTab && previous && isReportable(previous))
        this.note(previous, record);
      this.shadow.set(record.id, record);
    }
    for (const id of changes.diff.deletes) {
      const previous = this.shadow.get(id);
      if (!previous) continue;
      if (fromTab && isReportable(previous)) this.note(previous, null);
      this.shadow.delete(id);
    }
  }

  private note(before: TLShape, after: TLShape | null): void {
    const open = this.latest.get(before.id);
    if (open && open.seq > this.issued) {
      open.after = after;
      return;
    }
    const entry: Entry = { seq: ++this.seq, id: before.id, before, after };
    this.entries.push(entry);
    this.latest.set(before.id, entry);
    while (this.entries.length > MAX_CHANGE_ENTRIES) {
      const dropped = this.entries.shift();
      if (!dropped) break;
      this.keptFrom = dropped.seq;
      if (this.latest.get(dropped.id) === dropped)
        this.latest.delete(dropped.id);
    }
  }

  private resync(): void {
    this.shadow.clear();
    for (const shape of this.board.index().shapes.values())
      this.shadow.set(shape.id, shape);
  }
}

const trackers = new WeakMap<Board, ChangeTracker>();

/** The board's change tracker. Call it once when the board is created so it sees every push. */
export function trackChanges(board: Board): ChangeTracker {
  let tracker = trackers.get(board);
  if (!tracker) {
    tracker = new ChangeTracker(board);
    trackers.set(board, tracker);
  }
  return tracker;
}
