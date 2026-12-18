import {
  InMemorySyncStorage,
  type RoomSnapshot,
  type SessionStateSnapshot,
  type SQLiteSyncStorage,
  TLSocketRoom,
  type TLSyncForwardDiff,
  type TLSyncLog,
} from "@tldraw/sync-core";
import {
  DocumentRecordType,
  PageRecordType,
  TLDOCUMENT_ID,
  type TLDocument,
  type TLRecord,
  type TLSchema,
  type TLShape,
} from "@tldraw/tlschema";
import { getIndexAbove, isEqual, type JsonObject } from "@tldraw/utils";
import { createSidecanvasSchema } from "@sidecanvas/shared/agent-card";
import {
  DEFAULT_PAGE_ID,
  DOC_META_KEY,
  MAX_BATCH_HISTORY,
} from "@sidecanvas/shared/constants";
import {
  getShapeText,
  itemKind,
  truncateText,
} from "@sidecanvas/shared/describe";
import {
  AUTHORS,
  initialDocMeta,
  initialHumanMeta,
  type RemovedItem,
  readDocMeta,
  readShapeMeta,
  type SidecanvasDocMeta,
  withDocMeta,
} from "@sidecanvas/shared/marks";
import { errorMessage } from "@sidecanvas/shared/text";
import { BoardIndex } from "./board-index";
import { trackChanges } from "./changes-since";
import { HttpError } from "./errors";

/** Every write the server makes carries this transaction id. */
const SERVER_TXN_ID = "sidecanvas.server";

export type BoardChange = {
  puts?: readonly TLRecord[];
  deletes?: readonly string[];
  /** Replaces the sidecanvas entry of the document meta in the same transaction. */
  docMeta?: SidecanvasDocMeta;
};

export type BoardOptions = {
  snapshot: RoomSnapshot | null;
  storage?: SQLiteSyncStorage<TLRecord>;
  hosted?: {
    isOwner: (sessionId: string) => boolean;
    onSessionSnapshot: (id: string, snapshot: SessionStateSnapshot) => void;
  };
  log: TLSyncLog;
  /** Called after every storage change, from any source. */
  onStorageChange: () => void;
};

const INITIAL_PAGE = PageRecordType.create({
  id: DEFAULT_PAGE_ID,
  name: "Page 1",
  index: getIndexAbove(null),
});

function initialSnapshot(schema: TLSchema): RoomSnapshot {
  return {
    documentClock: 0,
    documents: [
      {
        state: DocumentRecordType.create({ id: TLDOCUMENT_ID }),
        lastChangedClock: 0,
      },
      { state: INITIAL_PAGE, lastChangedClock: 0 },
    ],
    schema: schema.serialize(),
  };
}

function hasAuthor(meta: JsonObject): boolean {
  return AUTHORS.some((author) => meta.author === author);
}

/** What the agent learns about a shape the human deleted; null when the deletion is not news. */
function removedItemFor(shape: TLShape): RemovedItem | null {
  const meta = readShapeMeta(shape.meta);
  const reportable =
    meta.author === "agent" ||
    (meta.mark !== undefined && meta.mark.status !== "draft");
  if (!reportable) return null;
  const item: RemovedItem = {
    id: shape.id,
    kind: itemKind(shape),
    author: meta.author,
  };
  const text = truncateText(getShapeText(shape));
  if (text) item.text = text;
  return item;
}

/**
 * The room, its storage and the sidecanvas document meta. All server writes go through `commit`,
 * which validates every record first (the room stores server writes verbatim).
 */
export class Board {
  readonly schema: TLSchema = createSidecanvasSchema();
  readonly storage: InMemorySyncStorage<TLRecord> | SQLiteSyncStorage<TLRecord>;
  readonly room: TLSocketRoom<TLRecord, void>;
  private meta: SidecanvasDocMeta;
  /** Last known state of every shape, so a client delete can be described after the fact. */
  private readonly shadow = new Map<string, TLShape>();
  // tldraw authorizers may only approve or reject updates. Apply the server's
  // trust flag to an accepted collaborator change in the post-commit callback.
  private readonly collaboratorEdits = new Set<string>();
  private readonly connectedAt = new Map<string, number>();
  private readonly clientChangeListeners = new Set<() => void>();

  constructor(options: BoardOptions) {
    this.storage =
      options.storage ??
      new InMemorySyncStorage<TLRecord>({
        snapshot: options.snapshot ?? initialSnapshot(this.schema),
      });
    this.room = new TLSocketRoom<TLRecord, void>({
      schema: this.schema,
      storage: this.storage,
      log: options.log,
      clientTimeout: options.hosted ? Number.POSITIVE_INFINITY : undefined,
      onSessionSnapshot: options.hosted?.onSessionSnapshot,
      onSessionConnected: (_room, { sessionId }) => {
        this.connectedAt.set(sessionId, Date.now());
      },
      onSessionRemoved: (_room, { sessionId }) => {
        this.connectedAt.delete(sessionId);
      },
      onCommittedChanges: ({ diff }) => this.handleClientCommit(diff),
      authorizeRecord: {
        shape: (args) => {
          if (args.type === "delete") return args.prev;
          if (options.hosted) {
            const guest = !options.hosted.isOwner(args.session.sessionId);
            if (args.type === "create") {
              const meta = initialHumanMeta(args.next.type, args.next.meta);
              delete meta.untrusted;
              if (guest) meta.untrusted = true;
              return { ...args.next, meta };
            }
            if (
              args.prev.meta.author !== args.next.meta.author ||
              args.prev.meta.untrusted !== args.next.meta.untrusted
            )
              return null;
            if (
              !isEqual(args.prev.meta.mark, args.next.meta.mark) &&
              readShapeMeta(args.next.meta).mark?.status !== "draft"
            )
              return null;
            if (guest && args.prev.meta.untrusted !== true)
              this.collaboratorEdits.add(args.next.id);
          }
          if (args.type === "update" || hasAuthor(args.next.meta))
            return args.next;
          return {
            ...args.next,
            meta: initialHumanMeta(args.next.type, args.next.meta),
          };
        },
        document: (args) => {
          if (args.type === "delete") return null;
          if (args.type === "create") return args.next;
          const same = isEqual(
            args.prev.meta[DOC_META_KEY],
            args.next.meta[DOC_META_KEY],
          );
          return same ? args.next : null;
        },
      },
    });
    this.storage.onChange(() => options.onStorageChange());

    const index = this.index();
    for (const shape of index.shapes.values()) this.shadow.set(shape.id, shape);
    const loaded = index.document ? readDocMeta(index.document.meta) : null;
    const now = new Date();
    const idle = loaded?.agent.state === "idle" && loaded.agent.text === null;
    this.meta = loaded ?? initialDocMeta(now);
    if (loaded && !idle) {
      this.meta = {
        ...loaded,
        agent: { state: "idle", text: null, updatedAt: now.toISOString() },
      };
    }
    const puts: TLRecord[] = [];
    if (!index.document)
      puts.push(DocumentRecordType.create({ id: TLDOCUMENT_ID }));
    if (index.pages.length === 0) puts.push(INITIAL_PAGE);
    if (puts.length > 0 || !loaded || !idle)
      this.commit({ puts, docMeta: this.meta });
    trackChanges(this);
  }

  index(): BoardIndex {
    return new BoardIndex(
      this.storage.transaction((txn) => Array.from(txn.values())).result,
    );
  }

  get docMeta(): SidecanvasDocMeta {
    return this.meta;
  }

  /** Validates, then applies every change in one transaction. Throws invalid_record first if any put is rejected. */
  commit(change: BoardChange): void {
    const puts = change.puts ?? [];
    const validated = puts.map((record) => this.validate(record));
    if (change.docMeta) {
      const document = this.currentDocument(validated);
      validated.push(
        this.validate({
          ...document,
          meta: withDocMeta(document.meta, change.docMeta),
        }),
      );
    }
    const deletes = change.deletes ?? [];
    if (validated.length === 0 && deletes.length === 0) return;
    this.storage.transaction(
      (txn) => {
        for (const record of validated) txn.set(record.id, record);
        for (const id of deletes) txn.delete(id);
      },
      { id: SERVER_TXN_ID },
    );
    for (const record of validated) {
      if (record.typeName === "shape") this.shadow.set(record.id, record);
    }
    for (const id of deletes) this.shadow.delete(id);
    if (change.docMeta) {
      this.meta = {
        ...change.docMeta,
        batches: change.docMeta.batches.slice(-MAX_BATCH_HISTORY),
      };
    }
  }

  /** Board tabs with a live socket, most recently connected first. */
  connectedSessionIds(): string[] {
    return this.room
      .getSessions()
      .filter((session) => session.isConnected)
      .map((session) => session.sessionId)
      .sort(
        (a, b) =>
          (this.connectedAt.get(b) ?? 0) - (this.connectedAt.get(a) ?? 0),
      );
  }

  /** Runs after each client push commits, once the board reflects it. */
  onClientChange(listener: () => void): () => void {
    this.clientChangeListeners.add(listener);
    return () => this.clientChangeListeners.delete(listener);
  }

  close(): void {
    this.clientChangeListeners.clear();
    this.room.close();
  }

  private validate(record: TLRecord): TLRecord {
    try {
      return this.schema.types[record.typeName].validate(record);
    } catch (error) {
      throw new HttpError(
        "invalid_record",
        `${record.id}: ${errorMessage(error)}`,
        {
          ids: [record.id],
        },
      );
    }
  }

  private currentDocument(pending: readonly TLRecord[]): TLDocument {
    const queued = pending.find(
      (r): r is TLDocument => r.typeName === "document",
    );
    if (queued) return queued;
    const stored = this.storage.transaction((txn) =>
      txn.get(TLDOCUMENT_ID),
    ).result;
    return stored?.typeName === "document"
      ? stored
      : DocumentRecordType.create({ id: TLDOCUMENT_ID });
  }

  private handleClientCommit(diff: TLSyncForwardDiff<TLRecord>): void {
    const removed: RemovedItem[] = [];
    for (const id of diff.deletes) {
      const previous = this.shadow.get(id);
      if (!previous) continue;
      this.shadow.delete(id);
      const item = removedItemFor(previous);
      if (item) removed.push(item);
    }
    const restamp: TLShape[] = [];
    const recreated = new Set<string>();
    for (const [id, value] of Object.entries(diff.puts)) {
      const next = Array.isArray(value) ? value[1] : value;
      if (next.typeName !== "shape") continue;
      if (this.collaboratorEdits.delete(id))
        restamp.push({ ...next, meta: { ...next.meta, untrusted: true } });
      if (!this.shadow.has(id)) recreated.add(id);
      this.shadow.set(id, next);
    }
    if (restamp.length) this.commit({ puts: restamp });
    const kept = this.meta.pendingRemoved.filter(
      (item) => !recreated.has(item.id),
    );
    if (removed.length > 0 || kept.length !== this.meta.pendingRemoved.length) {
      this.commit({
        docMeta: { ...this.meta, pendingRemoved: [...kept, ...removed] },
      });
    }
    for (const listener of this.clientChangeListeners) listener();
  }
}
