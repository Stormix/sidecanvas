import type { Command } from "./args";
import { mcpCommand } from "./commands/mcp";
import { linkCommand, pullCommand, unlinkCommand } from "./commands/remote";
import { serveCommand } from "./commands/serve";
import { openCommand, statusCommand } from "./commands/status";
import { waitCommand } from "./commands/wait";
import { watchCommand } from "./commands/watch";
import { BoardApiError, CliError, errorMessage } from "./errors";
import { VERSION } from "./version";

const COMMANDS = new Map<string, Command>([
  ["serve", serveCommand],
  ["mcp", mcpCommand],
  ["wait", waitCommand],
  ["watch", watchCommand],
  ["status", statusCommand],
  ["open", openCommand],
  ["link", linkCommand],
  ["unlink", unlinkCommand],
  ["pull", pullCommand],
]);

function generalUsage(): string {
  const width =
    Math.max(...Array.from(COMMANDS.keys(), (name) => name.length)) + 2;
  const commands = Array.from(
    COMMANDS,
    ([name, command]) => `  ${name.padEnd(width)}${command.summary}`,
  ).join("\n");
  return `sidecanvas ${VERSION}: a shared canvas where you and your coding agent leave marks, reply and resolve them.

Usage: sidecanvas <command> [options]

Commands:
${commands}

Run \`sidecanvas <command> --help\` for a command's options. \`sidecanvas --version\` prints the version.`;
}

function isHelpFlag(arg: string): boolean {
  return arg === "--help" || arg === "-h";
}

async function main(argv: string[]): Promise<number | null> {
  const [name, ...rest] = argv;
  if (name === undefined || isHelpFlag(name)) {
    process.stdout.write(`${generalUsage()}\n`);
    return name === undefined ? 1 : 0;
  }
  if (name === "--version" || name === "-v") {
    process.stdout.write(`${VERSION}\n`);
    return 0;
  }
  if (name === "help") {
    const topic = rest[0];
    const command = topic === undefined ? undefined : COMMANDS.get(topic);
    process.stdout.write(
      `${command === undefined ? generalUsage() : command.usage}\n`,
    );
    return 0;
  }
  const command = COMMANDS.get(name);
  if (command === undefined) {
    throw new CliError(
      `unknown command "${name}". Run \`sidecanvas --help\` for the list.`,
    );
  }
  if (rest.some(isHelpFlag)) {
    process.stdout.write(`${command.usage}\n`);
    return 0;
  }
  return command.run(rest);
}

/** Exits once stdout has drained, so piped output is never cut off. */
function exitWith(code: number): void {
  process.stdout.write("", () => process.exit(code));
}

main(process.argv.slice(2)).then(
  (code) => {
    if (code !== null) exitWith(code);
  },
  (error: unknown) => {
    const detail =
      error instanceof BoardApiError && error.details !== undefined
        ? `\n${JSON.stringify(error.details)}`
        : "";
    const prefix = error instanceof CliError ? "" : "error: ";
    process.stderr.write(
      `sidecanvas: ${prefix}${errorMessage(error)}${detail}\n`,
    );
    if (
      !(error instanceof CliError || error instanceof BoardApiError) &&
      error instanceof Error
    ) {
      process.stderr.write(`${error.stack ?? ""}\n`);
    }
    exitWith(1);
  },
);
