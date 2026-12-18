import { expect, test } from "@playwright/test";
import {
  cardsResponseSchema,
  marksResponseSchema,
  resolveResponseSchema,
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

test("hosted boards sync, flag collaborators and revoke live access", async ({
  page: owner,
  browser,
  request,
}) => {
  test.setTimeout(60_000);
  const guest = await browser.newPage({ viewport });
  await signIn(owner, "dev-owner");
  await signIn(guest, "dev-guest");
  const create = { headers, data: { name: "Hosted regression" } };
  expect(
    (await guest.request.post(origin + "/api/boards", create)).status(),
  ).toBe(201);
  const board = await owner.request.post(origin + "/api/boards", create);
  await expect(board).toBeOK();
  const url = `${origin}/b/${boardSchema.parse(await board.json()).id}`;
  const api = url + "/api";
  const grants = api + "/grants";
  expect((await guest.request.get(api + "/access")).status()).toBe(403);

  async function grant(role: "agent" | "edit" | "view") {
    const issued = await owner.request.post(grants, {
      headers,
      data: { role },
    });
    await expect(issued).toBeOK();
    return grantSchema.parse(await issued.json());
  }

  async function share(role: "edit" | "view") {
    const { id, token } = await grant(role);
    const socket = guest.waitForEvent("websocket", (ws) =>
      new URL(ws.url()).pathname.endsWith("/sync"),
    );
    await guest.goto(url + "#share=" + token);
    await expect(guest.locator(".tl-canvas")).toBeVisible();
    await expect(guest).toHaveURL(url);
    const ws = await socket;
    return async () => {
      expect(ws.isClosed()).toBe(false);
      await expect(
        await owner.request.delete(grants + "/" + id, { headers }),
      ).toBeOK();
      await expect.poll(() => ws.isClosed()).toBe(true);
      await expect(guest.getByRole("alert")).toContainText(
        "Board access changed",
      );
      expect((await guest.request.get(api + "/access")).status()).toBe(403);
      const retry = await guest.request.post(api + "/join", {
        headers,
        data: { token },
      });
      expect(retry.status()).toBe(403);
      await guest.goto("about:blank");
    };
  }

  await owner.goto(url);
  await expect(owner.locator(".tl-canvas")).toBeVisible();
  const connect = owner.getByTestId("connect-agent");
  await expect(connect).toContainText(`link ${url}`);
  await expect(
    connect.getByRole("button", { name: "Create agent token" }),
  ).toBeVisible();
  const revokeEdit = await share("edit");
  expect((await guest.request.get(grants)).status()).toBe(403);
  await sendNote(owner, guest, "Owner note", 440, 1);
  await sendNote(guest, owner, "Guest note", 930, 2);

  const agent = await grant("agent");
  const auth = { authorization: `Bearer ${agent.token}` };
  const read = await request.get(api + "/marks", { headers: auth });
  await expect(read).toBeOK();
  await expect(connect).toHaveCount(0);
  const { batches } = marksResponseSchema.parse(await read.json());
  expect(batches).toHaveLength(2);
  const [first, second] = batches;
  expect(first?.untrusted).toBeFalsy();
  expect(second?.untrusted).toBe(true);
  const marks = batches.flatMap((b) => b.marks);
  expect(marks.map((mark) => mark.text)).toEqual(["Owner note", "Guest note"]);
  expect(marks[0]?.untrusted).toBeFalsy();
  expect(marks[1]?.untrusted).toBe(true);
  const text = "Both notes received";
  const reply = await request.post(api + "/cards", {
    headers: auth,
    data: { text, replyTo: marks[0]?.id, at: { x: 550, y: 540 } },
  });
  const { card, arrow } = cardsResponseSchema.parse(await reply.json());
  expect(arrow).not.toBeNull();
  const ids = marks.map((mark) => mark.id);
  const resolve = await request.post(api + "/resolve", {
    headers: auth,
    data: { ids, resolution: "Answered" },
  });
  expect(resolveResponseSchema.parse(await resolve.json()).resolved).toEqual(
    ids,
  );
  for (const page of [owner, guest]) {
    await expect(page.locator(`[data-shape-id="${card.id}"]`)).toContainText(
      text,
    );
    await expect(page.getByTestId("mark-resolved")).toHaveCount(2);
  }

  await revokeEdit();
  const revokeView = await share("view");
  await expect(guest.getByText("View only", { exact: true })).toBeVisible();
  await expect(guest.getByTestId("connect-agent")).toHaveCount(0);
  await expect(guest.getByTestId("send-marks")).toHaveCount(0);
  const denied = await guest.request.post(api + "/send", {
    headers,
    data: { draftIds: [] },
  });
  expect(denied.status()).toBe(403);
  await revokeView();
  await expect(
    await owner.request.delete(grants + "/" + agent.id, { headers }),
  ).toBeOK();
  expect((await request.get(api + "/marks", { headers: auth })).status()).toBe(
    401,
  );
  await guest.close();
});
