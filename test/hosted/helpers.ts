import { expect, type Page } from "@playwright/test";
import * as z from "zod";

export const origin = "http://localhost:8787";
export const headers = { origin };
export const viewport = { width: 1440, height: 900 };
export const boardSchema = z.object({ id: z.uuid() });
export const grantSchema = boardSchema.extend({ token: z.string().min(1) });

export async function signIn(page: Page, user: "dev-owner" | "dev-guest") {
  const login = await page.request.get(`${origin}/auth/login?user=${user}`, {
    maxRedirects: 0,
  });
  expect(login.status(), "Start local Wrangler with DEV_AUTH=1").toBe(303);
  const me = await page.request.get(origin + "/api/me");
  expect(await me.json()).toMatchObject({
    id: user,
    canCreate: true,
  });
}

export async function sendNote(
  page: Page,
  peer: Page,
  text: string,
  x: number,
  batch: number,
) {
  await page.bringToFront();
  await page.getByTestId("tools.note").click();
  await page.mouse.click(x, 300);
  // tldraw finishes mounting its rich-text editor after the note receives focus.
  await page.locator('[contenteditable="true"]:focus').waitFor();
  await page.evaluate(
    () =>
      new Promise<void>((done) =>
        requestAnimationFrame(() => requestAnimationFrame(() => done())),
      ),
  );
  await page.keyboard.type(text, { delay: 35 });
  await page.keyboard.press("Escape");
  await expect(peer.getByTestId("mark-draft")).toHaveCount(1);
  await expect(
    peer.locator(".tl-shape").filter({ hasText: text }).first(),
  ).toBeVisible();
  await expect(page.getByTestId("send-marks")).toBeEnabled();
  if (batch === 1) await page.keyboard.press("Control+Enter");
  else await page.getByTestId("send-marks").click();
  await expect(peer.getByTestId("mark-pin")).toHaveCount(batch);
}
