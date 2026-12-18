import type { TLRichText } from "@tldraw/tlschema";

const INLINE_PARENTS = new Set(["paragraph", "heading", "codeBlock"]);

/** Plain text of a tldraw rich text doc: blocks separated by `\n`, the inverse of `toRichText`. */
export function plainTextFromRichText(richText: TLRichText): string {
  return blockText(richText);
}

function blockText(node: unknown): string {
  if (!isNode(node)) return "";
  if (node.type === "text")
    return typeof node.text === "string" ? node.text : "";
  if (node.type === "hardBreak") return "\n";
  const children = Array.isArray(node.content) ? node.content : [];
  if (INLINE_PARENTS.has(node.type)) return children.map(blockText).join("");
  return children.map(blockText).join("\n");
}

function isNode(
  value: unknown,
): value is { type: string; text?: unknown; content?: unknown } {
  return (
    typeof value === "object" &&
    value !== null &&
    "type" in value &&
    typeof value.type === "string"
  );
}
