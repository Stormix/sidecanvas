import { type Computed, computed, type Editor, type TLShapeId } from "tldraw";
import type { AgentActivity } from "@sidecanvas/shared/api";
import {
  type MarkCounts,
  readDocMeta,
  readShapeMeta,
} from "@sidecanvas/shared/marks";
import { getActivity } from "./activity";

export type BoardStats = {
  /** Every shape on every page. */
  items: number;
  marks: MarkCounts;
  /** Human marks still in draft, on every page: what the next Send delivers. */
  draftIds: TLShapeId[];
  /** Deletions the server will report with the next Send. */
  pendingRemovals: number;
};

const statsByEditor = new WeakMap<Editor, Computed<BoardStats>>();

export function getBoardStats(editor: Editor): BoardStats {
  let stats = statsByEditor.get(editor);
  if (!stats) {
    const shapes = editor.store.query.records("shape");
    stats = computed("sidecanvas board stats", () => {
      const marks: MarkCounts = { draft: 0, open: 0, resolved: 0 };
      const draftIds: TLShapeId[] = [];
      const all = shapes.get();
      for (const shape of all) {
        const meta = readShapeMeta(shape.meta);
        if (meta.author !== "human" || !meta.mark) continue;
        marks[meta.mark.status]++;
        if (meta.mark.status === "draft") draftIds.push(shape.id);
      }
      const docMeta = readDocMeta(editor.getDocumentSettings().meta);
      return {
        items: all.length,
        marks,
        draftIds,
        pendingRemovals: docMeta?.pendingRemoved.length ?? 0,
      };
    });
    statsByEditor.set(editor, stats);
  }
  return stats.get();
}

export type LiveAgentState = Pick<AgentActivity, "state" | "step">;

/**
 * The agent's state and step from the activity snapshot, or from the status the server mirrors
 * into the document meta before the first snapshot arrives. Idle until the server writes either.
 */
export function getAgentState(editor: Editor): LiveAgentState {
  const snapshot = getActivity();
  if (snapshot) return { state: snapshot.state, step: snapshot.step };
  const status = readDocMeta(editor.getDocumentSettings().meta)?.agent;
  return { state: status?.state ?? "idle", step: status?.text ?? null };
}

/** No agent has called in since the board server or hosted room started. */
export function isAgentMissing(editor: Editor): boolean {
  return (
    getAgentState(editor).state === "idle" && getActivity()?.seenAt === null
  );
}
