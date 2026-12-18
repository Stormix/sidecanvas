import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import * as z from "zod";
import { API } from "@sidecanvas/shared/api";
import { LAYOUT_GAP } from "@sidecanvas/shared/constants";
import {
  ARRANGE_ALIGNS,
  ARRANGE_KINDS,
  arrangeRequestSchema,
  DIAGRAM_LAYOUTS,
  DIAGRAM_NODE_SHAPES,
  diagramEdgeSchema,
  diagramNodeSchema,
  diagramRequestSchema,
  findSpaceRequestSchema,
  MAX_DIAGRAM_EDGES,
  MAX_DIAGRAM_NODES,
} from "@sidecanvas/shared/diagram";
import { PLACEMENT_SIDES } from "@sidecanvas/shared/layout";
import type { BoardConnection } from "../connection";
import { additive, guard, json, readOnly } from "./common";

const node = diagramNodeSchema.shape;
const edge = diagramEdgeSchema.shape;
const diagramFields = diagramRequestSchema.shape;
const arrangeFields = arrangeRequestSchema.shape;
const spaceFields = findSpaceRequestSchema.shape;

/** diagram, arrange and find_space. */
export function registerDiagramTools(
  server: McpServer,
  connection: BoardConnection,
): void {
  server.registerTool(
    "diagram",
    {
      title: "Draw a diagram",
      description: `Lays out a graph as real board shapes in one call: flowcharts, architectures, state machines, trees, mind maps. Each node becomes an agent card or a hand-drawn rect, ellipse or diamond sized to its text; each edge becomes an arrow bound to both nodes, so it follows them when the human moves them. Layouts: flow-right and flow-down (layered, few crossings), tree (top-down, first nodes without parents are roots), mindmap (first root in the middle, branches left and right), grid (ignores edges for placement). It never overlaps existing shapes: at or near is the preferred spot and it moves into free space beside it. With title, it all goes in a titled frame. Up to ${MAX_DIAGRAM_NODES} nodes and ${MAX_DIAGRAM_EDGES} edges. Returns nodes (your node id to shape id), arrows, frame and bounds; use the shape ids with connect, update_shape, arrange or move_shapes.`,
      inputSchema: {
        nodes: z
          .array(
            z.strictObject({
              id: node.id.describe("Your id for this node, used by edges."),
              text: node.text.describe("Label; markdown on cards."),
              color: node.color.describe(
                "tldraw color. Cards take blue, violet, green or grey. Default blue.",
              ),
              shape: z
                .enum(DIAGRAM_NODE_SHAPES)
                .optional()
                .describe(
                  "card = agent card (good for long text), rect (default), ellipse (start/end), diamond (decision).",
                ),
            }),
          )
          .min(1)
          .max(MAX_DIAGRAM_NODES),
        edges: z
          .array(
            z.strictObject({
              from: edge.from.describe("Tail node id."),
              to: edge.to.describe("Head node id."),
              label: edge.label.describe("Text on the arrow."),
            }),
          )
          .max(MAX_DIAGRAM_EDGES)
          .optional()
          .describe("Arrows between nodes. Default none."),
        layout: z
          .enum(DIAGRAM_LAYOUTS)
          .optional()
          .describe("Default flow-right."),
        at: diagramFields.at.describe(
          "Preferred top-left {x, y} in page space.",
        ),
        near: diagramFields.near.describe(
          'Place beside this shape (a mark you answer, say). A shape id such as "shape:abc123". Ignored with at.',
        ),
        title: diagramFields.title.describe("Frame title around the diagram."),
      },
      annotations: additive,
    },
    (args, extra) =>
      guard(async () =>
        json(
          await connection.run((client) =>
            client.request(API.diagram, { body: args, signal: extra.signal }),
          ),
        ),
      ),
  );

  server.registerTool(
    "arrange",
    {
      title: "Arrange shapes",
      description: `Tidies shapes into a row, column, grid or tree, keeping their sizes. It starts at the shapes' current top-left and moves into free space if the arrangement would cover other shapes. ids are in arrangement order (left to right, top to bottom). tree reads the arrows bound between the shapes as parent to child. Bound arrows follow. Only your own shapes unless force is set. Returns the moved refs and the new bounds.`,
      inputSchema: {
        ids: arrangeFields.ids.describe("Shapes to arrange, in order."),
        as: z.enum(ARRANGE_KINDS),
        gap: z
          .number()
          .min(0)
          .max(2000)
          .optional()
          .describe(`Space between shapes. Default ${LAYOUT_GAP}.`),
        align: z
          .enum(ARRANGE_ALIGNS)
          .optional()
          .describe(
            "Cross-axis alignment: start (top or left), center (default), end.",
          ),
        columns: arrangeFields.columns.describe(
          "Grid columns. Default about square.",
        ),
        force: z
          .boolean()
          .optional()
          .describe(
            "Also move human-authored shapes. Only when the human asked you to. Default false.",
          ),
      },
      annotations: { ...additive, idempotentHint: true },
    },
    (args, extra) =>
      guard(async () =>
        json(
          await connection.run((client) =>
            client.request(API.arrange, { body: args, signal: extra.signal }),
          ),
        ),
      ),
  );

  server.registerTool(
    "find_space",
    {
      title: "Find free space",
      description: `Returns a free {x, y, w, h} rect of the given size that overlaps nothing on the board (arrows aside), beside near or beside all content. Use it before placing shapes with explicit coordinates (draw, add_card at). side picks the side to try first.`,
      inputSchema: {
        near: spaceFields.near.describe(
          'Look beside this shape. A shape id such as "shape:abc123".',
        ),
        w: spaceFields.w,
        h: spaceFields.h,
        side: z
          .enum(PLACEMENT_SIDES)
          .optional()
          .describe("Side to try first: right (default), below, left, above."),
        gap: z
          .number()
          .min(0)
          .max(2000)
          .optional()
          .describe(`Clearance from other shapes. Default ${LAYOUT_GAP}.`),
      },
      annotations: readOnly,
    },
    (args, extra) =>
      guard(async () =>
        json(
          await connection.run((client) =>
            client.request(API.findSpace, { body: args, signal: extra.signal }),
          ),
        ),
      ),
  );
}
