import { type ParseArgsOptionsConfig, parseArgs } from "node:util";
import { ENV, SIDECANVAS_DIR } from "@sidecanvas/shared/constants";
import { CliError, errorMessage } from "./errors";

/** One CLI subcommand. `run` resolves to an exit code, or null when the process keeps running. */
export type Command = {
  summary: string;
  usage: string;
  run: (argv: string[]) => Promise<number | null>;
};

export const ROOT_OPTION = {
  root: { type: "string" },
} as const satisfies ParseArgsOptionsConfig;

export type OptionHelp = readonly [flags: string, description: string];

const COMMON_HELP: readonly OptionHelp[] = [
  [
    "--root <dir>",
    `Board root. Default: ${ENV.root}, else the nearest folder up from here (or from CLAUDE_PROJECT_DIR when set) with a ${SIDECANVAS_DIR} directory, else the nearest git checkout, else here.`,
  ],
  ["-h, --help", "Show this help."],
];
const HELP_WIDTH = 100;

/** An aligned, wrapped option list ending with --root and --help. */
export function optionsHelp(rows: readonly OptionHelp[]): string {
  const all = [...rows, ...COMMON_HELP];
  const column = Math.max(...all.map(([flags]) => flags.length)) + 4;
  return all
    .map(([flags, description]) => {
      const [first = "", ...rest] = wrap(description, HELP_WIDTH - column);
      const indent = " ".repeat(column);
      return [
        `  ${flags.padEnd(column - 2)}${first}`,
        ...rest.map((line) => indent + line),
      ].join("\n");
    })
    .join("\n");
}

function wrap(text: string, width: number): string[] {
  const lines: string[] = [];
  let line = "";
  for (const word of text.split(" ")) {
    if (line.length > 0 && line.length + 1 + word.length > width) {
      lines.push(line);
      line = word;
    } else {
      line = line.length > 0 ? `${line} ${word}` : word;
    }
  }
  lines.push(line);
  return lines;
}

/** node:util parseArgs with strict options and no positionals; failures become usage errors. */
export function parseOptions<const O extends ParseArgsOptionsConfig>(
  command: string,
  argv: string[],
  options: O,
) {
  try {
    return parseArgs({
      args: argv,
      options,
      strict: true,
      allowPositionals: false,
    }).values;
  } catch (error) {
    throw new CliError(
      `${errorMessage(error)}\nRun \`sidecanvas ${command} --help\` for usage.`,
    );
  }
}

const DURATION_UNITS_MS = { ms: 1, s: 1000, m: 60_000, h: 3_600_000 };

/** `90`, `90s`, `500ms`, `10m`, `1.5h`. A bare number is seconds. */
export function parseDuration(text: string, flag: string): number {
  const match = /^(\d+(?:\.\d+)?)(ms|s|m|h)?$/.exec(text.trim());
  if (match === null) {
    throw new CliError(
      `${flag} expects a duration such as 90s, 10m or 1h, not "${text}"`,
    );
  }
  const ms = Math.round(
    Number(match[1]) *
      DURATION_UNITS_MS[(match[2] ?? "s") as keyof typeof DURATION_UNITS_MS],
  );
  if (ms <= 0) throw new CliError(`${flag} must be longer than zero`);
  return ms;
}

export function parseInteger(
  text: string,
  flag: string,
  min: number,
  max: number,
): number {
  if (!/^\d+$/.test(text.trim()))
    throw new CliError(`${flag} expects a whole number, not "${text}"`);
  const value = Number(text);
  if (value < min || value > max)
    throw new CliError(`${flag} must be between ${min} and ${max}`);
  return value;
}

export function formatDuration(ms: number): string {
  if (ms % 3_600_000 === 0) return `${ms / 3_600_000}h`;
  if (ms % 60_000 === 0) return `${ms / 60_000}m`;
  if (ms % 1000 === 0) return `${ms / 1000}s`;
  return `${ms}ms`;
}
