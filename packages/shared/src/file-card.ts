import { isShapeId } from "@tldraw/tlschema";
import * as z from "zod";
import { AGENT_CARD_COLORS, AGENT_CARD_METRICS } from "./agent-card";
import { ITEM_KINDS } from "./describe";

/** A file card is an agent card whose `meta.fileCard` holds the file, the lines and the snippet. */
export const FILE_CARD_META_KEY = "fileCard";

/** `SIDECANVAS_EDITOR`: which editor the "open" link targets. */
export const FILE_CARD_EDITOR_ENV = "SIDECANVAS_EDITOR";
export const FILE_CARD_EDITORS = ["vscode", "cursor", "zed", "none"] as const;
export type FileCardEditor = (typeof FILE_CARD_EDITORS)[number];

export const FILE_CARD_METRICS = {
  defaultWidth: 560,
  /** Lines shown when the agent names none. */
  defaultLines: 40,
  maxLines: 200,
  maxCodeChars: 16_000,
  maxNoteChars: 2_000,
  maxPathChars: 1_000,
  /** The path row above the note and the snippet. */
  pathRowHeight: 22,
  codeFontSize: 12,
  codeLineHeight: 18,
  /** Vertical padding inside the snippet block. */
  codePadding: 8,
  gap: 8,
} as const;

const HREF_PATTERN = /^(vscode|cursor|zed):\/\/file\/[^\s"'<>`]+$/;

/** A board-relative POSIX path that cannot climb out of the root. */
export const relativeFilePathSchema = z
  .string()
  .min(1)
  .max(FILE_CARD_METRICS.maxPathChars)
  .refine(
    (path) =>
      !path.startsWith("/") &&
      !/^[a-zA-Z]:/.test(path) &&
      !path.includes("\\") &&
      !path.includes("\0") &&
      !path.split("/").includes(".."),
    { message: "expected a path relative to the board root" },
  );

export const fileCardHrefSchema = z
  .string()
  .max(4_000)
  .regex(HREF_PATTERN, "expected a vscode://, cursor:// or zed:// file link");

const lineNumber = z.number().int().positive().max(10_000_000);

export const fileCardMetaSchema = z.object({
  path: relativeFilePathSchema,
  start: lineNumber,
  end: lineNumber,
  /** Highlighter language id from `languageForPath`, or `text`. */
  lang: z.string().max(32),
  code: z.string().max(FILE_CARD_METRICS.maxCodeChars),
  note: z.string().max(FILE_CARD_METRICS.maxNoteChars).optional(),
  /** Editor deep link, or null when `SIDECANVAS_EDITOR=none`. */
  href: fileCardHrefSchema.nullable(),
  /** The file has more lines after `end` than the card shows. */
  more: z.boolean().optional(),
});
export type FileCardMeta = z.output<typeof fileCardMetaSchema>;

/** Reads `meta.fileCard`, or null when it is missing or malformed (tabs must not trust it blindly). */
export function readFileCard(meta: unknown): FileCardMeta | null {
  if (typeof meta !== "object" || meta === null) return null;
  const parsed = fileCardMetaSchema.safeParse(
    (meta as Record<string, unknown>)[FILE_CARD_META_KEY],
  );
  return parsed.success ? parsed.data : null;
}

const shapeIdSchema = z.string().refine((value) => isShapeId(value), {
  message: 'expected a shape id like "shape:abc123"',
});

/** POST /api/file-card. The CLI reads the file, so hosted boards get the snippet as text. */
export const fileCardRequestSchema = z
  .strictObject({
    ...fileCardMetaSchema.shape,
    lang: z.string().max(32).default("text"),
    href: fileCardHrefSchema.nullable().default(null),
    replyTo: shapeIdSchema.optional(),
    near: shapeIdSchema.optional(),
    at: z.object({ x: z.number(), y: z.number() }).optional(),
    color: z.enum(AGENT_CARD_COLORS).default("blue"),
    width: z
      .number()
      .int()
      .min(240)
      .max(1_200)
      .default(FILE_CARD_METRICS.defaultWidth),
    arrow: z.boolean().default(true),
  })
  .refine((body) => body.end >= body.start, {
    message: "end must not come before start",
    path: ["end"],
  });

const refSchema = z.object({
  id: z.string(),
  kind: z.enum(ITEM_KINDS),
  bounds: z.object({
    x: z.number(),
    y: z.number(),
    w: z.number().nonnegative(),
    h: z.number().nonnegative(),
  }),
});
export const fileCardResponseSchema = z.object({
  card: refSchema,
  arrow: refSchema.nullable(),
});

const LANGUAGES = new Map<string, string>(
  Object.entries({
    ts: "ts",
    tsx: "ts",
    mts: "ts",
    cts: "ts",
    js: "js",
    jsx: "js",
    mjs: "js",
    cjs: "js",
    json: "json",
    jsonc: "json",
    py: "py",
    rb: "rb",
    go: "go",
    rs: "rust",
    java: "java",
    kt: "java",
    cs: "java",
    c: "c",
    h: "c",
    cc: "c",
    cpp: "c",
    hpp: "c",
    swift: "swift",
    css: "css",
    scss: "css",
    html: "html",
    vue: "html",
    svelte: "html",
    xml: "html",
    md: "md",
    mdx: "md",
    sh: "sh",
    bash: "sh",
    zsh: "sh",
    ps1: "sh",
    yml: "yaml",
    yaml: "yaml",
    toml: "toml",
    sql: "sql",
    lua: "lua",
  }),
);

/** A small language id for the snippet highlighter; `text` when the extension is unknown. */
export function languageForPath(path: string): string {
  const name = path.split("/").at(-1) ?? path;
  if (name === "Dockerfile" || name === "Makefile") return "sh";
  const dot = name.lastIndexOf(".");
  if (dot <= 0) return "text";
  return LANGUAGES.get(name.slice(dot + 1).toLowerCase()) ?? "text";
}

/** `vscode://file/C:/repo/src/a.ts:12`, or null for `none`. */
export function editorHref(
  editor: FileCardEditor,
  absolutePath: string,
  line: number,
): string | null {
  if (editor === "none") return null;
  const posix = absolutePath.replace(/\\/g, "/");
  const path = posix.startsWith("/") ? posix.slice(1) : posix;
  return `${editor}://file/${encodeURI(path)}:${line}`;
}

/** Initial height; the tab refits it to the rendered content. */
export function estimateFileCardHeight(
  note: string | undefined,
  codeLines: number,
  width: number,
): number {
  const m = AGENT_CARD_METRICS;
  const f = FILE_CARD_METRICS;
  const charsPerLine = Math.max(
    1,
    Math.floor((width - m.padding * 2) / m.averageCharWidth),
  );
  let noteLines = 0;
  for (const line of note ? note.split("\n") : []) {
    noteLines += Math.max(1, Math.ceil(line.length / charsPerLine));
  }
  const height =
    m.headerHeight +
    m.padding * 2 +
    f.pathRowHeight +
    (noteLines > 0 ? f.gap + noteLines * m.lineHeight : 0) +
    f.gap +
    f.codePadding * 2 +
    codeLines * f.codeLineHeight;
  return Math.min(m.maxHeight, Math.max(m.minHeight, Math.ceil(height)));
}

export const FILE_CARD_ROUTES = {
  fileCard: {
    method: "POST",
    path: "/api/file-card",
    auth: "session",
    roles: ["agent"],
    query: null,
    body: fileCardRequestSchema,
    response: fileCardResponseSchema,
  },
} as const;
