import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { roughRoundedRect, seedFromId } from "./rough-outline";

const RADIUS = 13;
const INSET = 1;

type Size = { w: number; h: number };

/**
 * A hand-drawn outline over its positioned parent, the same roughjs stroke the agent cards use.
 * The seed comes from `seedKey`, and sizes are rounded to whole pixels, so the wobble only changes
 * when the panel really changes size.
 */
export function IslandOutline({
  seedKey,
  className,
}: {
  seedKey: string;
  className?: string;
}) {
  const ref = useRef<SVGSVGElement>(null);
  const [size, setSize] = useState<Size | null>(null);

  useLayoutEffect(() => {
    const parent = ref.current?.parentElement;
    if (!parent) return;
    const observer = new ResizeObserver(([entry]) => {
      const box = entry?.borderBoxSize[0];
      if (!box) return;
      const next = {
        w: Math.round(box.inlineSize),
        h: Math.round(box.blockSize),
      };
      setSize((current) =>
        current?.w === next.w && current.h === next.h ? current : next,
      );
    });
    observer.observe(parent, { box: "border-box" });
    return () => observer.disconnect();
  }, []);

  const paths = useMemo(
    () =>
      size
        ? roughRoundedRect(size.w, size.h, {
            seed: seedFromId(seedKey),
            radius: RADIUS,
            inset: INSET,
          })
        : [],
    [size, seedKey],
  );

  return (
    <svg
      ref={ref}
      className={cn("sc-rough-outline", className)}
      width={size?.w}
      height={size?.h}
      aria-hidden='true'>
      {paths.map((d) => (
        <path key={d} d={d} />
      ))}
    </svg>
  );
}
