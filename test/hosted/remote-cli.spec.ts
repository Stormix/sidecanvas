import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { CallToolResultSchema } from "@modelcontextprotocol/sdk/types.js";
import { expect, test } from "@playwright/test";
import {
  cardsResponseSchema,
  imagesResponseSchema,
  marksResponseSchema,
  resolveResponseSchema,
  statusResponseSchema,
} from "@sidecanvas/shared/api";
import {
  boardSchema,
  grantSchema,
  headers,
  origin,
  sendNote,
  signIn,
  viewport,
} from "./helpers";

test.use({ viewport });

const cli = resolve("dist/cli/index.js");

async function tool(
  client: Client,
  name: string,
  args: Record<string, unknown>,
) {
  const result = CallToolResultSchema.parse(
    await client.callTool({ name, arguments: args }),
  );
  const text = result.content.find((part) => part.type === "text");
  if (result.isError || !text)
    throw new Error(`${name}: ${text?.text ?? "missing result"}`);
  return {
    data: JSON.parse(text.text),
    image: result.content.find((part) => part.type === "image"),
  };
}

test("a linked CLI and MCP agent exchange marks, export images and lose access on revocation", async ({
  page,
  request,
}) => {
  test.setTimeout(60_000);
  await signIn(page, "dev-owner");
  const board = await page.request.post(origin + "/api/boards", {
    headers,
    data: { name: "CLI regression" },
  });
  await expect(board).toBeOK();
  const { id: boardId } = boardSchema.parse(await board.json());
  const url = `${origin}/b/${boardId}`;
  const grants = url + "/api/grants";
  const issued = await page.request.post(grants, {
    headers,
    data: { role: "agent" },
  });
  await expect(issued).toBeOK();
  const grant = grantSchema.parse(await issued.json());
  const revoke = () =>
    page.request.delete(grants + "/" + grant.id, { headers });
  const tmp = await mkdtemp(join(tmpdir(), "sidecanvas-linked-"));
  const root = join(tmp, "project");
  const config = join(tmp, "config");
  const secrets = join(config, "sidecanvas", "agents");
  const local = join(root, ".sidecanvas");
  const link = join(local, "remote.json");
  const env = {
    APPDATA: config,
    XDG_CONFIG_HOME: config,
    NODE_OPTIONS: "--dns-result-order=ipv4first",
  };
  const running = new Set<ChildProcess>();
  const mcp = new Client({ name: "hosted-test", version: "1" });
  let revoked = false;

  function run(args: string[], input = "") {
    const child = spawn(process.execPath, [cli, ...args, "--root", root], {
      cwd: root,
      env: { ...process.env, ...env },
      windowsHide: true,
      timeout: 40_000,
    });
    running.add(child);
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => (stdout += chunk));
    child.stderr.on("data", (chunk) => (stderr += chunk));
    child.stdin.end(input);
    const done = once(child, "close").then(() => running.delete(child));
    return {
      stdout: () => stdout,
      exitCode: () => child.exitCode,
      async finish(code = 0) {
        await done;
        expect(child.exitCode, `${args[0]}: ${stderr}`).toBe(code);
        return code ? stderr : stdout;
      },
    };
  }

  try {
    await mkdir(root);
    await test.step("authenticate on stdin and keep credentials outside the checkout", async () => {
      await run(["link", url], "invalid\n").finish(1);
      expect(existsSync(link)).toBe(false);
      await run(["link", url], grant.token + "\n").finish();
      expect(JSON.parse(await readFile(link, "utf8"))).toEqual({
        url,
        boardId,
      });
      expect(await readdir(secrets)).toHaveLength(1);
      expect(JSON.parse(await run(["status", "--json"]).finish()).url).toBe(
        url,
      );
      expect((await run(["open"]).finish()).trim()).toBe(url);
    });

    await page.goto(url);
    await expect(page.locator(".tl-canvas")).toBeVisible();
    const watch = run(["watch"]);
    const wait = run(["wait", "--max", "25s"]);
    const note = "Please draw a card";
    await test.step("wake a long poll and a WebSocket on one Send", async () => {
      await expect
        .poll(
          async () => {
            const status = await page.request.get(url + "/api/status");
            return statusResponseSchema.parse(await status.json()).waiters;
          },
          { timeout: 12_000 },
        )
        .toBe(2);
      await sendNote(page, page, note, 420, 1);
      expect(await wait.finish()).toContain(note);
      await expect.poll(watch.stdout).toContain(note);
    });

    await mcp.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: [cli, "mcp", "--root", root],
        cwd: root,
        env,
        stderr: "ignore",
      }),
    );
    const read = await tool(mcp, "read_marks", { batch: 1 });
    const { batches } = marksResponseSchema.parse(read.data);
    const mark = batches[0]?.marks[0];
    if (!mark) throw new Error("Missing sent note");
    expect(mark.text).toBe(note);
    expect(mark.untrusted).toBeFalsy();
    expect(read.image?.mimeType).toBe("image/png");
    expect(read.image?.data.length).toBeGreaterThan(1000);

    const text = "Reply from MCP";
    const reply = await tool(mcp, "add_card", {
      text,
      reply_to: mark.id,
      at: { x: 660, y: 210 },
    });
    const { card, arrow } = cardsResponseSchema.parse(reply.data);
    expect(arrow).not.toBeNull();
    await expect(page.locator(`[data-shape-id="${card.id}"]`)).toContainText(
      text,
    );
    const png = await page.screenshot({
      path: join(root, "reply.png"),
      clip: { x: 325, y: 225, width: 96, height: 64 },
    });
    const upload = await tool(mcp, "add_image", {
      path: "reply.png",
      at: { x: 740, y: 495 },
    });
    const { image, asset } = imagesResponseSchema.parse(upload.data);
    expect(asset).toMatchObject({ mimeType: "image/png", w: 96, h: 64 });
    await expect(
      page.locator(`[data-shape-id="${image.id}"] img`),
    ).toHaveJSProperty("naturalWidth", 96);
    const resolved = await tool(mcp, "resolve_marks", {
      ids: [mark.id],
      resolution: "Answered",
    });
    expect(resolveResponseSchema.parse(resolved.data).resolved).toEqual([
      mark.id,
    ]);
    await expect(page.getByTestId("mark-resolved")).toHaveCount(1);

    await test.step("export the snapshot and original R2 bytes before unlinking", async () => {
      await run(["pull"]).finish();
      await run(["unlink"]).finish();
      expect(existsSync(link)).toBe(false);
      expect(await readdir(secrets)).toEqual([]);
      const snapshot = await readFile(join(local, "board.json"), "utf8");
      expect(snapshot).toContain(mark.id);
      expect(snapshot).toContain(text);
      expect(snapshot.includes(grant.token)).toBe(false);
      expect(await readFile(join(local, asset.src))).toEqual(png);
    });

    await expect(await revoke()).toBeOK();
    revoked = true;
    const status = await request.get(url + "/api/status", {
      headers: { authorization: `Bearer ${grant.token}` },
    });
    expect(status.status()).toBe(401);
    await expect.poll(watch.exitCode, { timeout: 10_000 }).toBe(1);
    expect(await watch.finish(1)).toMatch(/denied|refused/i);
  } finally {
    await mcp.close().catch(() => {});
    for (const child of running) child.kill();
    if (!revoked) await revoke().catch(() => {});
    await rm(tmp, { recursive: true, force: true, maxRetries: 3 });
  }
});
