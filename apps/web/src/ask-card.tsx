import { MessageCircleQuestion } from "lucide-react";
import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import type { TLAgentCardShape } from "@sidecanvas/shared/agent-card";
import { ASK_ROUTES, type AskMeta, readAskMeta } from "@sidecanvas/shared/ask";
import { readChecklistMeta } from "@sidecanvas/shared/checklist";
import { errorMessage } from "@sidecanvas/shared/text";
import { CardShell, useCanInteract, useStopCanvas } from "./card-shell";
import { ChecklistCard } from "./checklist-card";
import { HandTick, useFreshTicks } from "./hand-drawn";
import { MarkdownLite, parseMarkdownLite } from "./markdown-lite";
import { noteBatch } from "./moments";
import { request } from "./server-api";
import "./ask-card.css";

/** An agent card that asks a question with clickable options; a click wakes the agent. */
export function AskCard({
  shape,
  ask,
}: {
  shape: TLAgentCardShape;
  ask: AskMeta;
}) {
  const canInteract = useCanInteract();
  const stopCanvas = useStopCanvas();
  const [selected, setSelected] = useState<ReadonlySet<number>>(new Set());
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const question = useMemo(
    () => parseMarkdownLite(ask.question),
    [ask.question],
  );
  // The server's answer reaches this tab over sync a beat after the POST returns; show it at once.
  const [localAnswer, setLocalAnswer] = useState<number[] | null>(null);
  const chosenList = ask.answer?.chosen ?? localAnswer;
  const drawing = useFreshTicks(chosenList ?? []);
  const chosen = new Set(chosenList ?? []);
  const answered = chosenList !== null;
  const open = !answered && canInteract && !pending;

  const submit = (indices: number[]) => {
    if (indices.length === 0) return;
    setPending(true);
    setError(null);
    request(ASK_ROUTES.askAnswer, { json: { id: shape.id, chosen: indices } })
      .then(({ batch }) => {
        // The answer opened a batch like a Send: the agent's bubble says "Got it", not the old count.
        noteBatch(batch, 0);
        setLocalAnswer([...indices].sort((a, b) => a - b));
      })
      .catch((reason: unknown) => setError(errorMessage(reason)))
      .finally(() => setPending(false));
  };

  const pick = (index: number) => {
    if (!open) return;
    if (!ask.multi) {
      setSelected(new Set([index]));
      submit([index]);
      return;
    }
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(index)) next.delete(index);
      else next.add(index);
      return next;
    });
  };

  return (
    <CardShell
      shape={shape}
      className='sc-icard'
      resolved={answered}
      icon={
        <MessageCircleQuestion className='sc-card__icon' aria-hidden='true' />
      }
      label={answered ? "answered" : "question"}
      aside={
        ask.multi && !answered ? (
          <span className='sc-icard__hint'>choose any</span>
        ) : undefined
      }>
      <div className='sc-icard__content'>
        <div
          className='sc-card__content sc-icard__question'
          style={{ fontSize: 14, lineHeight: "22px" }}>
          <MarkdownLite blocks={question} />
        </div>
        <div
          className='sc-ask__options'
          role={ask.multi ? "group" : "radiogroup"}
          aria-label={ask.question}>
          {ask.options.map((option, index) => {
            const isChosen = chosen.has(index);
            const isSelected = !answered && selected.has(index);
            const state = answered
              ? isChosen
                ? "chosen"
                : "passed"
              : isSelected
                ? "selected"
                : "open";
            return (
              <Button
                key={option}
                type='button'
                variant='ghost'
                size='sm'
                className='sc-ask__option'
                data-state={state}
                role={ask.multi ? "checkbox" : "radio"}
                aria-checked={answered ? isChosen : isSelected}
                disabled={!open}
                onClick={() => pick(index)}
                {...stopCanvas}>
                <span className='sc-ask__mark' aria-hidden='true'>
                  {(isChosen || (ask.multi && isSelected)) && (
                    <HandTick
                      drawing={drawing.get(index)}
                      className='size-3.5'
                    />
                  )}
                </span>
                <span className='sc-ask__label'>{option}</span>
              </Button>
            );
          })}
        </div>
        <div className='sc-icard__footer'>
          {answered ? (
            <span className='sc-icard__done'>
              <span className='sc-icard__badge' aria-hidden='true'>
                <HandTick
                  drawing={drawing.size > 0 ? { delay: 0 } : undefined}
                  className='size-3'
                />
              </span>
              {chosen.size === 1 ? "Answered" : `Answered with ${chosen.size}`}
            </span>
          ) : error ? (
            <span className='sc-icard__error' role='alert'>
              {error}
            </span>
          ) : (
            <span className='sc-icard__hint'>
              {!ask.multi
                ? "Pick one"
                : selected.size === 0
                  ? "Pick one or more"
                  : `${selected.size} picked`}
            </span>
          )}
          {ask.multi && !answered && (
            <Button
              type='button'
              size='sm'
              className='sc-icard__submit sc-hand-radius'
              disabled={!open || selected.size === 0}
              onClick={() => submit([...selected])}
              {...stopCanvas}>
              {pending ? "Sending…" : "Submit"}
            </Button>
          )}
        </div>
      </div>
    </CardShell>
  );
}

/** The ask or checklist body for an agent card that carries one, or null for a plain card. */
export function renderInteractiveCard(shape: TLAgentCardShape) {
  const ask = readAskMeta(shape);
  if (ask) return <AskCard shape={shape} ask={ask} />;
  const checklist = readChecklistMeta(shape);
  if (checklist) return <ChecklistCard shape={shape} checklist={checklist} />;
  return null;
}
