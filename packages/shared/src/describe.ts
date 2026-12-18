import type { TLShape } from "@tldraw/tlschema";
import { AGENT_CARD_TYPE } from "./agent-card";
import { SUMMARY_TEXT_LENGTH } from "./constants";
import { plainTextFromRichText } from "./rich-text";

/** What the agent calls each shape type. Matches tldraw's type names, except agent cards are `card`. */
export const ITEM_KINDS = [
  "note",
  "text",
  "draw",
  "highlight",
  "arrow",
  "geo",
  "image",
  "frame",
  "card",
  "line",
  "group",
  "video",
  "bookmark",
  "embed",
] as const;
export type ItemKind = (typeof ITEM_KINDS)[number];

export function itemKind(shape: TLShape): ItemKind {
  return shape.type === AGENT_CARD_TYPE ? "card" : shape.type;
}

/** The human-readable text a shape carries, or '' when it has none. */
export function getShapeText(shape: TLShape): string {
  switch (shape.type) {
    case "note":
    case "text":
    case "geo":
    case "arrow":
      return plainTextFromRichText(shape.props.richText);
    case "agent-card":
      return shape.props.text;
    case "frame":
      return shape.props.name;
    case "image":
    case "video":
      return shape.props.altText;
    case "bookmark":
    case "embed":
      return shape.props.url;
    case "draw":
    case "highlight":
    case "line":
    case "group":
      return "";
  }
}

/** Extra word that tells same-kind shapes apart: the geo outline (`ellipse`, `rectangle`, …). */
export function shapeDetail(shape: TLShape): string | undefined {
  return shape.type === "geo" ? shape.props.geo : undefined;
}

/** Collapses whitespace and cuts to `max` characters with an ellipsis. */
export function truncateText(text: string, max = SUMMARY_TEXT_LENGTH): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length <= max ? flat : `${flat.slice(0, max - 1).trimEnd()}…`;
}

/** One line such as `note "make the header bigger"` or `geo ellipse`. */
export function summarize(
  kind: ItemKind,
  text: string,
  detail?: string,
  maxText = SUMMARY_TEXT_LENGTH,
): string {
  const head = detail ? `${kind} ${detail}` : kind;
  const body = truncateText(text, maxText);
  return body ? `${head} "${body}"` : head;
}

/** Card text without its markdown-lite markers (`**bold**`, `` `code` ``, `- ` bullets). */
export function stripMarkdownLite(text: string): string {
  return text
    .replace(
      /`([^`\n]+)`|\*\*(.+?)\*\*/g,
      (_whole, code?: string, bold?: string) => code ?? bold ?? "",
    )
    .replace(/^[ \t]*[-*•][ \t]+/gm, "");
}

export function summarizeShape(
  shape: TLShape,
  maxText = SUMMARY_TEXT_LENGTH,
): string {
  const text = getShapeText(shape);
  const plain = shape.type === AGENT_CARD_TYPE ? stripMarkdownLite(text) : text;
  return summarize(itemKind(shape), plain, shapeDetail(shape), maxText);
}
