import {
  InMemorySyncStorage,
  type RoomSnapshot,
  TLSocketRoom,
} from "@tldraw/sync-core";
import {
  DocumentRecordType,
  PageRecordType,
  TLDOCUMENT_ID,
  type TLRecord,
  type TLShape,
  toRichText,
} from "@tldraw/tlschema";
import { getIndexAbove, type IndexKey } from "@tldraw/utils";
import { describe, expect, it } from "vitest";
import {
  AGENT_CARD_METRICS,
  createSidecanvasSchema,
  estimateAgentCardHeight,
} from "../agent-card";
import { DEFAULT_PAGE_ID } from "../constants";
import { getShapeText, itemKind, summarizeShape } from "../describe";
import { readShapeMeta } from "../marks";
import {
  buildAgentCardShape,
  buildArrowShape,
  buildConnector,
  buildDrawShape,
  buildFrameShape,
  buildGeoShape,
  buildImageAsset,
  buildImageShape,
  buildNoteShape,
  buildTextShape,
  indexAbove,
} from "../records";

const schema = createSidecanvasSchema();

function validate(record: TLRecord): TLRecord {
  return schema.types[record.typeName].validate(record);
}

function baseRecords(): TLRecord[] {
  return [
    DocumentRecordType.create({ id: TLDOCUMENT_ID }),
    PageRecordType.create({
      id: DEFAULT_PAGE_ID,
      name: "Page 1",
      index: "a1" as IndexKey,
    }),
  ];
}

function buildAll(): TLRecord[] {
  let index = getIndexAbove(null);
  const next = () => {
    const current = index;
    index = getIndexAbove(index);
    return current;
  };
  const note = buildNoteShape(
    { x: 0, y: 0, index: next() },
    { text: "Hello\nworld" },
  );
  const text = buildTextShape(
    { x: 300, y: 0, index: next() },
    { text: "A label" },
  );
  const geo = buildGeoShape(
    { x: 0, y: 300, index: next() },
    { text: "Box", props: { geo: "ellipse", w: 200, h: 120, color: "blue" } },
  );
  const frame = buildFrameShape(
    { x: 600, y: 0, index: next() },
    { name: "Options", w: 500, h: 400 },
  );
  const asset = buildImageAsset({
    src: "/assets/0123456789abcdef.png",
    w: 640,
    h: 480,
    name: "shot.png",
    mimeType: "image/png",
    fileSize: 1234,
  });
  const image = buildImageShape(
    { x: 20, y: 60, index: getIndexAbove(null), parentId: frame.id },
    { assetId: asset.id, w: 320, h: 240 },
  );
  const card = buildAgentCardShape(
    { x: 300, y: 300, index: next() },
    { text: "How I read your note:\n- **bold** idea", replyTo: note.id },
  );
  const draw = buildDrawShape(
    { x: 0, y: 600, index: next() },
    {
      points: [
        { x: 0, y: 0 },
        { x: 100, y: 0 },
        { x: 100, y: 100 },
        { x: 0, y: 100 },
      ],
      isClosed: true,
    },
  );
  const loose = buildArrowShape(
    { x: 0, y: 900, index: next() },
    { start: { x: 0, y: 0 }, end: { x: 100, y: 50 }, text: "see" },
  );
  const { arrow, bindings } = buildConnector({
    from: {
      id: card.id,
      bounds: { x: 300, y: 300, w: card.props.w, h: card.props.h },
    },
    to: { id: note.id, bounds: { x: 0, y: 0, w: 200, h: 200 } },
    index: next(),
    props: { color: "blue" },
  });
  return [
    ...baseRecords(),
    note,
    text,
    geo,
    frame,
    asset,
    image,
    card,
    draw,
    loose,
    arrow,
    ...bindings,
  ];
}

function snapshotOf(records: readonly TLRecord[]): RoomSnapshot {
  return {
    clock: 1,
    documentClock: 1,
    documents: records.map((state) => ({ state, lastChangedClock: 1 })),
    schema: schema.serialize(),
  };
}

describe("record builders", () => {
  it("produce records that pass the sidecanvas schema validators unchanged", () => {
    for (const record of buildAll()) {
      expect(validate(record)).toEqual(record);
    }
  });

  it("produce plain JSON (no undefined values, survives a JSON round trip)", () => {
    for (const record of buildAll()) {
      expect(JSON.parse(JSON.stringify(record))).toEqual(record);
    }
  });

  it("tag every shape as agent-authored on the default page", () => {
    const shapes = buildAll().filter(
      (r): r is TLShape => r.typeName === "shape",
    );
    for (const shape of shapes) {
      expect(readShapeMeta(shape.meta)).toEqual({ author: "agent" });
      expect(shape.meta).toEqual({ author: "agent" });
    }
    expect(shapes.filter((s) => s.parentId === DEFAULT_PAGE_ID)).toHaveLength(
      shapes.length - 1,
    );
  });

  it("reject a record the schema should refuse", () => {
    const note = buildNoteShape({ x: 0, y: 0, index: getIndexAbove(null) });
    expect(() =>
      schema.types.shape.validate({
        ...note,
        props: { ...note.props, color: "pink" },
      }),
    ).toThrow();
    const card = buildAgentCardShape(
      { x: 0, y: 0, index: getIndexAbove(null) },
      { text: "x" },
    );
    expect(() =>
      schema.types.shape.validate({
        ...card,
        props: { ...card.props, color: "red" },
      }),
    ).toThrow();
    expect(() =>
      schema.types.shape.validate({ ...card, props: { ...card.props, w: 0 } }),
    ).toThrow();
  });

  it("load into a TLSocketRoom and survive a persisted RoomSnapshot round trip", () => {
    const records = buildAll();
    const room = new TLSocketRoom<TLRecord>({
      schema,
      storage: new InMemorySyncStorage<TLRecord>({
        snapshot: snapshotOf(baseRecords()),
      }),
    });
    room.storage.transaction((txn) => {
      for (const record of records) txn.set(record.id, validate(record));
    });
    const persisted: RoomSnapshot = JSON.parse(
      JSON.stringify(room.getCurrentSnapshot()),
    );
    room.close();

    const reloaded = new TLSocketRoom<TLRecord>({
      schema,
      storage: new InMemorySyncStorage<TLRecord>({ snapshot: persisted }),
    });
    for (const record of records) {
      expect(reloaded.getRecord(record.id)).toEqual(record);
    }
    reloaded.close();
  });

  it("pass a schema migration of the stored snapshot with nothing to migrate", () => {
    const store = Object.fromEntries(buildAll().map((r) => [r.id, r]));
    const result = schema.migrateStoreSnapshot({
      store,
      schema: schema.serialize(),
    });
    expect(result.type).toBe("success");
  });
});

describe("builder details", () => {
  it("stores richText exactly as tldraw toRichText does", () => {
    const note = buildNoteShape(
      { x: 0, y: 0, index: getIndexAbove(null) },
      { text: "a\nb" },
    );
    expect(note.props.richText).toEqual(toRichText("a\nb"));
    expect(getShapeText(note)).toBe("a\nb");
  });

  it("sizes agent cards from their text, within the shared metrics", () => {
    const short = buildAgentCardShape(
      { x: 0, y: 0, index: getIndexAbove(null) },
      { text: "ok" },
    );
    expect(short.props.h).toBe(AGENT_CARD_METRICS.minHeight);
    const long = "word ".repeat(400);
    const tall = buildAgentCardShape(
      { x: 0, y: 0, index: getIndexAbove(null) },
      { text: long },
    );
    expect(tall.props.h).toBe(
      estimateAgentCardHeight(long, AGENT_CARD_METRICS.defaultWidth),
    );
    expect(tall.props.h).toBeGreaterThan(short.props.h);
    expect(tall.props.h).toBeLessThanOrEqual(AGENT_CARD_METRICS.maxHeight);
  });

  it("binds a connector at both ends, from the arrow", () => {
    const records = buildAll();
    const bindings = records.filter((r) => r.typeName === "binding");
    const arrows = records.filter(
      (r) => r.typeName === "shape" && r.type === "arrow",
    );
    const bound = arrows.find((a) => bindings.some((b) => b.fromId === a.id));
    expect(bound).toBeDefined();
    const terminals = bindings
      .filter((b) => b.fromId === bound?.id)
      .map((b) => b.props.terminal);
    expect(terminals.sort()).toEqual(["end", "start"]);
  });

  it("describes shapes in agent vocabulary", () => {
    const card = buildAgentCardShape(
      { x: 0, y: 0, index: getIndexAbove(null) },
      { text: "Option A" },
    );
    expect(itemKind(card)).toBe("card");
    expect(summarizeShape(card)).toBe('card "Option A"');
    const geo = buildGeoShape(
      { x: 0, y: 0, index: getIndexAbove(null) },
      { props: { geo: "star" } },
    );
    expect(summarizeShape(geo)).toBe("geo star");
  });

  it("stacks new shapes above every sibling", () => {
    const a = getIndexAbove(null);
    const b = getIndexAbove(a);
    const top = indexAbove([{ index: b }, { index: a }]);
    expect(top > b).toBe(true);
    expect(indexAbove([])).toBe(getIndexAbove(null));
  });
});
