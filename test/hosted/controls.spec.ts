import { expect, test } from "@playwright/test";
import { origin } from "./helpers";

test("owners create a board, share it, manage agent access and sign out", async ({
  page: owner,
  browser,
  request,
}) => {
  test.setTimeout(60_000);
  const me = await request.get(origin + "/api/me");
  expect(await me.json(), "Start local Wrangler with DEV_AUTH=1").toMatchObject(
    {
      devAuth: true,
    },
  );
  await owner.goto(origin);
  const signIn = owner.getByRole("link", { name: "Sign in locally" });
  await signIn.click();
  const name = `Controls ${crypto.randomUUID().slice(-8)}`;
  const input = owner.getByLabel("Board name");
  const create = owner.getByRole("button", { name: "Create board" });
  await input.fill("   ");
  await expect(create).toBeDisabled();
  await input.fill(name);
  await create.click();
  await expect(owner.getByRole("heading", { name })).toBeVisible();
  const board = owner.url();
  const path = new URL(board).pathname;
  expect(path).toMatch(/^\/b\/[\da-f-]+$/);

  const settings = owner.getByRole("button", { name: "Board settings" });
  const dialog = owner.getByRole("dialog", { name: "Board settings" });
  const close = dialog.getByRole("button", { name: "Close settings" });
  const done = dialog.getByRole("button", { name: "Done" });
  await settings.click();

  async function share(label: "View link" | "Edit link") {
    await dialog
      .getByRole("button", { name: `Create ${label.toLowerCase()}` })
      .click();
    const url = await dialog.getByLabel(label, { exact: true }).inputValue();
    expect(url.startsWith(board + "#share=")).toBe(true);
    await done.click();
    return url;
  }

  async function revoke(label: string) {
    const row = dialog.getByRole("listitem").filter({ hasText: label });
    await row.getByRole("button", { name: "Revoke" }).click();
    await row.getByRole("button", { name: "Confirm revoke" }).click();
    await expect(row).toHaveCount(0);
  }

  const guest = await browser.newPage();
  await guest.goto(await share("View link"));
  const login = `/auth/login?next=${encodeURIComponent(path)}`;
  await expect(
    guest.getByRole("link", { name: "Sign in locally" }),
  ).toHaveAttribute("href", login);
  await expect(guest).toHaveURL(board);
  // Redeem the pending link in this tab as a different local user.
  await guest.goto(origin + login + "&user=dev-guest");
  await expect(guest.getByText("View only", { exact: true })).toBeVisible();
  await expect(guest.getByTestId("send-marks")).toHaveCount(0);
  await guest.goto(await share("Edit link"));
  await expect(guest.getByTestId("send-marks")).toBeVisible();
  await expect(guest).toHaveURL(board);
  await expect(
    guest.getByRole("button", { name: "Board settings" }),
  ).toHaveCount(0);
  await revoke("View link");
  await revoke("Edit link");
  expect((await guest.request.get(board + "/api/access")).status()).toBe(403);
  await guest.close();

  await dialog.getByRole("button", { name: "Create agent token" }).click();
  const link = await dialog
    .getByLabel("Run in your repo", { exact: true })
    .inputValue();
  expect(link).toMatch(/^npx -y sidecanvas@\S+ link /);
  expect(link.endsWith(` link ${board}`)).toBe(true);
  const token = dialog.getByLabel("Agent token", { exact: true });
  const headers = { authorization: `Bearer ${await token.inputValue()}` };
  const status = () => request.get(board + "/api/status", { headers });
  await expect(await status()).toBeOK();
  await done.click();
  await expect(token).toHaveCount(0);
  await close.click();
  await settings.click();
  await expect(dialog.getByRole("listitem")).toContainText("Agent token");
  await expect(token).toHaveCount(0);
  await revoke("Agent token");
  expect((await status()).status()).toBe(401);
  await expect(dialog.getByText("No links or tokens yet.")).toBeVisible();
  await close.click();

  await owner.getByRole("button", { name: "Board options" }).click();
  await owner.getByRole("menuitem", { name: "Your boards" }).click();
  await expect(owner.getByRole("link", { name })).toHaveAttribute("href", path);
  await owner.getByRole("link", { name: "Account" }).click();
  await expect(owner.getByLabel("Shoo ID", { exact: true })).toHaveValue(
    "dev-owner",
  );
  await owner.getByRole("button", { name: "Sign out" }).click();
  await expect(signIn).toBeVisible();
  await owner.goto(board);
  await expect(signIn).toBeVisible();
});
