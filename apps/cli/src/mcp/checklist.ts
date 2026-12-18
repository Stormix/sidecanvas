import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import * as z from "zod";
import { AGENT_CARD_METRICS } from "@sidecanvas/shared/agent-card";
import {
  API,
  cardColorSchema,
  pointSchema,
  shapeIdSchema,
} from "@sidecanvas/shared/api";
import {
  CHECKLIST_ITEM_LENGTH,
  CHECKLIST_MAX_ITEMS,
  CHECKLIST_TITLE_LENGTH,
} from "@sidecanvas/shared/checklist";
import type { BoardConnection } from "../connection";
import { registerAskTool } from "./ask";
import { additive, guard, json, shapeId } from "./common";

const itemText = z.string().min(1).max(CHECKLIST_ITEM_LENGTH);
const indexList = z
  .array(z.number().int().nonnegative())
  .max(CHECKLIST_MAX_ITEMS)
  .optional();

/** Registers ask, checklist and checklist_update. */
export function registerInteractiveTools(
  server: McpServer,
  connection: BoardConnection,
): void {
  registerAskTool(server, connection);

  server.registerTool(
    "checklist",
    {
      title: "Put a live checklist on the board",
      description: `Creates a checklist card: a title and up to ${CHECKLIST_MAX_ITEMS} items with hand-drawn boxes. Use it for a plan or a multi-step task, and tick items with checklist_update as you finish them, so the human watches progress. The human can tick items too: those ticks arrive in your next batch as "checklist": [{checklistId, item, text, checked}]. Returns the card id and the items with 0-based indices.`,
      inputSchema: {
        title: z.string().min(1).max(CHECKLIST_TITLE_LENGTH),
        items: z
          .array(itemText)
          .min(1)
          .max(CHECKLIST_MAX_ITEMS)
          .describe("Item texts in order, each one short line."),
        near: shapeId("Place beside this shape.").optional(),
        at: pointSchema
          .optional()
          .describe("Explicit top-left {x, y} in page space. Not with near."),
        color: cardColorSchema.optional().describe("Default blue."),
        width: z
          .number()
          .int()
          .min(200)
          .max(960)
          .optional()
          .describe(`Card width. Default ${AGENT_CARD_METRICS.defaultWidth}.`),
      },
      annotations: additive,
    },
    (args, extra) =>
      guard(async () =>
        json(
          await connection.run((client) =>
            client.request(API.checklist, { body: args, signal: extra.signal }),
          ),
        ),
      ),
  );

  server.registerTool(
    "checklist_update",
    {
      title: "Tick checklist items",
      description:
        "Ticks (check) or unticks (uncheck) items of a checklist card by 0-based index, with the hand-drawn tick animation, and can add items at the end. Indices refer to the list before add. Returns the whole checklist.",
      inputSchema: {
        id: shapeIdSchema.describe("The checklist card id."),
        check: indexList.describe("Items to tick, 0-based."),
        uncheck: indexList.describe("Items to untick, 0-based."),
        add: z
          .array(itemText)
          .min(1)
          .max(CHECKLIST_MAX_ITEMS)
          .optional()
          .describe("New items to append, unticked."),
      },
      annotations: { ...additive, idempotentHint: true },
    },
    (args, extra) =>
      guard(async () =>
        json(
          await connection.run((client) =>
            client.request(API.checklistUpdate, {
              body: args,
              signal: extra.signal,
            }),
          ),
        ),
      ),
  );
}
