import { Buffer } from "node:buffer";
import { expect, it, vi } from "vitest";
import { Images } from "../src/assets";

it("rejects an empty upload without writing to R2", async () => {
  const put = vi.fn();
  const images = new Images({ put, get: vi.fn(), head: vi.fn() }, "board");
  await expect(images.store(Buffer.alloc(0))).rejects.toMatchObject({
    code: "bad_request",
  });
  expect(put).not.toHaveBeenCalled();
});
