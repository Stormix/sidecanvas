import { createContext, useContext } from "react";
import type { BoardRole } from "./hosted";

export type BoardInfo = {
  name: string;
  /** Local boards have no roles. */
  role?: BoardRole;
  /** The sync socket's state; the server only hears this tab while it is `online`. */
  connection: "online" | "offline";
  /** The sidecanvas package version the board server runs. */
  version: string;
};

export const BoardContext = createContext<BoardInfo | null>(null);

export function useBoardInfo(): BoardInfo {
  const info = useContext(BoardContext);
  if (!info)
    throw new Error("useBoardInfo must be used inside <BoardContext.Provider>");
  return info;
}
