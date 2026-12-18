import { useEffect } from "react";
import { atom, type Editor, type TLUiToast, tlenv, useValue } from "tldraw";
import { API } from "@sidecanvas/shared/api";
import { draftFingerprint } from "@sidecanvas/shared/marks";
import { errorMessage } from "@sidecanvas/shared/text";
import { getBoardStats } from "./board-state";
import { boardBase } from "./hosted";
import { noteBatch } from "./moments";
import { request } from "./server-api";
import { storedFlag } from "./stored-flag";

export const SEND_ACTION_ID = "sidecanvas.send";
export const SEND_LABEL_KEY = "sidecanvas.send";
/** `cmd` maps to Meta only, so Windows and Linux need the explicit `ctrl` variant. */
export const SEND_KBD = "cmd+enter,ctrl+enter";
export const SEND_KBD_KEYS = [
  tlenv.isDarwin ? "Cmd" : "Ctrl",
  "Enter",
] as const;
export const SEND_ARIA_KEYSHORTCUTS = "Control+Enter Meta+Enter";
/** How long the board must stay untouched before auto-send fires. */
export const AUTO_SEND_IDLE_MS = 20_000;

const storedAutoSend = storedFlag(`sidecanvas:auto-send${boardBase}`);

const isSending = atom("sidecanvas sending", false);
const autoSendEnabled = atom(
  "sidecanvas auto-send",
  storedAutoSend.read() ?? false,
);

export type SendErrorHandler = (message: string) => void;

export function sendErrorToast(message: string): Omit<TLUiToast, "id"> {
  return { title: "Send failed", description: message, severity: "error" };
}

export function getIsSending(): boolean {
  return isSending.get();
}

/** True when a Send would deliver something: drafts, or deletions the server is holding. */
export function canSend(editor: Editor): boolean {
  if (isSending.get() || editor.getIsReadonly()) return false;
  const stats = getBoardStats(editor);
  return stats.draftIds.length > 0 || stats.pendingRemovals > 0;
}

/** POST /api/send with every draft the tab can see. Ignored while a Send is in flight. */
export async function sendMarks(
  editor: Editor,
  onError: SendErrorHandler,
): Promise<void> {
  if (!canSend(editor)) return;
  isSending.set(true);
  try {
    const { draftIds } = getBoardStats(editor);
    const { batch, marks } = await request(API.send, {
      json: {
        draftIds,
        draftFingerprint: draftFingerprint(
          draftIds.map((id) => editor.getShape(id)),
        ),
      },
    });
    if (batch !== null) noteBatch(batch, marks.length);
  } catch (error) {
    onError(errorMessage(error));
  } finally {
    isSending.set(false);
  }
}

export function getAutoSendEnabled(): boolean {
  return autoSendEnabled.get();
}

export function setAutoSendEnabled(enabled: boolean): void {
  autoSendEnabled.set(enabled);
  storedAutoSend.write(enabled);
}

/**
 * While auto-send is on, sends once the human has made no document change for AUTO_SEND_IDLE_MS.
 * It waits for any text edit or pointer gesture in progress to finish first.
 */
export function useAutoSend(editor: Editor, onError: SendErrorHandler): void {
  const enabled = useValue(
    "sidecanvas auto-send enabled",
    () => autoSendEnabled.get(),
    [],
  );

  useEffect(() => {
    if (!enabled) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const schedule = () => {
      clearTimeout(timer);
      timer = setTimeout(fire, AUTO_SEND_IDLE_MS);
    };
    const fire = () => {
      if (
        editor.getEditingShapeId() !== null ||
        editor.inputs.getIsPointing()
      ) {
        schedule();
        return;
      }
      void sendMarks(editor, onError);
    };
    const stopListening = editor.store.listen(schedule, {
      source: "user",
      scope: "document",
    });
    schedule();
    return () => {
      stopListening();
      clearTimeout(timer);
    };
  }, [editor, enabled, onError]);
}
