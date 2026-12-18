import { readFile, stat } from "node:fs/promises";
import { resolve } from "node:path";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import * as z from "zod";
import { isInside, realpathNative } from "@sidecanvas/server/assets";
import type { BoardClient } from "../client";
import type { BoardConnection } from "../connection";
import { CliError } from "../errors";
import {
  additive,
  guard,
  json,
  readOnly,
  rootRelative,
  shapeId,
} from "./common";
import {
  API,
  type ApiBody,
  type BatchView,
  cardColorSchema,
  pointSchema,
} from "@sidecanvas/shared/api";
import type { ChangesResponse } from "@sidecanvas/shared/changes-since";
import {
  editorHref,
  FILE_CARD_EDITOR_ENV,
  FILE_CARD_EDITORS,
  FILE_CARD_METRICS,
  type FileCardEditor,
  languageForPath,
} from "@sidecanvas/shared/file-card";

/** Files above this are not read for a snippet. */
const MAX_SOURCE_BYTES = 4 * 1024 * 1024;
/** Entries named in the wait output's "Also changed" line before "and N more". */
const ALSO_CHANGED_SHOWN = 6;

/**
 * The short "Also changed: ..." line for a wait that delivered `batch`, if any. Moves the
 * agent's turn, so changes_since() afterwards lists only newer changes. Marks the batch already
 * carries (re-sent edits, removals) are left out. Never throws: an older board just has no line.
 */
export async function alsoChangedLine(
  client: BoardClient,
  batch: BatchView,
  signal?: AbortSignal,
): Promise<string | undefined> {
  let response: ChangesResponse;
  try {
    response = await client.request(API.changes, { signal });
  } catch {
    return undefined;
  }
  const known = new Set([
    ...batch.marks.map((mark) => mark.id),
    ...batch.removed.map((item) => item.id),
  ]);
  const changes = response.changes.filter((change) => !known.has(change.id));
  if (changes.length === 0) return undefined;
  const shown = changes.slice(0, ALSO_CHANGED_SHOWN).map((c) => c.summary);
  const rest = changes.length - shown.length;
  return `Also changed: ${shown.join("; ")}${rest > 0 ? `; and ${rest} more` : ""}. changes_since({"cursor": ${response.from}}) lists them with ids.`;
}

function editorSetting(): FileCardEditor | undefined {
  const raw = process.env[FILE_CARD_EDITOR_ENV]?.trim().toLowerCase();
  if (!raw) return undefined;
  const editor = FILE_CARD_EDITORS.find((e) => e === raw);
  if (!editor)
    throw new CliError(
      `${FILE_CARD_EDITOR_ENV}=${raw} is not one of ${FILE_CARD_EDITORS.join(", ")}`,
    );
  return editor;
}

type Snippet = Pick<
  ApiBody<"fileCard">,
  "path" | "start" | "end" | "lang" | "code" | "href" | "more"
>;

/** Reads the lines from a file inside the board root. Refuses anything that resolves outside it. */
async function readSnippet(
  root: string,
  input: string,
  lines: readonly [number, number] | undefined,
  remote: boolean,
): Promise<Snippet> {
  const realRoot = await realpathNative(root);
  let real: string;
  try {
    real = await realpathNative(resolve(realRoot, input));
  } catch {
    throw new CliError(`no such file: ${input}`);
  }
  if (!isInside(realRoot, real))
    throw new CliError(`${input} is outside the board root ${realRoot}`);
  const info = await stat(real);
  if (!info.isFile()) throw new CliError(`${input} is not a file`);
  if (info.size > MAX_SOURCE_BYTES)
    throw new CliError(`${input} is larger than ${MAX_SOURCE_BYTES} bytes`);
  const bytes = await readFile(real);
  if (bytes.includes(0))
    throw new CliError(`${input} looks like a binary file`);
  const all = bytes.toString("utf8").replace(/\r\n?/g, "\n").split("\n");
  if (all.length > 1 && all.at(-1) === "") all.pop();
  const total = all.length;
  const start = lines?.[0] ?? 1;
  if (start > total)
    throw new CliError(
      `${input} has ${total} lines; line ${start} is past the end`,
    );
  const wanted = lines?.[1] ?? start + FILE_CARD_METRICS.defaultLines - 1;
  if (wanted < start) throw new CliError("lines: end comes before start");
  const end = Math.min(wanted, total, start + FILE_CARD_METRICS.maxLines - 1);
  let code = all.slice(start - 1, end).join("\n");
  if (code.length > FILE_CARD_METRICS.maxCodeChars)
    code = code.slice(0, FILE_CARD_METRICS.maxCodeChars);
  const path = rootRelative(realRoot, real);
  // A hosted board is shared, so it gets the local path only when the owner chose an editor.
  const editor = editorSetting() ?? (remote ? "none" : "vscode");
  return {
    path,
    start,
    end,
    lang: languageForPath(path),
    code,
    href: editorHref(editor, real, start),
    more: end < total,
  };
}

/** changes_since, undo_reply and file_card. */
export function registerTurnTools(
  server: McpServer,
  connection: BoardConnection,
): void {
  server.registerTool(
    "changes_since",
    {
      title: "See what the human changed",
      description:
        'Lists what the human did on the board besides new marks: your shapes they moved, resized, recolored, restyled, edited or deleted ("you moved my card ..."), and their sent marks they edited, resolved or deleted after Send. Without cursor: since your last turn (the last wait_for_marks batch or changes_since call). Returns a cursor; pass it next time to see only newer changes. truncated: true means the board restarted, so older changes are unknown.',
      inputSchema: {
        cursor: z
          .number()
          .int()
          .nonnegative()
          .optional()
          .describe("A cursor from an earlier changes_since. Usually omit."),
      },
      annotations: readOnly,
    },
    (args, extra) =>
      guard(async () =>
        json(
          await connection.run((client) =>
            client.request(API.changes, {
              query: { cursor: args.cursor },
              signal: extra.signal,
            }),
          ),
        ),
      ),
  );

  server.registerTool(
    "undo_reply",
    {
      title: "Take back a reply",
      description:
        "Removes every shape you created while answering a batch (cards, file cards, images, arrows, drawings, frames; arrows bound to them go too) and reopens the marks you resolved in that round. Default: your most recent reply round. Shapes the human put in a removed frame stay, moved onto the page. Safe to call twice: the second call removes nothing. Reaches the current and the previous batch only.",
      inputSchema: {
        batch: z
          .number()
          .int()
          .positive()
          .optional()
          .describe("The batch whose reply to undo. Default: the latest."),
      },
      annotations: { ...additive, destructiveHint: true, idempotentHint: true },
    },
    (args, extra) =>
      guard(async () =>
        json(
          await connection.run((client) =>
            client.request(API.undoReply, {
              body: args.batch === undefined ? {} : { batch: args.batch },
              signal: extra.signal,
            }),
          ),
        ),
      ),
  );

  server.registerTool(
    "file_card",
    {
      title: "Show a file on the board",
      description: `Adds a card showing a repo file: its path, a highlighted snippet of the lines and an "open in editor" link (${FILE_CARD_EDITOR_ENV}: vscode, cursor, zed or none; default vscode locally, none on linked boards). path is relative to the board root and must stay inside it. lines: [start, end], 1-based and inclusive; default the first ${FILE_CARD_METRICS.defaultLines}, at most ${FILE_CARD_METRICS.maxLines}. With reply_to it sits beside that mark with an arrow, like add_card.`,
      inputSchema: {
        path: z
          .string()
          .min(1)
          .max(FILE_CARD_METRICS.maxPathChars)
          .describe("File path relative to the board root."),
        lines: z
          .tuple([z.number().int().positive(), z.number().int().positive()])
          .optional()
          .describe("[start, end] line numbers, inclusive."),
        note: z
          .string()
          .min(1)
          .max(FILE_CARD_METRICS.maxNoteChars)
          .optional()
          .describe("A short line above the snippet: why this code matters."),
        reply_to: shapeId("The mark this card answers.").optional(),
        near: shapeId(
          "Place beside this shape, without an arrow. Ignored with reply_to.",
        ).optional(),
        at: pointSchema
          .optional()
          .describe("Explicit top-left {x, y} in page space."),
        color: cardColorSchema.optional().describe("Default blue."),
        width: z
          .number()
          .int()
          .min(240)
          .max(1200)
          .optional()
          .describe(`Card width. Default ${FILE_CARD_METRICS.defaultWidth}.`),
      },
      annotations: additive,
    },
    (args, extra) =>
      guard(async () =>
        json(
          await connection.run(async (client) => {
            const snippet = await readSnippet(
              client.info.root,
              args.path,
              args.lines,
              client.remote,
            );
            const body: ApiBody<"fileCard"> = {
              ...snippet,
              note: args.note,
              replyTo: args.reply_to,
              near: args.near,
              at: args.at,
              color: args.color,
              width: args.width,
            };
            const result = await client.request(API.fileCard, {
              body,
              signal: extra.signal,
            });
            return {
              ...result,
              file: {
                path: snippet.path,
                lines: [snippet.start, snippet.end],
                more: snippet.more,
                href: snippet.href,
              },
            };
          }),
        ),
      ),
  );
}
