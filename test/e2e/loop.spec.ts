import { type ChildProcess, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { request as httpRequest } from "node:http";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { crc32, deflateSync } from "node:zlib";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import {
  type CallToolResult,
  CallToolResultSchema,
} from "@modelcontextprotocol/sdk/types.js";
import { expect, type Page, test } from "@playwright/test";
import { WebSocket } from "ws";
import * as z from "zod";
import {
  type BoardItem,
  batchViewSchema,
  boardResponseSchema,
  cardsResponseSchema,
  connectResponseSchema,
  imagesResponseSchema,
  resolveResponseSchema,
  type ServerInfo,
  serverInfoSchema,
  statusResponseSchema,
} from "@sidecanvas/shared/api";
import {
  ENV,
  SERVER_INFO_FILE,
  SIDECANVAS_DIR,
} from "@sidecanvas/shared/constants";

const CLI = resolve("dist/cli/index.js");
const SEED_CARD_TEXT = "Option A: a two-column settings page";
const NOTE_TEXT = "Make the header bigger";
const REPLY_TEXT = "How I read your note: a **larger** header";
const CAPTION = "Header mockup";
const RESOLUTION = "Answered on the board";

type CliRun = { code: number | null; stdout: string; stderr: string };

const chunk = (type: string, data: Buffer) => {
  const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
};

/** A solid-colour RGBA PNG, built by hand so the test needs no image library. */
function solidPng(width: number, height: number): Buffer {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 6, 0, 0, 0], 8);
  const row = Buffer.alloc(1 + width * 4);
  for (let x = 0; x < width; x++) row.set([40, 120, 220, 255], 1 + x * 4);
  const pixels = Buffer.concat(Array.from({ length: height }, () => row));
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(pixels)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

function freePort(): Promise<number> {
  return new Promise((resolvePort, rejectPort) => {
    const server = createServer();
    server.once("error", rejectPort);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port =
        typeof address === "object" && address !== null ? address.port : 0;
      server.close(() => resolvePort(port));
    });
  });
}

/** The environment without any SIDECANVAS_* overrides from the developer's shell. */
function cleanEnv() {
  const env: Record<string, string> = {};
  const ours = new Set<string>(Object.values(ENV));
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined && !ours.has(key)) env[key] = value;
  }
  return env;
}

function runCli(args: string[]) {
  const child = spawn(process.execPath, [CLI, ...args], {
    env: cleanEnv(),
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  });
  let stdout = "";
  let stderr = "";
  child.stdout?.on("data", (chunk: Buffer) => {
    stdout += chunk.toString("utf8");
  });
  child.stderr?.on("data", (chunk: Buffer) => {
    stderr += chunk.toString("utf8");
  });
  const done = new Promise<CliRun>((resolveRun) => {
    child.once("exit", (code) => resolveRun({ code, stdout, stderr }));
  });
  return { child, done };
}

async function startBoard(
  root: string,
  port: number,
): Promise<{ child: ChildProcess; info: ServerInfo }> {
  const infoFile = join(root, SIDECANVAS_DIR, SERVER_INFO_FILE);
  const { child, done } = runCli([
    "serve",
    "--root",
    root,
    "--port",
    String(port),
  ]);
  const exited = done.then((run) => {
    throw new Error(`serve exited early (${run.code}): ${run.stderr}`);
  });
  const listening = (async () => {
    for (;;) {
      if (existsSync(infoFile)) {
        const parsed = serverInfoSchema.safeParse(
          JSON.parse(await readFile(infoFile, "utf8").catch(() => "null")),
        );
        if (parsed.success && parsed.data.pid === child.pid) return parsed.data;
      }
      await new Promise((wake) => setTimeout(wake, 100));
    }
  })();
  const info = await Promise.race([listening, exited]);
  return { child, info };
}

function stopBoard(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null)
    return Promise.resolve();
  const exited = new Promise<void>((resolveExit) =>
    child.once("exit", () => resolveExit()),
  );
  child.kill("SIGINT");
  return exited;
}

async function api<S extends z.ZodType>(
  info: ServerInfo,
  path: string,
  schema: S,
  body?: unknown,
): Promise<z.output<S>> {
  const headers = new Headers({ authorization: `Bearer ${info.token}` });
  if (body !== undefined) headers.set("content-type", "application/json");
  const response = await fetch(`http://127.0.0.1:${info.port}${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers,
    body: JSON.stringify(body),
  });
  expect(response.status, `${path} answered ${response.status}`).toBe(200);
  return schema.parse(JSON.parse(await response.text()));
}

/** The status of a raw HTTP request, so the test can send a Host header that fetch refuses to set. */
function rawStatus(
  port: number,
  path: string,
  headers: Record<string, string>,
): Promise<number> {
  return new Promise((resolveStatus, rejectStatus) => {
    const req = httpRequest(
      { host: "127.0.0.1", port, path, headers },
      (res) => {
        res.resume();
        resolveStatus(res.statusCode ?? 0);
      },
    );
    req.once("error", rejectStatus);
    req.end();
  });
}

/** The HTTP status a WebSocket upgrade is refused with, or 101 when it is accepted. */
function upgradeStatus(
  port: number,
  headers: Record<string, string>,
): Promise<number> {
  return new Promise((resolveStatus, rejectStatus) => {
    const socket = new WebSocket(
      `ws://127.0.0.1:${port}/sync?sessionId=e2e-probe`,
      { headers },
    );
    socket.once("unexpected-response", (_req, res) => {
      res.resume();
      resolveStatus(res.statusCode ?? 0);
      socket.terminate();
    });
    socket.once("open", () => {
      resolveStatus(101);
      socket.terminate();
    });
    socket.once("error", (error) => {
      if (socket.readyState !== WebSocket.CLOSED) rejectStatus(error);
    });
  });
}

/** Calls a tool without asserting success; MCP clients get errors as `isError` results. */
async function tryTool(
  client: Client,
  name: string,
  args: Record<string, unknown>,
): Promise<CallToolResult> {
  return CallToolResultSchema.parse(
    await client.callTool({ name, arguments: args }),
  );
}

async function callTool(
  client: Client,
  name: string,
  args: Record<string, unknown>,
): Promise<CallToolResult> {
  const result = await tryTool(client, name, args);
  const text = result.content.find((item) => item.type === "text");
  expect(
    result.isError,
    `${name} failed: ${text?.type === "text" ? text.text : ""}`,
  ).not.toBe(true);
  return result;
}

function toolJson<S extends z.ZodType>(
  result: CallToolResult,
  schema: S,
): z.output<S> {
  const text = result.content.find((item) => item.type === "text");
  if (text?.type !== "text") throw new Error("the tool returned no text");
  return schema.parse(JSON.parse(text.text));
}

/**
 * What the board says, by id and without bounds: the open tab may still be fitting card heights,
 * which also changes the top-to-bottom order.
 */
function contents(items: readonly BoardItem[]): Omit<BoardItem, "bounds">[] {
  return items
    .map(({ bounds: _bounds, ...rest }) => rest)
    .sort((a, b) => a.id.localeCompare(b.id));
}

function shape(page: Page, id: string) {
  return page.locator(`[data-shape-id="${id}"]`);
}

async function openBoard(page: Page, info: ServerInfo): Promise<void> {
  await page.goto(`http://127.0.0.1:${info.port}/`);
  await expect(page.locator(".tl-canvas")).toBeVisible();
  await expect(page.getByTestId("agent-status")).not.toHaveText(/offline/);
}

test("the human and the agent go back and forth on the board", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const root = await mkdtemp(join(tmpdir(), "sidecanvas-e2e-"));
  const port = await freePort();
  const children: ChildProcess[] = [];
  let mcp: Client | null = null;
  try {
    await writeFile(join(root, "reply.png"), solidPng(96, 64));
    let board = await startBoard(root, port);
    children.push(board.child);
    const info = board.info;

    await test.step("the server refuses foreign hosts, origins and missing tokens", async () => {
      const base = `http://127.0.0.1:${port}`;
      expect((await fetch(`${base}/api/status`)).status).toBe(401);
      expect(
        (
          await fetch(`${base}/api/status`, {
            headers: { authorization: "Bearer wrong" },
          })
        ).status,
      ).toBe(401);
      expect(
        await rawStatus(port, "/api/health", { host: `evil.example:${port}` }),
      ).toBe(403);
      expect(
        await rawStatus(port, "/", { host: `attacker.localhost:${port}` }),
      ).toBe(403);
      expect(
        (
          await fetch(`${base}/api/status`, {
            headers: {
              authorization: `Bearer ${info.token}`,
              origin: "http://evil.example",
            },
          })
        ).status,
      ).toBe(403);
      expect(await upgradeStatus(port, { origin: "http://evil.example" })).toBe(
        403,
      );
      expect(await upgradeStatus(port, {})).toBe(401);
      expect(
        await upgradeStatus(port, { authorization: `Bearer ${info.token}` }),
      ).toBe(101);
      expect(
        await rawStatus(port, "/..%2f..%2fpackage.json", {
          host: `127.0.0.1:${port}`,
        }),
      ).toBe(404);
      expect(
        await rawStatus(port, "/assets/..%2fboard.json", {
          host: `127.0.0.1:${port}`,
          authorization: `Bearer ${info.token}`,
        }),
      ).toBe(404);
    });

    const seed = await api(info, "/api/cards", cardsResponseSchema, {
      text: SEED_CARD_TEXT,
      at: { x: 160, y: 200 },
    });
    const seedCardId = seed.card.id;

    await openBoard(page, info);
    const seedCard = shape(page, seedCardId);
    await expect(seedCard).toContainText(SEED_CARD_TEXT);

    const drafts =
      await test.step("the human leaves a pink note and circles the card", async () => {
        const box = await seedCard.boundingBox();
        if (box === null) throw new Error("the seeded card is not on screen");

        await page.getByTestId("tools.note").click();
        await page.mouse.click(box.x + box.width + 260, box.y + box.height / 2);
        await page.locator('[contenteditable="true"]:focus').waitFor();
        await page.keyboard.type(NOTE_TEXT, { delay: 35 });
        await page.keyboard.press("Escape");

        await page.getByTestId("tools.draw").click();
        const cx = box.x + box.width / 2;
        const cy = box.y + box.height / 2;
        const rx = box.width / 2 + 60;
        const ry = box.height / 2 + 60;
        const steps = 48;
        await page.mouse.move(cx + rx, cy);
        await page.mouse.down();
        for (let i = 1; i <= steps + 2; i++) {
          const angle = (i / steps) * Math.PI * 2;
          await page.mouse.move(
            cx + rx * Math.cos(angle),
            cy + ry * Math.sin(angle),
          );
        }
        await page.mouse.up();
        await page.keyboard.press("Escape");

        await expect(page.getByTestId("mark-draft")).toHaveCount(2);
        await expect(page.getByTestId("board-counts")).toContainText(
          "2 drafts",
        );
        await expect(page.getByTestId("send-marks")).toBeEnabled();

        const outline = await api(info, "/api/board", boardResponseSchema);
        const humanShapes = outline.items.filter(
          (item) => item.author === "human",
        );
        const note = humanShapes.find((item) => item.kind === "note");
        const circle = humanShapes.find((item) => item.kind === "draw");
        if (note === undefined || circle === undefined) {
          throw new Error(
            `expected a note and a stroke, got ${JSON.stringify(humanShapes)}`,
          );
        }
        expect(note.text).toBe(NOTE_TEXT);
        expect(note.color).toBe("light-red");
        return { noteId: note.id, circleId: circle.id };
      });

    await test.step("Ctrl+Enter sends the drafts and wakes `sidecanvas wait`", async () => {
      const wait = runCli(["wait", "--root", root, "--max", "60s"]);
      children.push(wait.child);
      await expect
        .poll(
          async () =>
            (await api(info, "/api/status", statusResponseSchema)).waiters,
        )
        .toBe(1);
      await page.keyboard.press("Control+Enter");
      const run = await wait.done;
      expect(run.code, run.stderr).toBe(0);
      expect(run.stdout).toContain("Batch 1");
      expect(run.stdout).toContain(drafts.noteId);
      expect(run.stdout).toContain(`circled card "${SEED_CARD_TEXT}`);
      await expect(page.getByTestId("mark-pin")).toHaveCount(2);
      await expect(page.getByTestId("board-counts")).toContainText(
        "2 open marks",
      );
      await expect(page.getByTestId("agent-status")).toContainText("working");
    });

    const mcpStderr: string[] = [];
    const transportErrors: Error[] = [];
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [CLI, "mcp", "--root", root],
      env: cleanEnv(),
      stderr: "pipe",
    });
    transport.stderr?.on("data", (chunk: Buffer) =>
      mcpStderr.push(chunk.toString("utf8")),
    );
    mcp = new Client({ name: "sidecanvas-e2e", version: "1.0.0" });
    // oxlint-disable-next-line unicorn/prefer-add-event-listener -- MCP Client exposes onerror, not EventTarget.
    mcp.onerror = (error) => transportErrors.push(error);
    await mcp.connect(transport);
    const client = mcp;

    await test.step("read_marks returns both marks, their targets and a screenshot", async () => {
      const tools = await client.listTools();
      expect(tools.tools.map((tool) => tool.name).sort()).toEqual(
        [
          "add_card",
          "add_image",
          "arrange",
          "ask",
          "changes_since",
          "checklist",
          "checklist_update",
          "connect",
          "delete_shapes",
          "diagram",
          "draw",
          "embed",
          "embed_refresh",
          "export",
          "file_card",
          "find_space",
          "generate_image",
          "get_board",
          "group_section",
          "move_shapes",
          "read_marks",
          "reply",
          "resolve_marks",
          "screenshot",
          "set_status",
          "undo_reply",
          "update_shape",
          "wait_for_marks",
        ].sort(),
      );
      const result = await callTool(client, "read_marks", {});
      const read = toolJson(
        result,
        z.object({ batches: z.array(batchViewSchema) }),
      );
      expect(read.batches).toHaveLength(1);
      const marks = read.batches[0]?.marks ?? [];
      expect(marks.map((mark) => mark.id).sort()).toEqual(
        [drafts.noteId, drafts.circleId].sort(),
      );
      const note = marks.find((mark) => mark.id === drafts.noteId);
      const circle = marks.find((mark) => mark.id === drafts.circleId);
      expect(note?.text).toBe(NOTE_TEXT);
      expect(circle?.stroke).toBe("closed");
      expect(circle?.targets[0]).toMatchObject({
        id: seedCardId,
        relation: "circled",
      });
      const image = result.content.find((item) => item.type === "image");
      expect(image?.type === "image" && image.mimeType).toBe("image/png");
      expect(image?.type === "image" && image.data.length).toBeGreaterThan(
        1000,
      );
    });

    const reply =
      await test.step("the agent replies with a card, an image and an arrow", async () => {
        const card = toolJson(
          await callTool(client, "add_card", {
            text: REPLY_TEXT,
            reply_to: drafts.noteId,
          }),
          cardsResponseSchema,
        );
        expect(card.arrow).not.toBeNull();
        const image = toolJson(
          await callTool(client, "add_image", {
            path: "reply.png",
            caption: CAPTION,
            reply_to: drafts.circleId,
          }),
          imagesResponseSchema,
        );
        expect(image.asset).toMatchObject({
          mimeType: "image/png",
          w: 96,
          h: 64,
        });
        const outside = await tryTool(client, "add_image", {
          path: "../outside.png",
        });
        expect(outside.isError).toBe(true);
        const link = toolJson(
          await callTool(client, "connect", {
            from: card.card.id,
            to: image.image.id,
            label: "see",
          }),
          connectResponseSchema,
        );
        const resolved = toolJson(
          await callTool(client, "resolve_marks", {
            ids: [drafts.noteId, drafts.circleId],
            resolution: RESOLUTION,
          }),
          resolveResponseSchema,
        );
        expect(resolved.skipped).toEqual([]);
        return {
          cardId: card.card.id,
          imageId: image.image.id,
          linkId: link.arrow.id,
        };
      });

    await test.step("the tab renders the reply and the resolved marks", async () => {
      const card = shape(page, reply.cardId);
      await expect(card).toContainText("How I read your note: a larger header");
      await expect(card.locator("strong")).toHaveText("larger");
      await expect(shape(page, reply.linkId)).toBeAttached();
      const image = shape(page, reply.imageId).locator("img");
      await expect(image).toBeVisible();
      await expect
        .poll(() => image.evaluate((img: HTMLImageElement) => img.naturalWidth))
        .toBe(96);
      await expect(page.getByText(CAPTION, { exact: true })).toBeVisible();
      const badges = page.getByTestId("mark-resolved");
      await expect(badges).toHaveCount(2);
      await expect(badges.first()).toHaveAttribute(
        "aria-label",
        `Resolved by the agent: ${RESOLUTION}`,
      );
      await expect(page.getByTestId("mark-pin")).toHaveCount(0);
      const status = await api(info, "/api/status", statusResponseSchema);
      expect(status.counts.marks).toEqual({ draft: 0, open: 0, resolved: 2 });
      await expect(
        page.getByTestId("board-counts").getByRole("listitem"),
      ).toHaveText([
        `${status.counts.items} items`,
        "0 open marks",
        "0 drafts",
      ]);
      await expect(page.getByTestId("send-marks")).toBeDisabled();

      const shot = await callTool(client, "screenshot", {
        ids: [reply.imageId, reply.cardId],
      });
      const png = shot.content.find((item) => item.type === "image");
      expect(png?.type === "image" && png.data.length).toBeGreaterThan(1000);
    });

    await mcp.close();
    mcp = null;
    expect(transportErrors).toEqual([]);

    await test.step("the board survives a server restart", async () => {
      const before = await api(info, "/api/board", boardResponseSchema);
      const boardFile = join(root, SIDECANVAS_DIR, "board.json");
      await expect
        .poll(async () =>
          (await readFile(boardFile, "utf8")).includes(RESOLUTION),
        )
        .toBe(true);
      await stopBoard(board.child);
      if (process.platform !== "win32") {
        expect(existsSync(join(root, SIDECANVAS_DIR, SERVER_INFO_FILE))).toBe(
          false,
        );
      }

      board = await startBoard(root, port);
      children.push(board.child);
      expect(board.info.token).not.toBe(info.token);
      const after = await api(board.info, "/api/board", boardResponseSchema);
      expect(contents(after.items)).toEqual(contents(before.items));

      const late = await api(board.info, "/api/cards", cardsResponseSchema, {
        text: "Written after the restart",
        near: reply.cardId,
      });
      await expect(shape(page, late.card.id)).toContainText(
        "Written after the restart",
      );

      await page.reload();
      await openBoard(page, board.info);
      await expect(shape(page, reply.cardId)).toContainText(
        "How I read your note",
      );
      await expect(page.getByTestId("mark-resolved")).toHaveCount(2);
      await expect
        .poll(() =>
          shape(page, reply.imageId)
            .locator("img")
            .evaluate((img: HTMLImageElement) => img.naturalWidth),
        )
        .toBe(96);
    });

    expect(mcpStderr.join("")).toContain("ready");
  } finally {
    await mcp?.close();
    await Promise.all(children.map(stopBoard));
    await rm(root, { recursive: true, force: true, maxRetries: 5 });
  }
});

test("MCP tools reconnect after the board server restarts", async () => {
  const root = await mkdtemp(join(tmpdir(), "sidecanvas-e2e-"));
  const children: ChildProcess[] = [];
  let mcp: Client | null = null;
  try {
    await writeFile(join(root, "page.html"), "<h1>Embedded</h1>");
    const first = await startBoard(root, await freePort());
    children.push(first.child);
    mcp = new Client({ name: "sidecanvas-e2e", version: "1.0.0" });
    await mcp.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: [CLI, "mcp", "--root", root],
        env: cleanEnv(),
        stderr: "ignore",
      }),
    );
    const embedSchema = z.object({ url: z.string() });
    const before = toolJson(
      await callTool(mcp, "embed", { url: "page.html" }),
      embedSchema,
    );
    expect(before.url).toBe("/repo/page.html");

    await stopBoard(first.child);
    const second = await startBoard(root, await freePort());
    children.push(second.child);

    const after = toolJson(
      await callTool(mcp, "embed", { url: "page.html" }),
      embedSchema,
    );
    expect(after.url).toBe("/repo/page.html");
  } finally {
    await mcp?.close();
    await Promise.all(children.map(stopBoard));
    await rm(root, { recursive: true, force: true, maxRetries: 5 });
  }
});
