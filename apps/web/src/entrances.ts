import { atom, type Editor, type TLShapeId } from "tldraw";
import { readShapeMeta } from "@sidecanvas/shared/marks";
import { BURST_WINDOW_MS } from "./moments";
import { prefersReducedMotion } from "./theme";

export const ENTRANCE_MS = 600;
/** Shapes the server writes in one request (a card and its arrow) arrive one after another. */
const ENTRANCE_STAGGER_MS = 120;

export type Entrance = { delay: number };

const entrances = atom<ReadonlyMap<TLShapeId, Entrance>>(
  "sidecanvas entrances",
  new Map<TLShapeId, Entrance>(),
);

export function getEntrance(id: TLShapeId): Entrance | undefined {
  return entrances.get().get(id);
}

export function getEntrances(): ReadonlyMap<TLShapeId, Entrance> {
  return entrances.get();
}

/**
 * Agent shapes created after the tab loaded enter as a ghost that firms up, once each. Only remote
 * creates count: an undo that brings an agent shape back is the human's own action.
 */
export function registerAgentEntrances(editor: Editor): () => void {
  let burstStart = 0;
  let burstCount = 0;
  const timers = new Set<ReturnType<typeof setTimeout>>();

  const stop = editor.sideEffects.registerAfterCreateHandler(
    "shape",
    (shape, source) => {
      if (source !== "remote" || readShapeMeta(shape.meta).author !== "agent")
        return;
      if (prefersReducedMotion()) return;
      const now = performance.now();
      if (now - burstStart > BURST_WINDOW_MS) {
        burstStart = now;
        burstCount = 0;
      }
      const delay = burstCount++ * ENTRANCE_STAGGER_MS;
      entrances.update((current) => new Map(current).set(shape.id, { delay }));
      const timer = setTimeout(() => {
        timers.delete(timer);
        entrances.update((current) => {
          const next = new Map(current);
          next.delete(shape.id);
          return next;
        });
      }, delay + ENTRANCE_MS);
      timers.add(timer);
    },
  );

  return () => {
    stop();
    for (const timer of timers) clearTimeout(timer);
    entrances.set(new Map());
  };
}
