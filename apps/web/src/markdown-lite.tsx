import type { ReactNode } from "react";

type Inline = { key: number; kind: "text" | "bold" | "code"; text: string };
type Line = { key: number; parts: Inline[] };
export type MarkdownBlock = {
  key: number;
  kind: "paragraph" | "list";
  lines: Line[];
};

const BULLET = /^\s*[-*•]\s+(.*)$/;
const INLINE = /`([^`\n]+)`|\*\*(.+?)\*\*/g;

/**
 * The agent card's text format: blank lines separate paragraphs, `- ` / `* ` / `• ` lines form a
 * bullet list, single newlines inside a paragraph are line breaks, and `**bold**` and `` `code` ``
 * work inline. Anything else is plain text.
 */
export function parseMarkdownLite(source: string): MarkdownBlock[] {
  let nextKey = 0;
  const blocks: MarkdownBlock[] = [];
  let afterBlankLine = true;

  for (const rawLine of source.replace(/\r\n?/g, "\n").split("\n")) {
    const line = rawLine.trimEnd();
    if (line.trim() === "") {
      afterBlankLine = true;
      continue;
    }
    const bullet = BULLET.exec(line);
    const kind = bullet ? "list" : "paragraph";
    let current = blocks.at(-1);
    if (afterBlankLine || current?.kind !== kind) {
      current = { key: nextKey++, kind, lines: [] };
      blocks.push(current);
    }
    afterBlankLine = false;
    const parts = parseInline(bullet ? (bullet[1] ?? "") : line).map(
      ({ kind, text }) => ({
        kind,
        text,
        key: nextKey++,
      }),
    );
    current.lines.push({ key: nextKey++, parts });
  }
  return blocks;
}

function parseInline(text: string): Omit<Inline, "key">[] {
  const parts: Omit<Inline, "key">[] = [];
  let last = 0;
  for (const match of text.matchAll(INLINE)) {
    if (match.index > last)
      parts.push({ kind: "text", text: text.slice(last, match.index) });
    const [whole, code, bold] = match;
    if (code !== undefined) parts.push({ kind: "code", text: code });
    else parts.push({ kind: "bold", text: bold ?? whole });
    last = match.index + whole.length;
  }
  if (last < text.length) parts.push({ kind: "text", text: text.slice(last) });
  return parts;
}

export function MarkdownLite({
  blocks,
}: {
  blocks: MarkdownBlock[];
}): ReactNode {
  return blocks.map((block) =>
    block.kind === "list" ? (
      <ul key={block.key}>
        {block.lines.map((line) => (
          <li key={line.key}>
            <InlineParts parts={line.parts} />
          </li>
        ))}
      </ul>
    ) : (
      <p key={block.key}>
        {block.lines.map((line, position) => (
          <span key={line.key}>
            {position > 0 && <br />}
            <InlineParts parts={line.parts} />
          </span>
        ))}
      </p>
    ),
  );
}

function InlineParts({ parts }: { parts: Inline[] }) {
  return parts.map((part) => {
    if (part.kind === "bold")
      return <strong key={part.key}>{part.text}</strong>;
    if (part.kind === "code") return <code key={part.key}>{part.text}</code>;
    return <span key={part.key}>{part.text}</span>;
  });
}
