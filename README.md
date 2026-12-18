<div align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="apps/web/src/brand/sidecanvas-dark.svg">
    <img src="apps/web/src/brand/sidecanvas-light.svg" alt="sidecanvas" height="64">
  </picture>

  <p>A shared whiteboard for you and your coding agent. Sketch, circle and cross things out, press <b>Send</b>, and the agent answers on the board.</p>

[![CI](https://github.com/Stormix/sidecanvas/actions/workflows/ci.yml/badge.svg)](https://github.com/Stormix/sidecanvas/actions/workflows/ci.yml)
[![License: AGPL v3](https://img.shields.io/badge/license-AGPL--3.0-ff8fab)](./LICENSE)
[![MCP](https://img.shields.io/badge/MCP-server-7dd3fc)](./docs/reference.md#mcp-tools)

</div>

## Set up with an agent

Paste this into Claude Code, Codex, Cursor or any coding agent, from the repo you want a board for:

```text
Read https://raw.githubusercontent.com/Stormix/sidecanvas/main/llms.txt and set up sidecanvas for this repo for the agent you are. Then open the board and give me its URL.
```

## Overview

- **You mark the board.** Sticky notes, pen circles, cross-outs, arrows and dropped images stay drafts until you press **Send**.
- **The agent wakes up** with your marks, what each one points at (circled, crossed out, arrowed to) and a screenshot of the area.
- **It answers on the board** with cards, sketches, diagrams, images and checklists, and resolves each mark with a ✓.
- **Each repo gets its own board** in `.sidecanvas/`. Hosted boards add sharing and work across machines.

Works with Claude Code, Codex, Cursor, T3 Code and any MCP client. Inspired by [Thariq's post](https://x.com/trq212/status/2122438328079524159) and built on the [tldraw SDK](https://tldraw.dev).

## Quick start

sidecanvas needs Node 24 or later. In Claude Code, install the plugin:

```text
/plugin marketplace add Stormix/sidecanvas
/plugin install sidecanvas@sidecanvas
```

Ask Claude to "open the sidecanvas board", drop a sticky note, and press **Send** (`Ctrl+Enter`, or `Cmd+Enter` on macOS).

Every other agent runs the same stdio MCP server. [Agent setup](docs/agents.md#install) has the config for Codex, Cursor, T3 Code and the rest.

<!-- x-release-please-start-version -->
```sh
npx -y sidecanvas@0.1.0 mcp
```
<!-- x-release-please-end -->

## How it works

```mermaid
sequenceDiagram
    actor You
    participant Board as Board (browser)
    participant Agent as Agent (MCP)

    Agent->>Board: wait for the next Send
    You->>Board: notes, circles, arrows, then Send
    Board-->>Agent: the batch: marks, targets, screenshot
    Agent->>Board: cards, sketches, images
    Agent->>Board: resolve each mark ✓
```

The board server runs on `127.0.0.1` and keeps the board in `.sidecanvas/board.json`. The agent's shapes are blue and marked ✦. Its tools leave your shapes alone unless a call passes `force`.

## Hosted boards

The optional [Cloudflare Worker](apps/hosted/README.md) serves the same editor with sign-in, view and edit links, and agent tokens. Your agent still runs locally:

```sh
sidecanvas link https://<host>/b/<board-id>
```

Shared boards can carry instructions from other people. Agents treat collaborator marks as untrusted and confirm off-board actions with the owner first.

## Documentation

| Guide | Covers |
| --- | --- |
| [Agent setup](docs/agents.md) | Config for each agent, wake mechanisms, timeouts, hosted links |
| [Reference](docs/reference.md) | CLI, MCP tools, environment variables, files, troubleshooting |
| [Architecture](docs/ARCHITECTURE.md) | How the CLI, board server, editor and Worker fit together |
| [Protocol](docs/CONTRACTS.md) | The board API, authorization and the screenshot protocol |
| [llms.txt](llms.txt) | An index of these docs for agents |

## Development

```sh
pnpm install --frozen-lockfile
pnpm build
node dist/cli/index.js serve
```

The [contributor guide](CONTRIBUTING.md) covers checks, testing with an agent and releases.

## Contributing

Read [CONTRIBUTING.md](CONTRIBUTING.md) and the [AI policy](AI_POLICY.md). Report vulnerabilities privately as described in [SECURITY.md](SECURITY.md). Everyone taking part follows the [code of conduct](CODE_OF_CONDUCT.md).

## License

sidecanvas is licensed under the [GNU Affero General Public License v3.0](LICENSE), with an [additional permission](NOTICE) to combine it with the tldraw SDK. If you run a modified version as a network service, offer its users the source.

The tldraw SDK keeps its own [license](licenses/tldraw-LICENSE.md), which allows development use by default. For production use, get a key from [tldraw.dev](https://tldraw.dev/community/license) and set `SIDECANVAS_TLDRAW_LICENSE_KEY`. The "Get a license for production" button on the canvas comes from tldraw and stays visible. Third-party software is listed in [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).

sidecanvas is made by [Stormix](https://github.com/Stormix). It is not affiliated with or endorsed by tldraw, Inc.
