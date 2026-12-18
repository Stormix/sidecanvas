import { ListChecks } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import type { TLAgentCardShape } from "@sidecanvas/shared/agent-card";
import {
  CHECKLIST_ROUTES,
  type ChecklistItem,
  type ChecklistMeta,
} from "@sidecanvas/shared/checklist";
import { errorMessage } from "@sidecanvas/shared/text";
import { CardShell, useCanInteract, useStopCanvas } from "./card-shell";
import { HandTick, useFreshTicks } from "./hand-drawn";
import type { Drawing } from "./moments";
import { roughRoundedRect, seedFromId } from "./rough-outline";
import { request } from "./server-api";

const BOX_SIZE = 18;

function CheckBox({
  seedKey,
  item,
  drawing,
}: {
  seedKey: string;
  item: ChecklistItem;
  drawing: Drawing | undefined;
}) {
  const outline = useMemo(
    () =>
      roughRoundedRect(BOX_SIZE, BOX_SIZE, {
        seed: seedFromId(seedKey),
        radius: 4,
        inset: 1.5,
      }),
    [seedKey],
  );
  return (
    <span className='sc-checklist__box' data-by={item.by} aria-hidden='true'>
      <svg
        className='sc-checklist__outline'
        width={BOX_SIZE}
        height={BOX_SIZE}
        viewBox={`0 0 ${BOX_SIZE} ${BOX_SIZE}`}>
        {outline.map((d) => (
          <path key={d} d={d} />
        ))}
      </svg>
      {item.checked && (
        <HandTick drawing={drawing} className='sc-checklist__tick' />
      )}
    </span>
  );
}

/** A live checklist: the agent ticks items as it works, and the human can tick them by hand. */
export function ChecklistCard({
  shape,
  checklist,
}: {
  shape: TLAgentCardShape;
  checklist: ChecklistMeta;
}) {
  const canInteract = useCanInteract();
  const stopCanvas = useStopCanvas();
  const [pending, setPending] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  // A click shows at once; the server's copy replaces it when it arrives over sync.
  const [local, setLocal] = useState<ReadonlyMap<number, boolean>>(new Map());
  const items = checklist.items.map((item, i) => {
    const checked = local.get(i);
    return checked === undefined || checked === item.checked
      ? item
      : { ...item, checked, by: "human" as const };
  });
  const drawing = useFreshTicks(
    items.flatMap((item, index) => (item.checked ? [index] : [])),
  );
  const done = items.filter((item) => item.checked).length;
  const total = items.length;

  useEffect(() => {
    setLocal((current) => {
      const stale = [...current].filter(
        ([i, checked]) => checklist.items[i]?.checked === checked,
      );
      if (stale.length === 0) return current;
      const next = new Map(current);
      for (const [i] of stale) next.delete(i);
      return next;
    });
  }, [checklist.items]);

  const toggle = (index: number, item: ChecklistItem) => {
    if (!canInteract || pending !== null) return;
    const checked = !item.checked;
    setPending(index);
    setError(null);
    setLocal((current) => new Map(current).set(index, checked));
    request(CHECKLIST_ROUTES.checklistTick, {
      json: { id: shape.id, item: index, checked },
    })
      .catch((reason: unknown) => {
        setLocal((current) => {
          const next = new Map(current);
          next.delete(index);
          return next;
        });
        setError(errorMessage(reason));
      })
      .finally(() => setPending(null));
  };

  return (
    <CardShell
      shape={shape}
      className='sc-icard'
      resolved={total > 0 && done === total}
      icon={<ListChecks className='sc-card__icon' aria-hidden='true' />}
      label='checklist'
      aside={
        <span
          className='sc-icard__count'
          aria-label={`${done} of ${total} done`}>
          {done}/{total}
        </span>
      }>
      <div className='sc-icard__content'>
        <div className='sc-checklist__title'>{checklist.title}</div>
        <ul className='sc-checklist__items'>
          {items.map((item, index) => (
            <li
              key={`${shape.id}:${item.text}:${index}`}
              className='sc-checklist__item'
              data-checked={item.checked}>
              <button
                type='button'
                role='checkbox'
                aria-checked={item.checked}
                aria-label={item.text}
                className='sc-checklist__toggle'
                disabled={!canInteract || pending !== null}
                onClick={() => toggle(index, item)}
                {...stopCanvas}>
                <CheckBox
                  seedKey={`${shape.id}:${index}`}
                  item={item}
                  drawing={drawing.get(index)}
                />
              </button>
              <span className='sc-checklist__text'>{item.text}</span>
            </li>
          ))}
        </ul>
        {error && (
          <div className='sc-icard__footer'>
            <span className='sc-icard__error' role='alert'>
              {error}
            </span>
          </div>
        )}
      </div>
    </CardShell>
  );
}
