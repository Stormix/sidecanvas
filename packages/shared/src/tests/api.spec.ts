import { describe, expect, it } from "vitest";
import {
  API,
  apiError,
  assetPath,
  boardQuerySchema,
  buildQuery,
  formatBoundsParam,
  imagesRequestSchema,
  marksQuerySchema,
  moveShapesRequestSchema,
  screenshotRequestSchema,
  waitQuerySchema,
} from "../api";
import {
  ASSET_FILE_PATTERN,
  WAIT_DEFAULT_TIMEOUT_S,
  WAIT_MAX_TIMEOUT_S,
} from "../constants";

describe("wire primitives", () => {
  it("apiError omits absent details", () => {
    expect(apiError("internal", "x")).toEqual({
      error: { code: "internal", message: "x" },
    });
  });

  it("route paths are unique per method", () => {
    const keys = Object.values(API).map((r) => `${r.method} ${r.path}`);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("asset paths match the stored file pattern", () => {
    expect(assetPath("0123456789abcdef.png")).toBe(
      "/assets/0123456789abcdef.png",
    );
    expect(ASSET_FILE_PATTERN.test("0123456789abcdef.png")).toBe(true);
    expect(ASSET_FILE_PATTERN.test("../board.json")).toBe(false);
    expect(ASSET_FILE_PATTERN.test("0123456789ABCDEF.png")).toBe(false);
  });
});

describe("query parsing", () => {
  it("wait defaults and clamps timeout_s", () => {
    expect(waitQuerySchema.parse({})).toEqual({
      timeout_s: WAIT_DEFAULT_TIMEOUT_S,
    });
    expect(waitQuerySchema.parse({ cursor: "4", timeout_s: "999999" })).toEqual(
      {
        cursor: 4,
        timeout_s: WAIT_MAX_TIMEOUT_S,
      },
    );
    expect(waitQuerySchema.safeParse({ timeout_s: "0" }).success).toBe(false);
    expect(waitQuerySchema.safeParse({ cursor: "-1" }).success).toBe(false);
    expect(waitQuerySchema.safeParse({ cursor: "abc" }).success).toBe(false);
  });

  it("board parses bounds and ids lists", () => {
    const query = {
      bounds: formatBoundsParam({ x: -10, y: 5.5, w: 100, h: 50 }),
      ids: "shape:a, shape:b",
    };
    expect(boardQuerySchema.parse(query)).toEqual({
      bounds: { x: -10, y: 5.5, w: 100, h: 50 },
      ids: ["shape:a", "shape:b"],
      limit: 200,
    });
    expect(boardQuerySchema.safeParse({ bounds: "1,2,3" }).success).toBe(false);
    expect(boardQuerySchema.safeParse({ bounds: "1,2,-3,4" }).success).toBe(
      false,
    );
    expect(boardQuerySchema.safeParse({ ids: "page:page" }).success).toBe(
      false,
    );
    expect(boardQuerySchema.safeParse({ limit: "501" }).success).toBe(false);
  });

  it("marks batch is a positive integer", () => {
    expect(marksQuerySchema.parse({ batch: "3" })).toEqual({ batch: 3 });
    expect(marksQuerySchema.safeParse({ batch: "0" }).success).toBe(false);
  });

  it("buildQuery skips undefined and encodes values", () => {
    expect(buildQuery({ cursor: 3, timeout_s: undefined })).toBe("?cursor=3");
    expect(buildQuery({ ids: "shape:a,shape:b" })).toBe(
      "?ids=shape%3Aa%2Cshape%3Ab",
    );
    expect(buildQuery({})).toBe("");
    expect(
      boardQuerySchema.parse({
        ids: decodeURIComponent("shape%3Aa%2Cshape%3Ab"),
      }).ids,
    ).toEqual(["shape:a", "shape:b"]);
  });
});

describe("request bodies", () => {
  it("images need exactly one source", () => {
    expect(imagesRequestSchema.safeParse({ path: "out/a.png" }).success).toBe(
      true,
    );
    expect(
      imagesRequestSchema.safeParse({ url: "https://example.com/a.png" })
        .success,
    ).toBe(true);
    expect(
      imagesRequestSchema.safeParse({ data: "iVBORw0KGgo=" }).success,
    ).toBe(true);
    expect(imagesRequestSchema.safeParse({}).success).toBe(false);
    expect(
      imagesRequestSchema.safeParse({ path: "a.png", url: "https://x.y/a.png" })
        .success,
    ).toBe(false);
    expect(
      imagesRequestSchema.safeParse({ url: "file:///etc/passwd" }).success,
    ).toBe(false);
    expect(imagesRequestSchema.safeParse({ data: "not base64!" }).success).toBe(
      false,
    );
  });

  it("moves take exactly one of by or to", () => {
    expect(
      moveShapesRequestSchema.safeParse({
        ids: ["shape:a"],
        by: { x: 1, y: 2 },
      }).success,
    ).toBe(true);
    expect(
      moveShapesRequestSchema.safeParse({ ids: ["shape:a"] }).success,
    ).toBe(false);
    expect(
      moveShapesRequestSchema.safeParse({
        ids: ["shape:a"],
        by: { x: 1, y: 2 },
        to: { x: 0, y: 0 },
      }).success,
    ).toBe(false);
    expect(
      moveShapesRequestSchema.safeParse({ ids: [], by: { x: 1, y: 2 } })
        .success,
    ).toBe(false);
  });

  it("screenshots take ids or bounds, not both, and fill option defaults", () => {
    expect(screenshotRequestSchema.parse({ ids: ["shape:a"] })).toEqual({
      ids: ["shape:a"],
      padding: 32,
      maxEdge: 1568,
      background: true,
    });
    expect(
      screenshotRequestSchema.safeParse({
        ids: ["shape:a"],
        bounds: { x: 0, y: 0, w: 1, h: 1 },
      }).success,
    ).toBe(false);
  });
});
