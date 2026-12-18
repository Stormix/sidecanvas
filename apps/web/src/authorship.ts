import type { Editor } from "tldraw";
import {
  draftMark,
  initialHumanMeta,
  isContentChange,
  readShapeMeta,
  withMark,
} from "@sidecanvas/shared/marks";

/**
 * Tags what the human makes and keeps mark status honest:
 * - a shape the human creates gets `author: 'human'` (and a draft mark for mark kinds);
 * - a sent or resolved mark whose content the human changes goes back to draft, so the next Send
 *   delivers it again.
 * Only `source: 'user'` changes are touched; server writes arrive as `'remote'`. A user-source
 * create that already carries `author: 'agent'` is an agent shape coming back (undo of a delete,
 * or a copy of it), so its meta is left alone.
 */
export function registerAuthorship(editor: Editor): () => void {
  const stopCreate = editor.sideEffects.registerBeforeCreateHandler(
    "shape",
    (shape, source) => {
      if (source !== "user" || readShapeMeta(shape.meta).author === "agent")
        return shape;
      return { ...shape, meta: initialHumanMeta(shape.type, shape.meta) };
    },
  );

  const stopChange = editor.sideEffects.registerBeforeChangeHandler(
    "shape",
    (prev, next, source) => {
      if (source !== "user") return next;
      const meta = readShapeMeta(next.meta);
      if (meta.author !== "human" || !meta.mark || meta.mark.status === "draft")
        return next;
      if (!isContentChange(prev, next)) return next;
      return { ...next, meta: withMark(next.meta, draftMark()) };
    },
  );

  return () => {
    stopCreate();
    stopChange();
  };
}
