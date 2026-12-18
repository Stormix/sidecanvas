import { DocumentRecordType, TLDOCUMENT_ID } from "@tldraw/tlschema";
import { getIndexAbove } from "@tldraw/utils";
import { describe, expect, it } from "vitest";
import { createSidecanvasSchema } from "../agent-card";
import {
  canTransition,
  countMarks,
  draftFingerprint,
  initialDocMeta,
  initialHumanMeta,
  isContentChange,
  isMarkKind,
  openMark,
  readDocMeta,
  readMark,
  readShapeMeta,
  resolvedMark,
  type SidecanvasDocMeta,
  withDocMeta,
  withMark,
} from "../marks";
import { buildNoteShape } from "../records";

describe("shape meta", () => {
  it("reads author and mark from unknown JSON", () => {
    expect(readShapeMeta({ author: "agent" })).toEqual({ author: "agent" });
    expect(
      readShapeMeta({ author: "human", mark: { status: "open", batch: 3 } }),
    ).toEqual({
      author: "human",
      mark: { status: "open", batch: 3 },
    });
  });

  it("defaults unknown authors to human and drops malformed marks", () => {
    expect(readShapeMeta(undefined)).toEqual({ author: "human" });
    expect(readShapeMeta([])).toEqual({ author: "human" });
    expect(
      readShapeMeta({ author: "robot", mark: { status: "done" } }),
    ).toEqual({
      author: "human",
    });
    expect(readMark({ mark: { status: "open", batch: 0 } })).toBeNull();
  });

  it("gives human marks a draft status on creation, other human shapes only an author", () => {
    expect(initialHumanMeta("note", { x: 1 })).toEqual({
      x: 1,
      author: "human",
      mark: { status: "draft" },
    });
    expect(initialHumanMeta("frame", {})).toEqual({ author: "human" });
    expect(isMarkKind("highlight")).toBe(true);
    expect(isMarkKind("agent-card")).toBe(false);
  });

  it("writes marks without undefined values", () => {
    const sent = withMark({ author: "human" }, openMark(2));
    expect(sent).toEqual({
      author: "human",
      mark: { status: "open", batch: 2 },
    });
    const done = resolvedMark(openMark(2), "Renamed it", "agent");
    const meta = withMark(sent, done);
    expect(meta).toEqual({
      author: "human",
      mark: {
        status: "resolved",
        batch: 2,
        resolvedBy: "agent",
        resolution: "Renamed it",
      },
    });
    expect(JSON.parse(JSON.stringify(meta))).toEqual(meta);
    expect(withMark(meta, null)).toEqual({ author: "human" });
  });

  it("allows only the documented status transitions", () => {
    expect(canTransition("draft", "open")).toBe(true);
    expect(canTransition("draft", "resolved")).toBe(false);
    expect(canTransition("open", "resolved")).toBe(true);
    expect(canTransition("resolved", "resolved")).toBe(true);
    expect(canTransition("resolved", "open")).toBe(false);
    expect(canTransition("open", "draft")).toBe(true);
  });

  it("counts marks by status", () => {
    expect(
      countMarks([
        { author: "human", mark: { status: "draft" } },
        { author: "human", mark: { status: "open", batch: 1 } },
        { author: "agent" },
        {},
      ]),
    ).toEqual({ draft: 1, open: 1, resolved: 0 });
  });

  it("tells content edits from moves", () => {
    const note = buildNoteShape(
      { x: 0, y: 0, index: getIndexAbove(null) },
      { text: "a" },
    );
    expect(isContentChange(note, { ...note, x: 50 })).toBe(false);
    const edited = buildNoteShape(
      { x: 0, y: 0, index: note.index, id: note.id },
      { text: "b" },
    );
    expect(isContentChange(note, edited)).toBe(true);
  });
});

describe("draft sync", () => {
  it("detects the last edit and ignores server-only trust metadata", () => {
    const position = { x: 0, y: 0, index: getIndexAbove(null) };
    const note = buildNoteShape(position, { text: "Pleas" });
    const final = buildNoteShape(
      { ...position, id: note.id },
      { text: "Please draw a card" },
    );
    expect(draftFingerprint([note])).not.toBe(draftFingerprint([final]));
    expect(draftFingerprint([final])).toBe(
      draftFingerprint([
        { ...final, meta: { ...final.meta, untrusted: true } },
      ]),
    );
  });
});

describe("document meta", () => {
  const now = new Date("2026-12-15T10:00:00.000Z");
  const value: SidecanvasDocMeta = {
    ...initialDocMeta(now),
    cursor: 2,
    delivered: 1,
    pendingRemoved: [
      { id: "shape:x", kind: "card", author: "agent", text: "Option A" },
    ],
    batches: [
      { batch: 1, sentAt: now.toISOString(), marks: ["shape:a"], removed: [] },
      {
        batch: 2,
        sentAt: now.toISOString(),
        marks: [],
        removed: [{ id: "shape:b", kind: "note", author: "human" }],
      },
    ],
  };

  it("round-trips through TLDocument.meta and passes the document validator", () => {
    const meta = withDocMeta({ other: true }, value);
    expect(readDocMeta(meta)).toEqual(value);
    expect(meta.other).toBe(true);
    const doc = DocumentRecordType.create({ id: TLDOCUMENT_ID, meta });
    const schema = createSidecanvasSchema();
    expect(schema.types.document.validate(doc)).toEqual(doc);
  });

  it("returns null for missing or malformed meta", () => {
    expect(readDocMeta({})).toBeNull();
    expect(readDocMeta({ sidecanvas: { version: 2 } })).toBeNull();
    expect(readDocMeta(null)).toBeNull();
  });
});
