import { useEffect, useState } from "react";
import { type Editor, useEditor } from "tldraw";
import { ActivityIsland } from "./activity-island";
import { AgentPresence } from "./agent-presence";
import { ConnectAgentIsland } from "./connect-agent";
import { EmptyBoardHint } from "./empty-board-hint";
import { EntranceGhosts } from "./entrance-ghosts";
import { MarkOverlay } from "./mark-overlay";

const TOOLBAR_GAP = 8;
/** Room left above the islands for the top island and tldraw's menus. */
const TOP_CLEARANCE = 80;

/**
 * Distance from the container's bottom edge to just above tldraw's bottom row (navigation panel
 * and toolbar), so the islands never cover the tools.
 */
function useToolbarClearance(editor: Editor): number {
  const [clearance, setClearance] = useState(TOOLBAR_GAP);
  useEffect(() => {
    const container = editor.getContainer();
    const bottomRow = container.querySelector(".tlui-layout__bottom");
    if (!bottomRow) return;
    const observer = new ResizeObserver(() => {
      const gap =
        container.getBoundingClientRect().bottom -
        bottomRow.getBoundingClientRect().top;
      setClearance(Math.ceil(gap) + TOOLBAR_GAP);
    });
    observer.observe(container);
    observer.observe(bottomRow);
    return () => observer.disconnect();
  }, [editor]);
  return clearance;
}

/** Connect (while no agent has called in) stacked above Activity, clear of the bottom toolbar. */
function BottomLeftIslands() {
  const bottom = useToolbarClearance(useEditor());
  return (
    <div
      className='sc-bottom-left pointer-events-none absolute left-2 flex flex-col gap-2'
      style={{ bottom, maxHeight: `calc(100% - ${bottom + TOP_CLEARANCE}px)` }}>
      <ConnectAgentIsland />
      <ActivityIsland />
    </div>
  );
}

/** Screen-space layer between the canvas and tldraw's panels, painted bottom to top. */
export function SidecanvasInFront() {
  return (
    <>
      <EmptyBoardHint />
      <MarkOverlay />
      <EntranceGhosts />
      <BottomLeftIslands />
      <AgentPresence />
    </>
  );
}
