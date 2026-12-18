import { FileCode, SquareArrowOutUpRight } from "lucide-react";
import { useMemo } from "react";
import type { FileCardMeta } from "@sidecanvas/shared/file-card";
import { useStopCanvas } from "./card-shell";
import { highlight } from "./file-card-highlight";
import "./file-card.css";

declare module "react" {
  interface CSSProperties {
    "--sc-file-gutter"?: string;
  }
}

/**
 * The body of an agent card that carries `meta.fileCard`: the path and line range, the editor
 * link, the agent's note and a highlighted snippet with line numbers. Rendered inside the card's
 * measured content box, so the card refits its height to it.
 */
export function FileCardContent({ card }: { card: FileCardMeta }) {
  const stopCanvas = useStopCanvas();
  const rows = useMemo(
    () =>
      highlight(card.code, card.lang).map((tokens, i) => {
        let at = 0;
        return {
          num: card.start + i,
          tokens: tokens.map((token) => {
            const keyed = { ...token, at };
            at += token.text.length;
            return keyed;
          }),
        };
      }),
    [card.code, card.lang, card.start],
  );
  const range =
    card.start === card.end
      ? `line ${card.start}`
      : `lines ${card.start}-${card.end}`;
  const gutter = String(card.start + rows.length - 1).length;
  return (
    <div className='sc-file'>
      <div className='sc-file__head'>
        <FileCode className='sc-file__icon' aria-hidden='true' />
        <span className='sc-file__path' title={card.path}>
          {card.path}
        </span>
        <span className='sc-file__range'>{range}</span>
        {card.href && (
          <a
            className='sc-file__open'
            href={card.href}
            {...stopCanvas}
            title='Open in editor'>
            <SquareArrowOutUpRight aria-hidden='true' />
            <span>Open</span>
          </a>
        )}
      </div>
      {card.note && <p className='sc-file__note'>{card.note}</p>}
      <pre
        className='sc-file__code'
        style={{ "--sc-file-gutter": `${gutter}ch` }}>
        <code>
          {rows.map((row) => (
            <span key={row.num} className='sc-file__line'>
              <span className='sc-file__num' aria-hidden='true'>
                {row.num}
              </span>
              <span className='sc-file__text'>
                {row.tokens.map((token) => (
                  <span
                    key={token.at}
                    className={`sc-tok sc-tok--${token.kind}`}>
                    {token.text}
                  </span>
                ))}
              </span>
            </span>
          ))}
        </code>
      </pre>
      {card.more && (
        <div className='sc-file__more'>more below line {card.end}</div>
      )}
    </div>
  );
}
