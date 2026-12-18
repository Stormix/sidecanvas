# Architecture

The browser and the agent share one tldraw room. Each human edits through tldraw sync. The agent runs `sidecanvas mcp` locally and uses the board's HTTP API. The CLI chooses the linked board, if present, before looking for a local server.

| | Local | Hosted |
| --- | --- | --- |
| Board address | `http://127.0.0.1:<port>` | `https://sidecanvas.stormix.dev/b/<uuid>` |
| Process | One Node server per project | Worker and a `BoardRoom` Durable Object per board |
| Room storage | `InMemorySyncStorage` with snapshots in `.sidecanvas/board.json` | `SQLiteSyncStorage` inside the board's Durable Object |
| Images | `.sidecanvas/assets/` | Private R2 objects under `<uuid>/` |
| Browser | Local session cookie and `/sync` | Shoo session, room permissions and `/b/<uuid>/sync` |
| Agent | Bearer token from `.sidecanvas/server.json` | Owner-issued board token in the user's config directory |
| Notifications | HTTP long polling | HTTP long polling for `wait` and MCP, WebSocket for `watch` |

Hosted development runs at `http://localhost:8787`. See [the Worker guide](../apps/hosted/README.md) for local setup, access controls and deployment.

## Workspace

| Directory | Responsibility |
| --- | --- |
| [packages/shared/src](../packages/shared/src) | HTTP schemas, mark metadata, record builders, the agent card, geometry and layout. Shared by the browser, Node and the Worker. |
| [packages/server/src](../packages/server/src) | The board, editor, queue, activity and screenshot bridge. [board-api.ts](../packages/server/src/board-api.ts) holds common handlers. [routes.ts](../packages/server/src/routes.ts) adapts Node HTTP, local security, files and assets. |
| [apps/web/src](../apps/web/src) | React, tldraw, the agent cursor and activity panel, Send, screenshots and hosted account and sharing controls. |
| [apps/hosted/src](../apps/hosted/src) | Worker routing, Shoo, board directories, access grants, SQLite-backed rooms and R2. |
| [apps/cli/src](../apps/cli/src) | Commands, server discovery, remote links, HTTP client and [MCP tools](../apps/cli/src/mcp). |
| [plugin](../plugin) | Claude Code plugin, inline monitor, MCP config and skill. |
| [tools/typescript-config](../tools/typescript-config) | Shared compiler settings in [base.json](../tools/typescript-config/base.json). |

The pnpm workspace uses Turborepo for builds and type checks. Run `pnpm build` at the root. Vite builds the editor in `apps/web/dist`. The workspace assembles the CLI at `dist/cli/index.js` and its editor at `dist/web`. The Worker serves the Vite build directly. Web bundles live under `/_app/` so `/assets/` stays available for board images. Fonts, icons and translations come from `@tldraw/assets`. Keep all tldraw package versions aligned in the pnpm catalog.

For the local development loop, set `SIDECANVAS_DEV_ORIGIN=http://localhost:5173` for `pnpm dev:server`, then run `pnpm dev` in another terminal. Vite proxies sync, API and asset requests to the local server. The default port is 7420. If you change it, give both processes the same `SIDECANVAS_PORT`.

## How a Send travels

1. The browser tags new human shapes and marks eligible ones as drafts. Changes sync over the board WebSocket. A hosted room checks write access and tracks collaborator edits on the server.
2. **Send** posts the visible draft IDs to `/api/send` under the board address. The queue briefly waits for missing drafts, then opens every draft in storage and records the batch and reportable deletions in the document metadata.
3. The queue wakes pending waits. A hosted room also pushes batches to watchers. The agent calls `read_marks` for the latest text, bounds and targets. It checks the trust flags before acting on shared content.
4. For a screenshot, the server sends a custom sync message to a connected tab. The tab calls `editor.toImage` and posts the PNG back. Without a responding tab, the agent can still use the structured marks.
5. The agent replies through the board API. The editor validates each tldraw record before a storage transaction. The room broadcasts the changes to connected tabs. `resolve_marks` updates the mark and the tab draws a check.

## Lifetime and persistence

**Local boards.** The server binds to loopback and checks Host and Origin. When a command needs a missing server, a short-lived launcher starts it detached. That keeps the MCP stdio stream clean and lets the board survive the client closing its process tree on Windows.

**Hosted boards.** A `BoardDirectory` object records each owner's list. The board room owns membership and grants. It keeps sync session snapshots in SQLite so hibernating WebSockets can resume. Session cookies identify people. Separate per-board tokens authorize agent requests. A revoked grant ends its live connections. Agent activities are in memory and can reset when the room restarts.

**Exports.** `sidecanvas pull` downloads a room snapshot and referenced images, verifies the assets and replaces the local snapshot under the board lock. `unlink` removes the local connection and keeps the export. Changes to the local copy stay local.

## Checks and packaging

Run `pnpm check` for Oxlint and Oxfmt, `pnpm check-types` for TypeScript, and `pnpm test` for Vitest tests in `packages/shared/src/tests/*.spec.ts`. After `pnpm build`, run `pnpm test:e2e` with Playwright's Chromium installed. Use `pnpm pack:cli` to prepare `dist/npm/sidecanvas.tgz`. See [contributing](../CONTRIBUTING.md) and [releasing](RELEASING.md).

[The protocol reference](CONTRACTS.md) covers authorship, trust, cursors, authorization, error codes and the screenshot protocol.
