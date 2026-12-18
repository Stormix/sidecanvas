import { atom, type Editor, isShapeId, type TLShapeId } from "tldraw";
import {
  type AgentActivity,
  API,
  type QueueItem,
} from "@sidecanvas/shared/api";
import { request } from "./server-api";

const activity = atom<AgentActivity | null>("sidecanvas activity", null);
const bubbleOnScreen = atom("sidecanvas bubble on screen", false);

/** Whether the agent's speech bubble is showing; when it is not, the Activity island carries its thinking. */
export function isBubbleOnScreen(): boolean {
  return bubbleOnScreen.get();
}

export function setBubbleOnScreen(shown: boolean): void {
  bubbleOnScreen.set(shown);
}

/**
 * The server restarts `rev` at 0, so after a reconnect the first snapshot is taken as is; from then
 * on a snapshot only replaces one with a lower `rev` (a GET can race a push).
 */
let acceptAnyRev = true;

export function getActivity(): AgentActivity | null {
  return activity.get();
}

export function applyActivity(next: AgentActivity): void {
  const current = activity.get();
  if (!acceptAnyRev && current !== null && next.rev < current.rev) return;
  acceptAnyRev = false;
  activity.set(next);
}

/** Call each time the sync socket comes online. */
export async function refreshActivity(): Promise<void> {
  acceptAnyRev = true;
  try {
    applyActivity((await request(API.activity)).activity);
  } catch (error) {
    console.warn("sidecanvas: could not load agent activity", error);
  }
}

export function queueByMark(
  snapshot: AgentActivity | null,
): Map<string, QueueItem> {
  return new Map(snapshot?.queue.map((item) => [item.markId, item]));
}

/** True once every mark of the newest batch is resolved. */
export function isBatchDone(snapshot: AgentActivity): boolean {
  const items = snapshot.queue.filter((item) => item.batch === snapshot.batch);
  return items.length > 0 && items.every((item) => item.status === "done");
}

/** Ids from the wire that still name a shape on the board. */
export function existingShapeIds(
  editor: Editor,
  ids: readonly string[],
): TLShapeId[] {
  return ids
    .filter(isShapeId)
    .filter((id) => editor.getShape(id) !== undefined);
}

/** Zooms to the union of the shapes' bounds, on the page that holds the first of them. */
export function zoomToShapes(editor: Editor, ids: readonly string[]): void {
  const present = existingShapeIds(editor, ids);
  const first = present[0];
  if (first === undefined) return;
  const pageId = editor.getAncestorPageId(first);
  if (pageId && pageId !== editor.getCurrentPageId())
    editor.setCurrentPage(pageId);
  const bounds = editor.getShapesPageBounds(present);
  if (!bounds) return;
  editor.zoomToBounds(bounds, {
    targetZoom: 1,
    inset: 96,
    animation: { duration: editor.options.animationMediumMs },
  });
}

/** `m:ss` since an ISO timestamp. */
export function formatElapsed(since: string, now: number): string {
  const seconds = Math.max(0, Math.floor((now - Date.parse(since)) / 1000));
  const minutes = Math.floor(seconds / 60);
  return `${minutes}:${String(seconds % 60).padStart(2, "0")}`;
}
