import {
  DefaultActionsMenu,
  DefaultQuickActions,
  DefaultStylePanel,
  PORTRAIT_BREAKPOINT,
  type TLUiActionsMenuProps,
  type TLUiQuickActionsProps,
  type TLUiStylePanelProps,
  useBreakpoint,
  useEditor,
  useValue,
} from "tldraw";

/** Tools whose next shape has no style to pick. */
const TOOLS_WITHOUT_STYLES: ReadonlySet<string> = new Set([
  "select",
  "hand",
  "eraser",
  "laser",
  "zoom",
]);

/** The style panel only while there is something to style: a selection or a drawing tool. */
export function SidecanvasStylePanel(props: TLUiStylePanelProps) {
  const editor = useEditor();
  const relevant = useValue(
    "sidecanvas style panel relevant",
    () =>
      editor.getSelectedShapeIds().length > 0 ||
      !TOOLS_WITHOUT_STYLES.has(editor.getCurrentToolId()),
    [editor],
  );
  return props.isMobile || relevant ? <DefaultStylePanel {...props} /> : null;
}

export function useIsWide(): boolean {
  return useBreakpoint() >= PORTRAIT_BREAKPOINT.TABLET;
}

/** Below the tablet breakpoint the top island's menu carries undo and redo instead. */
export function WideQuickActions(props: TLUiQuickActionsProps) {
  return useIsWide() ? <DefaultQuickActions {...props} /> : null;
}

export function WideActionsMenu(props: TLUiActionsMenuProps) {
  return useIsWide() ? <DefaultActionsMenu {...props} /> : null;
}
