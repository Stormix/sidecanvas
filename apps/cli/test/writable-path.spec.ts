import { mkdir, mkdtemp, realpath, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test } from "vitest";
import { writablePath } from "../src/mcp/common";

let base: string;
let root: string;

beforeEach(async () => {
  base = await realpath(await mkdtemp(join(tmpdir(), "sidecanvas-path-")));
  root = join(base, "repo");
  await mkdir(join(root, "art"), { recursive: true });
  await mkdir(join(base, "outside"));
});

afterEach(() => rm(base, { recursive: true, force: true }));

test("accepts a new file inside the root", async () => {
  await expect(writablePath(root, "art/new/cat.png")).resolves.toEqual({
    absolute: join(root, "art", "new", "cat.png"),
    relative: "art/new/cat.png",
  });
});

test("rejects paths that leave the root", async () => {
  await expect(writablePath(root, "../outside/cat.png")).rejects.toThrow(
    "outside the board root",
  );
});

test("rejects a symlinked directory that points outside the root", async () => {
  await symlink(join(base, "outside"), join(root, "escape"), "junction");
  await expect(writablePath(root, "escape/cat.png")).rejects.toThrow(
    "outside the board root",
  );
});

test("refuses .git and .sidecanvas", async () => {
  await expect(writablePath(root, ".git/hooks/pre-commit")).rejects.toThrow(
    "refusing to write",
  );
  await expect(writablePath(root, ".sidecanvas/board.json")).rejects.toThrow(
    "refusing to write",
  );
});
