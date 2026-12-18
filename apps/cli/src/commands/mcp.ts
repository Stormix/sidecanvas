import { runMcpServer } from "../mcp/server";
import { type Command, optionsHelp, parseOptions, ROOT_OPTION } from "../args";
import { resolveRoot } from "../discovery";

export const mcpCommand: Command = {
  summary: "Run the MCP server on stdio (for Claude Code, Codex, Cursor, ...).",
  usage: `Usage: sidecanvas mcp [--root <dir>]

Serves the sidecanvas board tools over stdio. generate_image needs OPENAI_API_KEY or
GEMINI_API_KEY in this process's environment. Uses this checkout's linked board if present.
Otherwise, the first tool call starts a local board if necessary. The local board keeps
running after MCP exits.

${optionsHelp([])}`,
  async run(argv) {
    const values = parseOptions("mcp", argv, ROOT_OPTION);
    await runMcpServer(resolveRoot(values.root));
    return null;
  },
};
