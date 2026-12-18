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
  ASK_MAX_OPTIONS,
  ASK_MIN_OPTIONS,
  ASK_OPTION_LENGTH,
  ASK_QUESTION_LENGTH,
} from "@sidecanvas/shared/ask";
import type { BoardConnection } from "../connection";
import { additive, guard, json, shapeId } from "./common";

export function registerAskTool(
  server: McpServer,
  connection: BoardConnection,
): void {
  server.registerTool(
    "ask",
    {
      title: "Ask the human a question",
      description: `Puts an ask card on the board: your question with ${ASK_MIN_OPTIONS}-${ASK_MAX_OPTIONS} clickable options (multi: true lets the human pick several, then submit). Use it instead of a plain card whenever you need a decision. When the human clicks, the answer wakes wait_for_marks like a Send: the batch has an "answers" list of {askId, question, chosen: [option texts]} (and usually no marks). The card then shows the choice and turns resolved. With reply_to (a mark id) it sits beside that mark with an arrow to it. Returns the card and arrow ids.`,
      inputSchema: {
        question: z
          .string()
          .min(1)
          .max(ASK_QUESTION_LENGTH)
          .describe("The question, short. Supports **bold** and `code`."),
        options: z
          .array(z.string().min(1).max(ASK_OPTION_LENGTH))
          .min(ASK_MIN_OPTIONS)
          .max(ASK_MAX_OPTIONS)
          .describe("The answers to offer, each a few words, all different."),
        multi: z
          .boolean()
          .optional()
          .describe("Let the human choose several options. Default false."),
        reply_to: shapeId(
          "The mark this question is about: placed beside it with an arrow.",
        ).optional(),
        near: shapeIdSchema
          .optional()
          .describe(
            "Place beside this shape, without an arrow. Ignored with reply_to.",
          ),
        at: pointSchema
          .optional()
          .describe("Explicit top-left {x, y} in page space."),
        color: cardColorSchema.optional().describe("Default violet."),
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
            client.request(API.ask, {
              body: {
                question: args.question,
                options: args.options,
                multi: args.multi,
                replyTo: args.reply_to,
                near: args.near,
                at: args.at,
                color: args.color,
                width: args.width,
              },
              signal: extra.signal,
            }),
          ),
        ),
      ),
  );
}
