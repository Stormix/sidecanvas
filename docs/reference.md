# Reference

The CLI, MCP tools, configuration and files, plus the local security model and troubleshooting. For setup, see [Agent setup](agents.md).

## CLI

One binary, `sidecanvas`, with these commands:

| Command | What it does |
| --- | --- |
| `sidecanvas link <board-url>` | Link this checkout to a hosted board. The token stays in user configuration. |
| `sidecanvas pull` | Download the linked snapshot and its images. This replaces the local board file. |
| `sidecanvas unlink` | Remove the local link and saved token. Revoke the token separately in Board settings. |
| `sidecanvas serve` | Runs the board server for the repo in the foreground. It serves the board UI, the live sync socket and the HTTP API on `127.0.0.1`, and writes `.sidecanvas/server.json`. |
| `sidecanvas mcp` | Runs the MCP server over stdio. Starts a background board server when none is running. |
| `sidecanvas open` | Prints the board's URL, starting the board server in the background if none is running. `--browser` also opens it in your default browser. |
| `sidecanvas wait` | Blocks until the next Send, prints a summary of the batch, and exits. Meant for an agent's background command: the agent handles the batch, then runs `wait` again. Without a cursor it resumes after the last batch the agent received, so no Send is missed between runs. |
| `sidecanvas watch` | Runs until stopped and prints one line per Send, starting from the current batch. The Claude Code plugin's monitor runs this. |
| `sidecanvas status` | Shows the board: item and mark counts, the agent's state, open tabs and waiting agents. |

Pass the tldraw license key with `--tldraw-license-key <key>` or the environment variable below.

### Environment variables

| Variable | Effect |
| --- | --- |
| `SIDECANVAS_ROOT` | The board's root directory, where `.sidecanvas/` lives. Without it (or `--root`), sidecanvas uses the nearest folder above the working directory that has a `.sidecanvas/` folder, else the nearest git checkout, else the working directory. Under Claude Code it starts that search from `CLAUDE_PROJECT_DIR`, so the MCP server, the plugin's monitor and `sidecanvas wait` all find the same board. |
| `SIDECANVAS_PORT` | Use this port for the board server, and fail if it's taken. Without it, the server tries 7420 to 7439, then lets the OS pick. |
| `SIDECANVAS_TLDRAW_LICENSE_KEY` | Your tldraw license key. The server hands it to the board tab at runtime. See [Licensing](../README.md#license). |
| `SIDECANVAS_EDITOR` | The editor `file_card` links open in: `vscode`, `cursor`, `zed` or `none`. Defaults to `vscode` on local boards and `none` on linked boards, so local paths aren't shared. |
| `OPENAI_API_KEY` / `GEMINI_API_KEY` | Your own key for `generate_image`, read by the MCP server process. OpenAI wins when both are set. |
| `SIDECANVAS_IMAGE_PROVIDER` / `SIDECANVAS_IMAGE_MODEL` | Force `openai` or `gemini`, or override the image model, for `generate_image`. |
| `SIDECANVAS_DEV_ORIGIN` | An extra origin the server trusts, for development with Vite (`http://localhost:5173`). Leave it unset otherwise. |

### Files

| Path | What it is |
| --- | --- |
| `.sidecanvas/remote.json` | Linked board URL and ID. Contains no token. |
| `.sidecanvas/board.json` | The board. Commit it if you want the board in the repo. |
| `.sidecanvas/assets/` | Images on the board, named by content hash. |
| `.sidecanvas/server.json` | The running server's port, pid and access token. It's deleted when the server exits cleanly. |
| `.sidecanvas/server.lock` | Held by the running server so two servers never write the same board. |
| `.sidecanvas/generated/` | Images made by `generate_image`, each with a JSON sidecar holding its prompt and provider. The board itself uses the copy in `assets/`. |
| `.sidecanvas/.gitignore` | Written by the server on first start. It keeps `server.json`, `server.lock`, `generated/` and temporary files out of git. |

## MCP tools

| Tool | What it does |
| --- | --- |
| `wait_for_marks({cursor?, timeout_s=50})` | Long-poll that returns the next batch, or `{status: 'timeout', hint}` after `timeout_s` seconds. Call it without a cursor: it resumes after the last batch the agent received. `timeout_s` is capped at 25 minutes locally and 50 seconds on hosted boards. |
| `read_marks({batch?, screenshot?})` | The open marks with their text, kind, bounds, targets and surroundings, plus one PNG of the batch's region when a board tab is open. |
| `get_board({bounds?, ids?, cursor?, limit?})` | A compact, paginated outline of the board: id, kind, author, text, bounds and links for each shape. Pass `nextCursor` back as `cursor` for the next page. |
| `screenshot({ids? or bounds?, padding?, max_edge?})` | A PNG of part of the board, taken by the open board tab. |
| `add_card({text, reply_to?, near?, at?, color?, width?})` | A ✦ agent card. With `reply_to`, it's placed beside that mark without overlapping anything and gets an arrow back to it. |
| `add_image({path or url, caption?, near?, reply_to?, width?})` | Copies an image into `.sidecanvas/assets` and puts it on the board, with an optional caption. Works with any image source: a render, a screenshot, a script's output, an image-generation tool. |
| `draw({shapes, group?})` | Up to 200 real, editable tldraw shapes in one call: pen strokes (`points`, `closed?`), lines and free arrows (`from`, `to`), rectangles and ellipses (`x, y, w, h`) and text. Each takes `color`, `size`, `dash` (default `draw`, hand-drawn), `fill` and `opacity`; `group` puts them in a titled frame. Use it instead of a rendered image for drawings and diagrams. |
| `connect({from, to, label?, color?})` | An arrow bound to both shapes. |
| `update_shape` / `move_shapes` / `delete_shapes` | Edit, move or delete shapes. These touch only the agent's own shapes unless the call passes `force`. |
| `group_section({title, ids, padding?})` | A labelled frame around related items, such as a row of options. |
| `resolve_marks({ids, resolution})` | Marks each mark resolved (✓) with a one-line note. Resolving again replaces the note. |
| `set_status({text?, thinking?, focus?})` | Narrates the work on the board. `focus` moves the agent's cursor to a shape, `text` is the current step (shown in its speech bubble and the header), and `thinking` adds a one-line reasoning note. Omitted fields keep their value. Called with no arguments, it clears the step and the agent goes idle. |
| `reply({replies: [{mark, text, resolution?}]})` | The fast path for plain answers: for each mark, moves the cursor there, adds a reply card with an arrow and resolves the mark, then goes idle. |
| `changes_since({cursor?})` | What the human did besides new marks: the agent's shapes they moved, resized, recolored, edited or deleted, and sent marks they edited, resolved or deleted. Without a cursor it covers the time since the agent's last turn. `wait_for_marks` adds the same list as `also_changed`. |
| `undo_reply({batch?})` | Removes every shape the agent created while answering a batch (default: the latest) and reopens the marks it resolved. Human shapes inside a removed frame stay on the page. |
| `file_card({path, lines?, note?, reply_to?, near?, at?, color?, width?})` | A card with a repo file's path, a highlighted snippet (40 lines by default, 200 at most) and an open-in-editor link. `SIDECANVAS_EDITOR` picks `vscode`, `cursor`, `zed` or `none`. |
| `diagram({nodes, edges?, layout?, at?, near?, title?})` | Lays out a graph in one call: each node becomes a card or a hand-drawn rect, ellipse or diamond sized to its text, and each edge an arrow bound to both ends. Layouts: `flow-right` (default), `flow-down`, `tree`, `mindmap`, `grid`. It never covers existing shapes; `title` frames it. Up to 100 nodes and 200 edges. |
| `arrange({ids, as, gap?, align?, columns?, force?})` | Tidies shapes into a `row`, `column`, `grid` or `tree` (from the arrows between them), moving into free space if needed. |
| `find_space({w, h, near?, side?, gap?})` | A free rectangle of that size beside `near` or beside all content. Use it before placing shapes at explicit coordinates. |
| `ask({question, options, multi?, reply_to?, near?, at?})` | A card with 2 to 8 clickable options. The human's click wakes `wait_for_marks` with an `answers` list, and the card shows the choice. |
| `checklist({title, items, near?, at?})` / `checklist_update({id, check?, uncheck?, add?})` | A checklist card with hand-drawn boxes, ticked by the agent as it works. The human's own ticks arrive in the next batch as `checklist`. |
| `embed({url, w?, h?, near?, at?, title?})` / `embed_refresh({id})` | A live page in a sandboxed frame: an https URL, a local dev server, or an HTML file in the repo served from `/repo/`. Hosted boards take https only. `embed_refresh` reloads it in every tab. |
| `export({format, frame? or ids? or bounds?, path?})` | Writes a region into the repo as `png` or `svg` (rendered by the open tab) or `md` (an outline in reading order). The default path is `docs/board/<slug>.<format>`. |
| `generate_image({prompt, size?, reply_to?, near?, at?, caption?, save_to?})` | Generates an image with the user's own `OPENAI_API_KEY` or `GEMINI_API_KEY` (set them in the MCP server's environment; `SIDECANVAS_IMAGE_PROVIDER` and `SIDECANVAS_IMAGE_MODEL` override the choice) and places it on the board. Saves the file and a JSON sidecar under `.sidecanvas/generated/` or `save_to`. Runs only in the local MCP process; hosted boards never generate images. |

Tools that place shapes return the new ids and bounds, so the agent can chain calls.

The board server also records each tool call on its own. Every successful write and every read of marks is added to the Activity timeline, the agent's cursor follows its writes, and each sent mark gets a numbered queue pin that goes from queued to working to ✓. The skill asks the agent to narrate on top of that: before each mark, `set_status({focus: <mark id>, text: "<short step>"})`, a `thinking` note or two while it reasons, then the reply and `resolve_marks` for that mark, and `set_status({})` when the batch is done.

## Security model

The local server limits access to the board on this machine. For hosted access and credentials, see [Security](../SECURITY.md).

- The board server binds to `127.0.0.1` only.
- Every request must have a `Host` of `127.0.0.1:<port>` or `localhost:<port>`, which blocks DNS rebinding. Requests that carry an `Origin` header, including WebSocket upgrades, must come from the board's own origin.
- The HTTP API and board images need either the token from `.sidecanvas/server.json` (a new random token on every start; the file is written with mode `0600` where the OS supports it) or the board page's session cookie (`HttpOnly`, `SameSite=Strict`).
- `add_image({path})` reads only files inside the repo or explicitly allowed directories (after following symlinks), and accepts only real PNG, JPEG, GIF and WebP files, checked by their bytes. SVG is refused because it can carry scripts. Uploads are capped at 25 MB.
- Agent tools can't change, move or delete your shapes unless the call passes `force`.

Anyone who can read `.sidecanvas/server.json` can use the board, so keep it out of version control. The `.gitignore` the server writes in `.sidecanvas/` already does.

## Troubleshooting

**No screenshots.** The board tab takes screenshots, so with no tab open, `read_marks` returns the marks without an image and says so, and `screenshot` fails with `no_tab`. Open the board and call the tool again.

**The agent doesn't react to Send.** Look at the header. `agent: idle` means nothing is waiting:

- Claude Code plugin: the monitor starts the first time the `sidecanvas` skill runs. Ask Claude to use the board, or run `/sidecanvas:sidecanvas`.
- Without the plugin: ask the agent to start waiting again (`sidecanvas wait` in the background, or `wait_for_marks`).
- Codex: check `tool_timeout_sec`. With the 60-second default, `wait_for_marks` calls fail before you press Send.

**Claude Code shows the server as pending.** Servers in a project `.mcp.json` need a one-time approval. If you dismissed the prompt, run `claude mcp reset-project-choices` and restart Claude Code.

**Port already in use.** Without `SIDECANVAS_PORT`, the server tries ports 7420 to 7439 and then any free port, and writes the one it got to `.sidecanvas/server.json`. With `SIDECANVAS_PORT` set, it fails when that port is taken. Clients always read the port from `server.json`.

**A stale `server.json`.** Clients check that the server it names is alive (same pid, health check passes) and ignore the file otherwise. You can delete it safely when no server is running.

**The canvas goes blank after five seconds.** tldraw's license check treats HTTPS on a non-loopback host, and production builds served on a `*.localhost` hostname, as production, and blanks the editor without a key. Open the board at `http://127.0.0.1:<port>/` or `http://localhost:<port>/`, the URLs sidecanvas serves.

**Windows.**

- `npx` works as an MCP `command` in Claude Code on native Windows, no `cmd /c` wrapper needed. If Codex or another client reports that it can't start `npx`, use `command = "cmd"` with `args = ["/c", "npx", "-y", "sidecanvas@0.1.0", "mcp"]`. <!-- x-release-please-version -->
- The MCP server starts the board server through a short-lived launcher process, so the board server's parent has already exited. When Claude Code ends the MCP server's process tree, the board keeps running. Its error output goes to `sidecanvas-spawn-<hash>.log` in your temp folder.
- Send's shortcut is `Ctrl+Enter` on Windows and Linux.

**`npm warn EBADENGINE` or a crash on start.** sidecanvas needs Node 24 or later. Check with `node --version`, and make sure the `node` on your agent's `PATH` is the same one.

**The first start is slow.** The first `npx -y sidecanvas@0.1.0` downloads the package, one file with no dependencies. Later runs use the npm cache. To skip the download, install it globally with <!-- x-release-please-version -->
`npm install -g sidecanvas@0.1.0` and use `sidecanvas` as the command. <!-- x-release-please-version -->
