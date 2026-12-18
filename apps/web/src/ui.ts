import {
  defaultShapeUtils,
  type TLComponents,
  type TLUiOverrides,
  type TldrawOptions,
} from "tldraw";
import { AgentCardUtil } from "./agent-card-util";
import { DotGridBackground } from "./dot-grid-background";
import { SidecanvasEmbedUtil } from "./embed-util";
import { isHosted } from "./hosted";
import { SidecanvasInFront } from "./in-front-of-canvas";
import {
  SidecanvasStylePanel,
  WideActionsMenu,
  WideQuickActions,
} from "./panels";
import {
  canSend,
  SEND_ACTION_ID,
  SEND_KBD,
  SEND_LABEL_KEY,
  sendErrorToast,
  sendMarks,
} from "./send";
import { SidecanvasTopPanel } from "./top-panel";

/** `<Tldraw shapeUtils>` adds these to the defaults (SidecanvasEmbedUtil replaces tldraw's embed). */
export const customShapeUtils = [AgentCardUtil, SidecanvasEmbedUtil];
/** `useSync` replaces the defaults with what it is given, so it gets the full list. */
export const syncShapeUtils = [...defaultShapeUtils, AgentCardUtil];

export const components: TLComponents = {
  TopPanel: SidecanvasTopPanel,
  InFrontOfTheCanvas: SidecanvasInFront,
  Background: DotGridBackground,
  StylePanel: SidecanvasStylePanel,
  QuickActions: WideQuickActions,
  ActionsMenu: WideActionsMenu,
};
if (!isHosted) components.PeopleMenu = null;

/** Undo, redo and the actions menu sit in the top-left menu zone, never in a tab over the toolbar. */
export const options: Partial<TldrawOptions> = {
  actionShortcutsLocation: "menu",
};

export const overrides: TLUiOverrides = {
  actions(editor, actions, helpers) {
    return {
      ...actions,
      [SEND_ACTION_ID]: {
        id: SEND_ACTION_ID,
        label: SEND_LABEL_KEY,
        kbd: SEND_KBD,
        isEnabled: canSend,
        commandPalette: false,
        onSelect: () =>
          sendMarks(editor, (message) => {
            helpers.addToast(sendErrorToast(message));
          }),
      },
    };
  },
  translations: {
    en: { [SEND_LABEL_KEY]: "Send marks to the agent" },
  },
};
