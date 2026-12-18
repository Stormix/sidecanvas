import { useEditor, useValue } from "tldraw";

const DOT_SPACING = 22;
const MIN_SCREEN_SPACING = 14;

/** The canvas ground: a faint dot grid that pans and zooms with the camera. */
export function DotGridBackground() {
  const editor = useEditor();
  const { x, y, z } = useValue("sidecanvas camera", () => editor.getCamera(), [
    editor,
  ]);
  let spacing = DOT_SPACING * z;
  while (spacing < MIN_SCREEN_SPACING) spacing *= 2;
  return (
    <div
      className='tl-background sc-dot-grid'
      style={{
        backgroundSize: `${spacing}px ${spacing}px`,
        backgroundPosition: `${x * z}px ${y * z}px`,
      }}
    />
  );
}
