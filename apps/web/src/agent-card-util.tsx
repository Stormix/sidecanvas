import { Bot } from "lucide-react";
import { useMemo, useState } from "react";
import { BaseBoxShapeUtil, DefaultFontFaces, type TLFontFace } from "tldraw";
import {
  AGENT_CARD_DEFAULT_PROPS,
  AGENT_CARD_METRICS,
  AGENT_CARD_TYPE,
  agentCardShapeMigrations,
  agentCardShapeProps,
  type TLAgentCardShape,
} from "@sidecanvas/shared/agent-card";
import { truncateText } from "@sidecanvas/shared/describe";
import { readFileCard } from "@sidecanvas/shared/file-card";
import { renderInteractiveCard } from "./ask-card";
import { CARD_RADIUS, CardShell } from "./card-shell";
import { GEIST_FONT_FACE } from "./fonts";
import { FileCardContent } from "./file-card";
import { MarkdownLite, parseMarkdownLite } from "./markdown-lite";
const CARD_FONT_FACES: TLFontFace[] = [
  DefaultFontFaces.tldraw_draw.normal.normal,
  DefaultFontFaces.tldraw_draw.normal.bold,
  DefaultFontFaces.tldraw_mono.normal.normal,
  GEIST_FONT_FACE,
];

/**
 * The agent's reply card. Client and server schemas must match, so type, props and migrations
 * come straight from the shared contract. Double-click enters a read mode where the text can be
 * selected and scrolled; the card is never editable, so its meta stays `author: 'agent'`.
 */
export class AgentCardUtil extends BaseBoxShapeUtil<TLAgentCardShape> {
  static override type = AGENT_CARD_TYPE;
  static override props = agentCardShapeProps;
  static override migrations = agentCardShapeMigrations;

  override getDefaultProps(): TLAgentCardShape["props"] {
    return { ...AGENT_CARD_DEFAULT_PROPS };
  }

  override canEdit(): boolean {
    return true;
  }

  override canEditInReadonly(): boolean {
    return true;
  }

  override canScroll(): boolean {
    return true;
  }

  override getText(shape: TLAgentCardShape): string {
    return shape.props.text;
  }

  override getAriaDescriptor(shape: TLAgentCardShape): string {
    return `Agent card: ${truncateText(shape.props.text, 120)}`;
  }

  override getFontFaces(): TLFontFace[] {
    return CARD_FONT_FACES;
  }

  override component(shape: TLAgentCardShape) {
    return renderInteractiveCard(shape) ?? <AgentCard shape={shape} />;
  }

  override getIndicatorPath(shape: TLAgentCardShape): Path2D {
    const path = new Path2D();
    path.roundRect(0, 0, shape.props.w, shape.props.h, CARD_RADIUS);
    return path;
  }
}

function AgentCard({ shape }: { shape: TLAgentCardShape }) {
  const [isClipped, setIsClipped] = useState(false);
  const fileCard = useMemo(() => readFileCard(shape.meta), [shape.meta]);
  const blocks = useMemo(
    () => parseMarkdownLite(shape.props.text),
    [shape.props.text],
  );
  return (
    <CardShell
      shape={shape}
      icon={<Bot className='sc-card__icon' aria-hidden='true' />}
      label='agent'
      resolved={false}
      onClipped={setIsClipped}
      className={isClipped ? "sc-card--clipped" : undefined}>
      <div
        className='sc-card__content'
        style={{
          fontSize: AGENT_CARD_METRICS.fontSize,
          lineHeight: `${AGENT_CARD_METRICS.lineHeight}px`,
        }}>
        {fileCard ? (
          <FileCardContent card={fileCard} />
        ) : (
          <MarkdownLite blocks={blocks} />
        )}
      </div>
    </CardShell>
  );
}
