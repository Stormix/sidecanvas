import {
  isPageId,
  isShapeId,
  type TLArrowBinding,
  type TLAsset,
  type TLBinding,
  type TLDocument,
  type TLPage,
  type TLPageId,
  type TLParentId,
  type TLRecord,
  type TLShape,
  type TLShapeId,
} from "@tldraw/tlschema";
import { DEFAULT_PAGE_ID } from "@sidecanvas/shared/constants";
import {
  type Bounds,
  getShapePageBounds,
  type ShapeLookup,
} from "@sidecanvas/shared/geometry";

/** Deeper than any real board; stops a malformed parent cycle from looping forever. */
const MAX_DEPTH = 256;

function byIndex<T extends { index: string; id: string }>(a: T, b: T): number {
  if (a.index !== b.index) return a.index < b.index ? -1 : 1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/** A read-only snapshot of the room's records, indexed for lookups. Build one per operation. */
export class BoardIndex implements ShapeLookup {
  readonly shapes = new Map<TLShapeId, TLShape>();
  readonly assets = new Map<string, TLAsset>();
  readonly bindings: TLBinding[] = [];
  readonly pages: TLPage[] = [];
  readonly document: TLDocument | null;
  private readonly children = new Map<TLParentId, TLShape[]>();
  private readonly arrowBindings = new Map<string, TLArrowBinding[]>();
  private readonly boundsCache = new Map<TLShapeId, Bounds>();

  constructor(records: Iterable<TLRecord>) {
    let document: TLDocument | null = null;
    for (const record of records) {
      switch (record.typeName) {
        case "shape": {
          this.shapes.set(record.id, record);
          const siblings = this.children.get(record.parentId);
          if (siblings) siblings.push(record);
          else this.children.set(record.parentId, [record]);
          break;
        }
        case "binding": {
          this.bindings.push(record);
          if (record.type === "arrow") {
            const list = this.arrowBindings.get(record.fromId);
            if (list) list.push(record);
            else this.arrowBindings.set(record.fromId, [record]);
          }
          break;
        }
        case "page":
          this.pages.push(record);
          break;
        case "asset":
          this.assets.set(record.id, record);
          break;
        case "document":
          document = record;
          break;
        default:
          break;
      }
    }
    this.document = document;
    this.pages.sort(byIndex);
    for (const list of this.children.values()) list.sort(byIndex);
  }

  /** Lookup by an id from the wire or the batch log, which are plain strings. */
  shapeById(id: string): TLShape | undefined {
    return isShapeId(id) ? this.shapes.get(id) : undefined;
  }

  getShape(id: TLShapeId): TLShape | undefined {
    return this.shapes.get(id);
  }

  getChildren(id: TLShapeId): readonly TLShape[] {
    return this.children.get(id) ?? [];
  }

  getArrowBindings(arrowId: TLShapeId): readonly TLArrowBinding[] {
    return this.arrowBindings.get(arrowId) ?? [];
  }

  childrenOf(parentId: TLParentId): readonly TLShape[] {
    return this.children.get(parentId) ?? [];
  }

  /** Bindings that start or end at this shape. */
  bindingsTouching(id: TLShapeId): TLBinding[] {
    return this.bindings.filter((b) => b.fromId === id || b.toId === id);
  }

  firstPageId(): TLPageId {
    return this.pages[0]?.id ?? DEFAULT_PAGE_ID;
  }

  pageOf(shape: TLShape): TLPageId {
    let parent: TLParentId = shape.parentId;
    for (let depth = 0; depth < MAX_DEPTH; depth++) {
      if (isPageId(parent)) return parent;
      const next = this.shapes.get(parent);
      if (!next) break;
      parent = next.parentId;
    }
    return this.firstPageId();
  }

  /** Parent shapes from the nearest outwards. */
  ancestors(shape: TLShape): TLShape[] {
    const result: TLShape[] = [];
    let parent: TLParentId = shape.parentId;
    while (isShapeId(parent) && result.length < MAX_DEPTH) {
      const next = this.shapes.get(parent);
      if (!next) break;
      result.push(next);
      parent = next.parentId;
    }
    return result;
  }

  /** Every shape below `id`, depth first. */
  descendants(id: TLShapeId): TLShape[] {
    const result: TLShape[] = [];
    const stack = [...this.getChildren(id)];
    while (stack.length > 0 && result.length < this.shapes.size) {
      const shape = stack.pop();
      if (!shape) break;
      result.push(shape);
      stack.push(...this.getChildren(shape.id));
    }
    return result;
  }

  pageBounds(shape: TLShape): Bounds {
    const cached = this.boundsCache.get(shape.id);
    if (cached) return cached;
    const bounds = getShapePageBounds(shape, this);
    this.boundsCache.set(shape.id, bounds);
    return bounds;
  }

  shapesOnPage(pageId: TLPageId): TLShape[] {
    return [...this.shapes.values()].filter(
      (shape) => this.pageOf(shape) === pageId,
    );
  }
}
