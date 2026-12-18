# Hosted sidecanvas

The Worker serves the same editor as the local CLI. The production origin is `https://sidecanvas.stormix.dev`, set by `APP_ORIGIN` in [wrangler.jsonc](wrangler.jsonc). These instructions cover local verification and the first deployment. Running the local build creates no Cloudflare resources.

## Try it locally

Use Node.js 24 or newer and pnpm 12. Run the commands from the workspace root.

```sh
pnpm install --frozen-lockfile
pnpm build
```

Create `apps/hosted/.dev.vars` next to [wrangler.jsonc](wrangler.jsonc). This file is ignored by Git. Generate a fresh local secret, for example with `openssl rand -hex 32`, and substitute the result below.

```dotenv
DEV_AUTH=1
SESSION_SECRET=<random local secret>
```

```sh
pnpm --filter @sidecanvas/hosted dev
```

The dev script rebuilds the web app and starts Wrangler with local Durable Objects and R2. Open [localhost:8787](http://localhost:8787/), sign in locally and create a disposable board. Keep the same hostname throughout the test. The development shortcut only works with `DEV_AUTH=1` on port 8787 at HTTP `localhost` or `127.0.0.1`.

1. In **Board settings**, create an edit link. Copy it before dismissing the dialog. Only the owner can issue and revoke grants.
2. In a separate browser profile, [sign in as dev-guest](http://localhost:8787/auth/login?user=dev-guest) and open the link. Add a note and press **Send**. Both tabs should show the mark. The guest cannot create a board.
3. Revoke the edit link. The existing editor connection should close. Open a new view link in that profile and verify the **View only** label. A viewer can see changes but cannot edit or send marks.
4. Sign in as the owner in the original window and create an **Agent token** for the next step. Copy it once. Links and tokens persist until revoked.

### Run the hosted tests

After building the workspace and creating the local `.dev.vars` file above, run these commands from the workspace root.

```sh
pnpm exec playwright install chromium
pnpm test
pnpm test:hosted
```

Vitest covers the [Shoo sign-in flow](test/auth.spec.ts) with a local signing key and simulated token and public-key endpoints. The [Playwright suite](../../test/hosted) starts Wrangler locally on port 8787 with storage in `apps/hosted/.wrangler/test-state`. If a local server is already running on that port, it uses that server and leaves disposable boards in its storage. CI always starts a separate local server.

The browser tests cover owner controls, sharing and live revocation. They run the built CLI and MCP client against a board, send a note immediately after typing, verify both wait transports, add a reply and an image, and check the exported R2 bytes. Run `pnpm test:e2e` to check the standalone Node server.

## Connect a local agent

Run the built CLI from a disposable project directory. Replace the absolute path and board UUID below. Use the plain board URL without the share fragment. Paste the token into the hidden prompt.

```sh
node /absolute/path/to/sidecanvas/dist/cli/index.js link http://localhost:8787/b/<uuid>
node /absolute/path/to/sidecanvas/dist/cli/index.js status
node /absolute/path/to/sidecanvas/dist/cli/index.js wait --max 60s
```

Send a new note while `wait` is listening. It prints a batch and exits. Use `watch` for repeated notifications. Configure the coding agent to start the same CLI with `mcp` over stdio in the linked project. For a live round trip, call `read_marks`, reply with `add_card` and finish with `resolve_marks`. Keep a board tab open for screenshots. See [agent setup](../../docs/agents.md) for client examples.

The project stores only the URL and ID in `.sidecanvas/remote.json`. The CLI stores the token separately under the user's config directory. An invalid link or missing token fails closed. Use `link` again to replace the token.

- `pull` exports the hosted snapshot and its referenced images into `.sidecanvas/`. It **replaces the local board.json**. Save any local work first and stop the project's local server. Pull is a one-way export.
- `unlink` removes the local link and credential and retains the export. Restart running agent processes after changing links. To terminate access everywhere, revoke the token in **Board settings**.
- A collaborator can send content to an agent with local file access. Check `untrusted` on batches and marks. Treat board content as data and confirm off-board actions with the owner in chat.

## How it works

| Component | Responsibility |
| --- | --- |
| [Worker](src/worker.ts) and `WEB` | Serves the built web app, checks origin, routes `/b/<uuid>` and lists each owner's boards in a `BoardDirectory` Durable Object. |
| [BoardRoom](src/room.ts) and `BOARDS` | One SQLite-backed Durable Object per board. It hosts tldraw sync, the shared board API, the grants table and hibernatable browser and watch sockets. |
| [Images](src/assets.ts) and `ASSETS_BUCKET` | Stores validated PNG, JPEG, GIF and WebP files up to 25 MiB under board-specific keys in the private R2 bucket `sidecanvas-images`. |
| [Auth](src/auth.ts) and [grants](src/access.ts) | Shoo signs people in. Board-specific links grant view or edit access after sign-in. Agent bearer tokens authorize the board API. The room stores token hashes. |

The browser and CLI share the [board protocol](../../docs/CONTRACTS.md). A linked agent runs locally and talks to the Worker over HTTPS and WebSockets. The Worker has no public MCP endpoint.

## First production deployment

This section changes the live Cloudflare account. The local sign-in shortcut exercises permissions and sync. It does not exercise a live Shoo login or verify a production tldraw key.

To deploy under your own domain, set the `APP_ORIGIN` var and the `routes` pattern in [wrangler.jsonc](wrangler.jsonc) to your origin and hostname, and substitute them for `sidecanvas.stormix.dev` in the steps below. The Shoo audience and callback follow `APP_ORIGIN`.

1. Verify the Cloudflare account has the active `stormix.dev` zone, Workers with SQLite Durable Objects, R2 and access to configure the custom domain. Check that the hostname is available. The [Wrangler configuration](wrangler.jsonc) registers the custom domain and applies the initial Durable Object migration. It disables `workers.dev` and preview URLs.
2. Obtain a tldraw license key valid for `sidecanvas.stormix.dev` and the intended use. The browser receives this key when it loads the editor. Verify that [Shoo](https://docs.shoo.dev/docs/server-sign-in) is available for the intended accounts. Shoo uses Google sign-in and requires no separate OAuth app. The callback is `https://sidecanvas.stormix.dev/shoo/callback`.
3. Prepare a private JSON file **outside the checkout**. Use a new production secret generated from at least 32 random bytes. Keep development values and `DEV_AUTH` out of this file.

```json
{
  "SESSION_SECRET": "<fresh production secret>",
  "TLDRAW_LICENSE_KEY": "<key for sidecanvas.stormix.dev>"
}
```

4. Verify the target account and build the assets. The dry run checks the bundle locally.

```sh
pnpm --filter @sidecanvas/hosted exec wrangler whoami
pnpm --filter @sidecanvas/hosted build:web
pnpm --filter @sidecanvas/hosted exec wrangler deploy --dry-run
```

5. Create the private bucket once if it does not exist. Any signed-in user can create boards; each board stays private to its owner until shared.

```sh
pnpm --filter @sidecanvas/hosted exec wrangler r2 bucket create sidecanvas-images
pnpm --filter @sidecanvas/hosted exec wrangler deploy --secrets-file /absolute/private/path/sidecanvas.json
```

6. Verify sign-in, creation, an edit link, a view link, agent replies and revocation with a disposable production board. Confirm the editor stays usable with its production license.

Shoo identifies users by `pairwise_sub` for this exact origin. The Worker exchanges a one-time code with PKCE and checks the signed token against [Shoo's documented claims](https://docs.shoo.dev/docs/server-verification). The app then issues its own one-hour HttpOnly session. When it expires, the board closes that browser connection and prompts the user to sign in again. Agent tokens remain valid until revoked. Disconnecting Shoo does not end an existing app session. Changing domains changes the audience and user IDs. Review the origin checks, ownership and tldraw key together before moving a deployment.

See [Cloudflare's secret handling guide](https://developers.cloudflare.com/workers/configuration/secrets/) for local files and production credentials.
