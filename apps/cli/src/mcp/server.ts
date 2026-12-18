import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { BoardConnection } from "../connection";
import { errorMessage } from "../errors";
import { VERSION } from "../version";
import { APP_NAME } from "@sidecanvas/shared/constants";
import { SERVER_INSTRUCTIONS } from "./instructions";
import { registerTools } from "./tools";

function log(message: string): void {
  process.stderr.write(`sidecanvas mcp: ${message}\n`);
}

/**
 * Serves the sidecanvas tools over stdio. stdout carries MCP frames only; logs go to stderr. The
 * board server is discovered (or started detached) on the first tool call, not at startup, so a
 * session that never uses the board never creates one.
 */
export async function runMcpServer(root: string): Promise<void> {
  const server = new McpServer(
    { name: APP_NAME, title: "sidecanvas board", version: VERSION },
    { instructions: SERVER_INSTRUCTIONS },
  );
  registerTools(server, new BoardConnection(root, true));

  const transport = new StdioServerTransport();
  // oxlint-disable-next-line unicorn/prefer-add-event-listener -- MCP transports expose onerror, not EventTarget.
  transport.onerror = (error) => log(`transport error: ${error.message}`);

  let closing = false;
  const shutdown = (why: string) => {
    if (closing) return;
    closing = true;
    log(`stopping (${why})`);
    server
      .close()
      .catch((error: unknown) => log(`close failed: ${errorMessage(error)}`))
      .finally(() => process.exit(0));
  };
  process.stdin.once("end", () => shutdown("stdin closed"));
  process.once("SIGINT", () => shutdown("SIGINT"));
  process.once("SIGTERM", () => shutdown("SIGTERM"));

  await server.connect(transport);
  log(`ready (board root ${root})`);
}
