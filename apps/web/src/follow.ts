import {
  atom,
  EASINGS,
  type Editor,
  isShapeId,
  react,
  type TLShapeId,
  unsafe__withoutCapture,
} from "tldraw";
import { getActivity } from "./activity";
import { showNotice } from "./moments";
import { prefersReducedMotion } from "./theme";

const FOLLOW_MS = 700;
/** Camera changes this soon after a follow move are still that move settling. */
const SETTLE_MS = 80;
/** The focus counts as in view while it sits inside this share of the viewport. */
const COMFORT = 0.8;

const following = atom("sidecanvas following", false);

export function getFollowing(): boolean {
  return following.get();
}

export function setFollowing(on: boolean): void {
  following.set(on);
}

/**
 * While following, the camera eases to the agent's focus whenever it lands outside the middle of
 * the viewport. Any other camera change (a pan, a zoom, a jump from the timeline) is the human
 * taking the camera back, so following stops and says so.
 */
export function registerFollow(editor: Editor): () => void {
  let ownMoveUntil = 0;
  let moving = false;

  const isInView = (id: TLShapeId) => {
    const bounds = editor.getShapePageBounds(id);
    const viewport = editor.getViewportPageBounds();
    const marginX = (viewport.w * (1 - COMFORT)) / 2;
    const marginY = (viewport.h * (1 - COMFORT)) / 2;
    return (
      bounds !== undefined &&
      bounds.minX >= viewport.minX + marginX &&
      bounds.maxX <= viewport.maxX - marginX &&
      bounds.minY >= viewport.minY + marginY &&
      bounds.maxY <= viewport.maxY - marginY
    );
  };

  const moveTo = (id: TLShapeId) => {
    const shape = editor.getShape(id);
    const pageId = shape && editor.getAncestorPageId(shape);
    if (!shape || !pageId) return;
    const otherPage = pageId !== editor.getCurrentPageId();
    if (!otherPage && isInView(id)) return;
    const bounds = editor.getShapePageBounds(id);
    if (!bounds) return;
    const duration = prefersReducedMotion() ? 0 : FOLLOW_MS;
    moving = true;
    ownMoveUntil = performance.now() + duration + SETTLE_MS;
    if (otherPage) editor.setCurrentPage(pageId);
    editor.centerOnPoint(bounds.center, {
      animation: { duration, easing: EASINGS.easeInOutCubic },
    });
    moving = false;
  };

  const stopFocus = react("sidecanvas follow focus", () => {
    if (!following.get()) return;
    const focus = getActivity()?.focus;
    if (focus && isShapeId(focus)) unsafe__withoutCapture(() => moveTo(focus));
  });

  let camera = editor.getCamera();
  const stopCamera = react("sidecanvas follow camera", () => {
    const next = editor.getCamera();
    const moved =
      next.x !== camera.x || next.y !== camera.y || next.z !== camera.z;
    camera = next;
    if (!moved || moving || performance.now() < ownMoveUntil) return;
    if (unsafe__withoutCapture(() => following.get())) {
      following.set(false);
      showNotice("Stopped following the agent");
    }
  });

  // A wheel or a press stops a follow move halfway; the camera is the human's from then on.
  const onStop = () => {
    if (!moving) ownMoveUntil = 0;
  };
  editor.on("stop-camera-animation", onStop);

  return () => {
    stopFocus();
    stopCamera();
    editor.off("stop-camera-animation", onStop);
    following.set(false);
  };
}
