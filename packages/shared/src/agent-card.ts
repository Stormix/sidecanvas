import {
  createShapePropsMigrationSequence,
  createTLSchema,
  defaultBindingSchemas,
  defaultShapeSchemas,
  idValidator,
  type RecordProps,
  type TLSchema,
  type TLShape,
  type TLShapeId,
} from "@tldraw/tlschema";
import { T } from "@tldraw/validate";

export const AGENT_CARD_TYPE = "agent-card";

export const AGENT_CARD_COLORS = ["blue", "violet", "green", "grey"] as const;
export type AgentCardColor = (typeof AGENT_CARD_COLORS)[number];

export function isAgentCardColor(color: string): color is AgentCardColor {
  return AGENT_CARD_COLORS.some((c) => c === color);
}

export type AgentCardProps = {
  w: number;
  h: number;
  /** Plain text with markdown-lite: `**bold**`, `` `code` ``, `- ` bullets, blank-line paragraphs. */
  text: string;
  color: AgentCardColor;
  /** The mark (or other shape) this card answers. */
  replyTo: TLShapeId | null;
};

declare module "@tldraw/tlschema" {
  interface TLGlobalShapePropsMap {
    "agent-card": AgentCardProps;
  }
}

export type TLAgentCardShape = TLShape<typeof AGENT_CARD_TYPE>;

export const agentCardShapeProps: RecordProps<TLAgentCardShape> = {
  w: T.nonZeroFiniteNumber,
  h: T.nonZeroFiniteNumber,
  text: T.string,
  color: T.literalEnum(...AGENT_CARD_COLORS),
  replyTo: idValidator<TLShapeId>("shape").nullable(),
};

/** Must be used verbatim as the web ShapeUtil's `static migrations` so client and server schemas match. */
export const agentCardShapeMigrations = createShapePropsMigrationSequence({
  sequence: [],
});

/**
 * Layout metrics shared by the server (to size new cards) and the web component (to render them).
 * The component must use these exact values or server-sized cards will clip or leave gaps.
 */
export const AGENT_CARD_METRICS = {
  defaultWidth: 320,
  minHeight: 96,
  maxHeight: 960,
  padding: 16,
  headerHeight: 28,
  fontSize: 14,
  lineHeight: 22,
  averageCharWidth: 7.6,
} as const;

export const AGENT_CARD_DEFAULT_PROPS: AgentCardProps = {
  w: AGENT_CARD_METRICS.defaultWidth,
  h: AGENT_CARD_METRICS.minHeight,
  text: "",
  color: "blue",
  replyTo: null,
};

export function estimateAgentCardHeight(text: string, width: number): number {
  const m = AGENT_CARD_METRICS;
  const charsPerLine = Math.max(
    1,
    Math.floor((width - m.padding * 2) / m.averageCharWidth),
  );
  let lines = 0;
  for (const line of text.split("\n")) {
    lines += Math.max(1, Math.ceil(line.length / charsPerLine));
  }
  const height = m.headerHeight + m.padding * 2 + lines * m.lineHeight;
  return Math.min(m.maxHeight, Math.max(m.minHeight, Math.ceil(height)));
}

export function createSidecanvasSchema(): TLSchema {
  return createTLSchema({
    shapes: {
      ...defaultShapeSchemas,
      [AGENT_CARD_TYPE]: {
        props: agentCardShapeProps,
        migrations: agentCardShapeMigrations,
      },
    },
    bindings: defaultBindingSchemas,
  });
}
