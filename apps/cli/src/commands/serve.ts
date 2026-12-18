import { findLiveServer, startServer } from "@sidecanvas/server/index";
import {
  DEFAULT_PORT,
  ENV,
  PORT_SCAN_COUNT,
} from "@sidecanvas/shared/constants";
import {
  type Command,
  optionsHelp,
  parseInteger,
  parseOptions,
  ROOT_OPTION,
} from "../args";
import { openBrowser } from "../browser";
import { boardUrl } from "../client";
import { resolveRoot } from "../discovery";
import { VERSION } from "../version";

const OPTIONS = {
  ...ROOT_OPTION,
  port: { type: "string" },
  open: { type: "boolean" },
  "tldraw-license-key": { type: "string" },
} as const;

export const serveCommand: Command = {
  summary: "Run the board server for this repo in the foreground.",
  usage: `Usage: sidecanvas serve [--port <n>] [--root <dir>] [--open] [--tldraw-license-key <key>]

Runs the board server (sync, HTTP API, web UI) on 127.0.0.1 and writes .sidecanvas/server.json.
The MCP server and \`sidecanvas wait\` start one in the background on their own when none runs.
Stops cleanly on Ctrl+C.

${optionsHelp([
  [
    "--port <n>",
    `Port to listen on. Default: ${ENV.port}, else the first free port from ${DEFAULT_PORT} to ${DEFAULT_PORT + PORT_SCAN_COUNT - 1}, else any free port.`,
  ],
  ["--open", "Open the board in your browser once it listens."],
  [
    "--tldraw-license-key <key>",
    `tldraw SDK license key, needed for production use. Default: ${ENV.licenseKey}.`,
  ],
])}`,
  async run(argv) {
    const values = parseOptions("serve", argv, OPTIONS);
    const root = resolveRoot(values.root);
    const port =
      values.port === undefined
        ? undefined
        : parseInteger(values.port, "--port", 1, 65535);
    const existing = await findLiveServer(root);
    if (existing !== null) {
      const url = `${boardUrl(existing.port)}/`;
      process.stdout.write(
        `sidecanvas is already running for ${root} at ${url} (pid ${existing.pid}).\n`,
      );
      if (values.open === true) openBrowser(url);
      return 0;
    }
    const server = await startServer({
      root,
      port,
      tldrawLicenseKey: values["tldraw-license-key"],
    });
    const url = `${server.url}/`;
    process.stdout.write(
      `sidecanvas ${VERSION}: board for ${root} at ${url}\n`,
    );
    if (values.open === true) openBrowser(url);
    return null;
  },
};
