import { findLiveServer } from "@sidecanvas/server/index";
import {
  type AgentActivity,
  API,
  type QueueStatus,
  type StatusResponse,
} from "@sidecanvas/shared/api";
import { type Command, optionsHelp, parseOptions, ROOT_OPTION } from "../args";
import { openBrowser } from "../browser";
import { BoardClient } from "../client";
import { connectBoard, resolveRoot } from "../discovery";
import { remoteInfo } from "../remote";

const STATUS_OPTIONS = { ...ROOT_OPTION, json: { type: "boolean" } } as const;

export const statusCommand: Command = {
  summary:
    "Show whether the board server runs, its URL, marks and agent state.",
  usage: `Usage: sidecanvas status [--json] [--root <dir>]

Prints the board URL, mark counts, the agent state with its focus, last action and mark queue,
and connected tabs. Never starts a server.

${optionsHelp([["--json", 'Print JSON: {"running": false, "root"} or {"running": true, "url", ...status, activity}.']])}

Exit codes: 0 running, 1 not running or error.`,
  async run(argv) {
    const values = parseOptions("status", argv, STATUS_OPTIONS);
    const root = resolveRoot(values.root);
    const info = (await remoteInfo(root)) ?? (await findLiveServer(root));
    if (info === null) {
      process.stdout.write(
        values.json === true
          ? `${JSON.stringify({ running: false, root })}\n`
          : `No board server is running for ${root}. Start one with \`sidecanvas serve\`.\n`,
      );
      return 1;
    }
    const client = new BoardClient(info);
    const [status, { activity }] = await Promise.all([
      client.request(API.status),
      client.request(API.activity),
    ]);
    const url = client.browserUrl;
    const local =
      "port" in info ? { pid: info.pid, version: info.version } : undefined;
    process.stdout.write(
      values.json === true
        ? `${JSON.stringify({ running: true, url, ...local, ...status, activity })}\n`
        : `${describeStatus(status, activity, url, local)}\n`,
    );
    return 0;
  },
};

function describeQueue(queue: AgentActivity["queue"]): string {
  if (queue.length === 0) return "empty";
  const count = (status: QueueStatus) =>
    queue.filter((item) => item.status === status).length;
  return `${count("queued")} queued, ${count("working")} working, ${count("done")} done`;
}

function describeStatus(
  status: StatusResponse,
  activity: AgentActivity,
  url: string,
  local?: { version: string; pid: number },
): string {
  const { counts, agent } = status;
  const agentLine =
    agent.text === null ? agent.state : `${agent.state}: ${agent.text}`;
  const focus = activity.focus === null ? "" : ` (at ${activity.focus})`;
  const last = activity.actions.at(-1);
  return [
    `sidecanvas ${local?.version ?? "hosted"}: board "${status.board.name}" (${status.board.root})`,
    `url      ${url}${local ? ` (pid ${local.pid})` : ""}`,
    `agent    ${agentLine}${focus}`,
    `last     ${last === undefined ? "no actions yet" : `${last.tool}: ${last.summary}`}`,
    `queue    ${describeQueue(activity.queue)}`,
    `marks    ${counts.marks.draft} draft, ${counts.marks.open} open, ${counts.marks.resolved} resolved`,
    `items    ${counts.items} (${counts.human} human, ${counts.agent} agent)`,
    `batches  newest ${status.cursor}, delivered ${status.delivered}`,
    `tabs     ${status.tabs} open, ${status.waiters} agent wait(s)`,
  ].join("\n");
}

const OPEN_OPTIONS = { ...ROOT_OPTION, browser: { type: "boolean" } } as const;

export const openCommand: Command = {
  summary:
    "Print the board URL (starting the server if needed); --browser opens it.",
  usage: `Usage: sidecanvas open [--browser] [--root <dir>]

Prints the linked board URL or starts a local board in the background if needed. Open the
URL in any browser, or in T3 Code's preview tab.

${optionsHelp([["--browser", "Also open it in the default browser."]])}`,
  async run(argv) {
    const values = parseOptions("open", argv, OPEN_OPTIONS);
    const client = await connectBoard(resolveRoot(values.root), {
      spawnIfMissing: true,
    });
    const url = client.browserUrl;
    process.stdout.write(`${url}\n`);
    if (values.browser === true) openBrowser(url);
    return 0;
  },
};
