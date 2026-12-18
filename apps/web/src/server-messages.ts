import type { Editor } from "tldraw";
import { serverToTabMessageSchema } from "@sidecanvas/shared/api";
import { applyActivity } from "./activity";
import { answerExportRequest } from "./export-region";
import { answerScreenshotRequest } from "./screenshot";

/** Routes a `useSync` custom message by its `type`; anything else is ignored. */
export function handleServerMessage(
  editor: Editor | null,
  data: unknown,
): void {
  const message = serverToTabMessageSchema.safeParse(data);
  if (!message.success) return;
  switch (message.data.type) {
    case "sidecanvas/screenshot":
      void answerScreenshotRequest(editor, message.data);
      return;
    case "sidecanvas/export":
      void answerExportRequest(editor, message.data);
      return;
    case "sidecanvas/activity":
      applyActivity(message.data.activity);
      return;
  }
}
