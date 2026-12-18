import { useEffect, useMemo, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { DRAWING_MS, type Drawing, staggerDelay } from "./moments";
import { roughCircle, seedFromId } from "./rough-outline";

/**
 * Ticks to draw in: the indices that joined `indices` since the last render, staggered in order.
 * Indices present on mount (scrolled into view, reloaded) are already drawn.
 */
export function useFreshTicks(
  indices: readonly number[],
): ReadonlyMap<number, Drawing> {
  const previous = useRef<readonly number[] | null>(null);
  const [drawing, setDrawing] = useState<ReadonlyMap<number, Drawing>>(
    () => new Map(),
  );
  useEffect(() => {
    const before = previous.current;
    previous.current = indices;
    if (!before) return;
    const fresh = new Map(
      indices
        .filter((index) => !before.includes(index))
        .map((index, order) => [index, { delay: staggerDelay(order) }]),
    );
    if (fresh.size === 0) return;
    setDrawing((current) => new Map([...current, ...fresh]));
    setTimeout(
      () =>
        setDrawing((current) => {
          const next = new Map(current);
          for (const [index, entry] of fresh)
            if (next.get(index) === entry) next.delete(index);
          return next;
        }),
      DRAWING_MS,
    );
  });
  return drawing;
}

function strokeStyle(drawing: Drawing | undefined) {
  return drawing ? { animationDelay: `${drawing.delay}ms` } : undefined;
}

/** A check mark written as one stroke; while `drawing`, it writes itself in. */
export function HandTick({
  drawing,
  className,
}: {
  drawing?: Drawing;
  className?: string;
}) {
  return (
    <svg
      viewBox='0 0 12 12'
      className={cn("sc-hand-tick", className)}
      data-drawing={drawing !== undefined}
      aria-hidden='true'>
      <path
        d='M2.3 6.4c1.1.6 2 1.7 2.7 3.1C6.2 6.6 8 4.2 10.1 2.5'
        pathLength={1}
        style={strokeStyle(drawing)}
      />
    </svg>
  );
}

const PIN_SIZE = 22;

/** A queue pin's outline drawn by hand, seeded by its mark; while `drawing`, it draws itself in. */
export function HandRing({
  seedKey,
  drawing,
}: {
  seedKey: string;
  drawing?: Drawing;
}) {
  const paths = useMemo(
    () => roughCircle(PIN_SIZE, PIN_SIZE - 3, seedFromId(seedKey)),
    [seedKey],
  );
  return (
    <svg
      className='sc-hand-ring'
      width={PIN_SIZE}
      height={PIN_SIZE}
      viewBox={`0 0 ${PIN_SIZE} ${PIN_SIZE}`}
      data-drawing={drawing !== undefined}
      aria-hidden='true'>
      {paths.map((d) => (
        <path key={d} d={d} pathLength={1} style={strokeStyle(drawing)} />
      ))}
    </svg>
  );
}
